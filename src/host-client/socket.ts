/**
 * The socket client: it sends each request to the resident host over its Unix socket (ADR 16, Proposed). When the
 * host is gone or stopping it has one started and sends the request once more. A host of another build is asked to
 * drain and exit first (the Open GSD team's ruling `Q11 = drain`). The client starts no process itself: `launch` is
 * the composition root's, built on the Command Runner's host launcher.
 */
import { systemClock } from '../facts/index.ts';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import { HOST_SILENT_MS, HostSilent, appendOutage, askHello, connectOrElect, exchange, sayHello } from '../host-transport/index.ts';
import type { Hello, HostPaths, OutageReason, Reply } from '../host-transport/index.ts';
import { TOOL_NAMES, errorEnvelope } from '../query/index.ts';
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
  /** TEST HOOK. How long the host may be silent before the client gives up. Default 60 seconds. */
  readonly silentMs?: number;
}

/** How often the client asks while a host that holds the lease has yet to answer, and while a launched one starts. */
const ELECT_TRIES = 600;
const LAUNCH_TRIES = 600;
const LAUNCH_DELAY_MIN_MS = 25;
const LAUNCH_DELAY_MAX_MS = 75;

/** The failures of a host that is gone or stopping, in which it was given no request. Any request is then sent once more. */
const NOT_GIVEN: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOENT', 'draining']);
/** The failures of a connection that broke, perhaps after the host had begun on the request. */
const BROKEN: ReadonlySet<unknown> = new Set(['ECONNRESET', 'EPIPE']);
/**
 * The requests that may run twice, so they are sent once more after a broken connection too: they read, `ask` writes
 * nothing durable, and `tell` is idempotent by its event's key. A kind that is not here is not sent again.
 */
const REPEATABLE: ReadonlySet<string> = new Set([
  ...TOOL_NAMES,
  'ask',
  'tell',
  'status',
  'index_state',
  'history',
  'profile_preview',
  'profile_status',
]);

/** An error reply of the host, as `{ error: { code, message } }`. */
interface ErrorBody {
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
}

const codeOf = (error: unknown): unknown => (error as { readonly code?: unknown } | null)?.code;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A host that could not be started, told apart from one that was running and could not be asked. */
class StartFailed extends Error {}

/** A request that must not run twice was sent, and no answer came. */
class OutcomeUnknown extends Error {
  constructor(kind: string, cause: unknown) {
    super(
      `${messageOf(cause)}. The request had been sent, so whether "${kind}" was carried out is not known, and it was not sent again. Check before you repeat it`,
      { cause },
    );
  }
}

/** Why a request got no answer, for the outage log. */
function outageOf(error: unknown): OutageReason {
  if (error instanceof OutcomeUnknown) return outageOf(error.cause);
  if (error instanceof StartFailed) return 'start_failed';
  if (error instanceof HostSilent) return 'timeout';
  // A reply that is not JSON.
  return error instanceof SyntaxError ? 'bad_response' : 'connect_failed';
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
    const reply = await exchange(paths, { method: 'POST', path: '/v1/drain', headers: { 'x-atlas-origin': 'cli' } }, HOST_SILENT_MS, systemClock);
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

  const silentMs = options.silentMs ?? HOST_SILENT_MS;
  const connect = options.connect ?? connectOrElect;
  const hello = (): Promise<Hello | undefined> => askHello(paths, silentMs, clock);
  const post = (route: string, body: string): Promise<Reply> =>
    exchange(paths, { method: 'POST', path: route, headers: { ...headers, 'content-type': 'application/json' }, body }, silentMs, clock);

  /** A build that this client's own launch produced instead of its own: the package changed under it. */
  let launchedOther: string | undefined;
  /** The build of the host this client asked to stop, until another one answers. */
  let leaving: string | undefined;
  /** One restart at a time: requests that fail together wait for the same one. */
  let restarting: Promise<void> | undefined;
  const once = (work: () => Promise<void>): Promise<void> =>
    (restarting ??= work().finally(() => {
      restarting = undefined;
    }));

  /** Join the host that serves; when nobody does, launch one and wait until it answers. */
  async function joinOrLaunch(): Promise<void> {
    const connection = await connect(paths, { version: build, clock, random, tries: ELECT_TRIES, hello });
    if (connection.role === 'unreachable') {
      throw new Error(
        leaving === undefined
          ? connection.reason
          : `the host of build ${leaving} is still finishing its requests, such as a build, and has to end before this version's host can start. Nothing was run. Try again in a while`,
      );
    }
    leaving = undefined;
    if (connection.role === 'client') return;
    // This process never serves: a host inside an agent's process would end with that agent's session.
    await connection.lease.release();
    await options.launch();
    for (let attempt = 1; attempt <= LAUNCH_TRIES; attempt += 1) {
      const answer = await hello();
      if (answer !== undefined) {
        if (answer.build !== build) launchedOther = answer.build;
        return;
      }
      await clock.sleep(LAUNCH_DELAY_MIN_MS + random() * (LAUNCH_DELAY_MAX_MS - LAUNCH_DELAY_MIN_MS));
    }
    throw new Error('the resident host was launched and did not answer');
  }

  const startHost = (): Promise<void> =>
    joinOrLaunch().catch((error: unknown) => {
      // One that is there and hangs did not fail to start.
      throw error instanceof HostSilent ? error : new StartFailed(messageOf(error));
    });

  /**
   * Have a host of another build finish its requests and exit, so that this build's takes its place. A host that takes
   * the connection and does not answer the hello is given no request at all: the error ends the call.
   */
  async function replaceOtherBuild(): Promise<void> {
    const serving = await hello();
    // Draining a build that our own launch produced would restart the host on every request.
    if (serving === undefined || serving.build === build || serving.build === launchedOther) return;
    await once(async () => {
      leaving = serving.build;
      await post('/v1/drain', '').catch((error: unknown) => {
        // A host that is already gone or stopping needs no drain.
        if (error instanceof HostSilent) throw error;
      });
      await startHost();
    });
  }

  async function send(kind: string, body: string): Promise<Reply> {
    let reply: Reply;
    try {
      reply = await post('/v1/handle', body);
    } catch (error) {
      const given = !NOT_GIVEN.has(codeOf(error)) && (error as { readonly syscall?: unknown }).syscall !== 'connect';
      throw given && !REPEATABLE.has(kind) ? new OutcomeUnknown(kind, error) : error;
    }
    if (reply.status === 503 && errorOf(reply)?.code === 'draining') {
      throw Object.assign(new Error('the host is stopping'), { code: 'draining' });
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
          reply = await send(request.kind, body);
        } catch (error) {
          if (!NOT_GIVEN.has(codeOf(error)) && !BROKEN.has(codeOf(error))) throw error;
          await once(startHost);
          reply = await send(request.kind, body);
        }
        return envelopeOf(reply);
      } catch (error) {
        appendOutage(paths, { surface: options.origin, reason: outageOf(error) });
        return errorEnvelope('host_unreachable', `The resident gsd-atlas host could not be reached: ${messageOf(error)}`);
      }
    },
  };
}
