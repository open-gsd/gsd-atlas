/**
 * The socket client: it sends each request to the resident host over its Unix socket (ADR 16, Proposed). When the
 * host is gone or stopping it has one started and sends the request once more. A host of another build is asked to
 * drain and exit first (the Open GSD team's ruling `Q11 = drain`). The client starts no process itself: `launch` is
 * the composition root's, built on the Command Runner's host launcher.
 */
import http from 'node:http';
import path from 'node:path';
import { systemClock } from '../facts/index.ts';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import { appendOutage, connectOrElect, isOwnDirectory, readToken, sayHello } from '../host-transport/index.ts';
import type { HostPaths, OutageReason } from '../host-transport/index.ts';
import { errorEnvelope } from '../query/index.ts';
import type { HostClient } from './index.ts';

export interface SocketHostClientOptions {
  readonly paths: HostPaths;
  /** Who the requests come from. The host decides powers from it. */
  readonly origin: 'cli' | 'mcp' | 'hook';
  /** The client was started with `--allow-build`. Default false. */
  readonly allowBuild?: boolean;
  /** This client's build version. */
  readonly build: string;
  /** The directory a request that names no repository is about. */
  readonly cwd: string;
  /** Start a resident host, detached. */
  readonly launch: () => Promise<void>;
  readonly clock?: Clock;
  /** Jitter source in [0, 1). Default `Math.random`. */
  readonly random?: () => number;
  /** TEST HOOK. The election. Default `connectOrElect`. */
  readonly connect?: typeof connectOrElect;
}

/** How often the client asks while a host that holds the lease has yet to answer, and while a launched one starts. */
const ELECT_TRIES = 600;
const LAUNCH_TRIES = 600;
const LAUNCH_DELAY_MIN_MS = 25;
const LAUNCH_DELAY_MAX_MS = 75;

/**
 * The failures of a host that is gone or stopping. The request is then sent once more: `ask` writes nothing durable
 * and `tell` is idempotent by event id, so a request the dead host had begun may run again.
 */
const UNSERVED: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOENT', 'EPIPE', 'draining']);

/** An error reply of the host, as `{ error: { code, message } }`. */
interface ErrorBody {
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
}

interface Reply {
  readonly status: number;
  readonly text: string;
}

const coded = (code: string, message: string): Error => Object.assign(new Error(message), { code });

/** A host that could not be started, told apart from one that was running and could not be asked. */
class StartFailed extends Error {}

/** Why a request got no answer, for the outage log. */
function outageOf(error: unknown): OutageReason {
  if (error instanceof StartFailed) return 'start_failed';
  // A reply that is not JSON.
  return error instanceof SyntaxError ? 'bad_response' : 'connect_failed';
}

/** POST to the host socket with the client token. The token goes only to a socket in a directory this user owns. */
function post(paths: HostPaths, route: string, headers: Readonly<Record<string, string>>, body: string): Promise<Reply> {
  const token = readToken(paths.clientToken);
  if (token === undefined || !isOwnDirectory(path.dirname(paths.socket))) {
    return Promise.reject(coded('ENOENT', 'no resident host has started here'));
  }
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        socketPath: paths.socket,
        method: 'POST',
        path: route,
        headers: { ...headers, authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

/** The `diagnostics` actions that are about the user, not a repository: the Host refuses a directory sent with one. */
const ABOUT_NO_REPOSITORY: ReadonlySet<unknown> = new Set(['status', 'set', 'history']);

/**
 * The request with the client's directory in it when it names no repository, so the host never answers about its own
 * working directory. The language kinds find modules through the Host's roots, which are replaced by the client's.
 */
function forClient(request: Request, cwd: string): Request {
  const given = request.args ?? {};
  if (typeof given !== 'object' || Array.isArray(given)) return request;
  const args: Record<string, unknown> = { ...given };
  const named = args['repo'] !== undefined || args['cwd'] !== undefined;
  if (!named && !(request.kind === 'diagnostics' && ABOUT_NO_REPOSITORY.has(args['action']))) args['cwd'] = cwd;
  if (request.kind === 'lang_list' || request.kind === 'lang_test') {
    args['roots'] ??= { ...(args['repo'] === undefined ? { repoRoot: cwd } : {}), npmRoots: [cwd] };
  }
  return { ...request, args };
}

const errorOf = (reply: Reply): ErrorBody['error'] => ((JSON.parse(reply.text) ?? {}) as ErrorBody).error;

function envelopeOf(reply: Reply): Envelope {
  if (reply.status === 200) return JSON.parse(reply.text) as Envelope;
  const error = errorOf(reply);
  const code = typeof error?.code === 'string' ? error.code : 'host_error';
  const message = typeof error?.message === 'string' ? error.message : `the host answered with status ${String(reply.status)}`;
  return errorEnvelope(code, message);
}

/**
 * Have the resident host, if one is serving, finish its requests and exit. Nothing is started. `init` uses it after it
 * changed a setting a running host reads only when it starts.
 */
export async function drainResidentHost(paths: HostPaths): Promise<'not_running' | 'draining' | 'failed'> {
  if ((await sayHello(paths)) === undefined) return 'not_running';
  try {
    const reply = await post(paths, '/v1/drain', { 'x-atlas-origin': 'cli' }, '');
    // 503: it is already stopping.
    return reply.status === 200 || reply.status === 503 ? 'draining' : 'failed';
  } catch {
    return 'failed';
  }
}

export function createSocketHostClient(options: SocketHostClientOptions): HostClient {
  const { paths, build, cwd } = options;
  const clock = options.clock ?? systemClock;
  const random = options.random ?? Math.random;
  const headers = {
    'x-atlas-origin': options.origin,
    ...(options.allowBuild === true ? { 'x-atlas-allow-build': '1' } : {}),
  };

  const connect = options.connect ?? connectOrElect;
  /** A build that this client's own launch produced instead of its own: the package changed under it. */
  let launchedOther: string | undefined;
  /** One restart at a time: requests that fail together wait for the same one. */
  let restarting: Promise<void> | undefined;
  const once = (work: () => Promise<void>): Promise<void> =>
    (restarting ??= work().finally(() => {
      restarting = undefined;
    }));

  /** Join the host that serves; when nobody does, launch one and wait until it answers. */
  async function joinOrLaunch(): Promise<void> {
    const connection = await connect(paths, { version: build, clock, random, tries: ELECT_TRIES });
    if (connection.role === 'client') return;
    if (connection.role === 'unreachable') throw new Error(connection.reason);
    // This process never serves: a host inside an agent's process would end with that agent's session.
    await connection.lease.release();
    await options.launch();
    for (let attempt = 1; attempt <= LAUNCH_TRIES; attempt += 1) {
      const hello = await sayHello(paths);
      if (hello !== undefined) {
        if (hello.build !== build) launchedOther = hello.build;
        return;
      }
      await clock.sleep(LAUNCH_DELAY_MIN_MS + random() * (LAUNCH_DELAY_MAX_MS - LAUNCH_DELAY_MIN_MS));
    }
    throw new Error('the resident host was launched and did not answer');
  }

  const startHost = (): Promise<void> =>
    joinOrLaunch().catch((error: unknown) => {
      throw new StartFailed(error instanceof Error ? error.message : String(error));
    });

  /** Have a host of another build finish its requests and exit, so that this build's takes its place. */
  async function replaceOtherBuild(): Promise<void> {
    const hello = await sayHello(paths);
    // Draining a build that our own launch produced would restart the host on every request.
    if (hello === undefined || hello.build === build || hello.build === launchedOther) return;
    await once(async () => {
      // A host that is already gone or stopping needs no drain.
      await post(paths, '/v1/drain', headers, '').catch(() => undefined);
      await startHost();
    });
  }

  async function send(body: string): Promise<Reply> {
    const reply = await post(paths, '/v1/handle', headers, body);
    if (reply.status === 503 && errorOf(reply)?.code === 'draining') {
      throw coded('draining', 'the host is stopping');
    }
    return reply;
  }

  return {
    async handle(request: Request): Promise<Envelope> {
      const body = JSON.stringify(forClient(request, cwd));
      try {
        await replaceOtherBuild();
        let reply: Reply;
        try {
          reply = await send(body);
        } catch (error) {
          if (!UNSERVED.has((error as { code?: unknown }).code)) throw error;
          await once(startHost);
          reply = await send(body);
        }
        return envelopeOf(reply);
      } catch (error) {
        appendOutage(paths, { surface: options.origin, reason: outageOf(error) });
        const cause = error instanceof Error ? error.message : String(error);
        return errorEnvelope('host_unreachable', `The resident gsd-atlas host could not be reached: ${cause}`);
      }
    },
  };
}
