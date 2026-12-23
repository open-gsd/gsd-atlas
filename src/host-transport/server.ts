/**
 * The host's Unix socket endpoint (ADR 16 decision 9, Proposed): HTTP/1.1, every route behind the client token.
 * It knows nothing about the Host, the Guide or tenants; the handler it is given does the work.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { Socket } from 'node:net';
import path from 'node:path';
import type { Envelope, Request } from '../facts/index.ts';
import { HEADERS_TIMEOUT_MS, KEEPALIVE_MS, MAX_BODY_BYTES, REQUEST_TIMEOUT_MS } from './defaults.ts';
import type { HostPaths } from './paths.ts';
import { ensurePrivateDir, ensureTokens, readToken, repairTokens, tokensEqual } from './tokens.ts';

/** Who a request says it comes from. */
export type TransportOrigin = 'cli' | 'mcp' | 'hook';

export interface ServeHostSocketOptions {
  readonly paths: HostPaths;
  /**
   * `allowBuild` is what the client says it was started with; the handler decides what it gives each origin. `delivered`
   * resolves once the envelope has been handed to the client's connection (true), or can not be any more (false): the
   * client has gone, or was sent an error instead.
   */
  readonly handle: (request: Request, origin: TransportOrigin, allowBuild: boolean, delivered: Promise<boolean>) => Promise<Envelope>;
  /** The build version hello reports. */
  readonly build: string;
  readonly protocol: number;
  /** Called once, as soon as a drain request has come and before the socket file is removed. */
  readonly onDraining?: () => void;
  /** Called once, after a drain request has been served and the requests in flight have finished. */
  readonly onDrain: () => void;
  /**
   * Called when a client starts to hold the host with `GET /v1/hold`; what it returns is called once, when that hold
   * ends. Without it the route does not exist.
   */
  readonly onHold?: () => () => void;
  /** How long a client may take to send its headers and its request. Default 5 and 30 seconds. */
  readonly timeouts?: { readonly headersMs: number; readonly requestMs: number };
  /** How often a client is told that its request is still being worked on. Default 5 seconds. */
  readonly keepaliveMs?: number;
}

export interface HostSocketServer {
  /** Stop accepting connections and resolve once the requests in flight have finished. Safe to call twice. */
  close(): Promise<void>;
}

const inodeOf = (file: string): number | undefined => fs.lstatSync(file, { throwIfNoEntry: false })?.ino;

function send(response: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  response.end(text);
}

function fail(response: http.ServerResponse, status: number, code: string, message: string): void {
  send(response, status, { error: { code, message } });
}

/**
 * The request body, or undefined when it holds more than `cap` bytes; nothing past the cap is kept, but it is still
 * read, so that the client can finish sending and then see the answer. The deadline is kept here as well as in the
 * server's `requestTimeout`, because Node stops enforcing that one as soon as the server is closing.
 */
function readBody(incoming: http.IncomingMessage, cap: number, timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const deadline = setTimeout(() => incoming.destroy(), timeoutMs);
    incoming.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= cap) chunks.push(chunk);
      else chunks.length = 0;
    });
    incoming.on('end', () => resolve(size <= cap ? Buffer.concat(chunks).toString('utf8') : undefined));
    incoming.on('error', reject);
    incoming.on('close', () => {
      clearTimeout(deadline);
      reject(new Error('the request ended early'));
    });
  });
}

/** `value` when it has the shape of a Request, otherwise undefined. */
function asRequest(value: unknown): Request | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const request = value as Record<string, unknown>;
  const optional = (key: string, type: 'string' | 'number'): boolean => request[key] === undefined || typeof request[key] === type;
  const fresh = request['fresh'];
  const valid =
    Number.isInteger(request['protocol']) &&
    typeof request['kind'] === 'string' &&
    request['kind'] !== '' &&
    optional('worktree', 'string') &&
    optional('tenantHint', 'string') &&
    optional('budget_tokens', 'number') &&
    (fresh === undefined || (Array.isArray(fresh) && fresh.every((entry) => typeof entry === 'string')));
  return valid ? (value as Request) : undefined;
}

function originOf(header: string | string[] | undefined): TransportOrigin | undefined {
  if (header === undefined) return 'mcp'; // the less trusted of the two agent-facing origins
  return header === 'cli' || header === 'mcp' || header === 'hook' ? header : undefined;
}

/**
 * Serve the host socket. Only the process that holds the host lease may call this: it replaces a socket file that a
 * dead host left behind.
 */
export async function serveHostSocket(options: ServeHostSocketOptions): Promise<HostSocketServer> {
  const { paths, handle, build, protocol } = options;
  const headersMs = options.timeouts?.headersMs ?? HEADERS_TIMEOUT_MS;
  const requestMs = options.timeouts?.requestMs ?? REQUEST_TIMEOUT_MS;
  ensureTokens(paths);
  repairTokens(paths);
  ensurePrivateDir(path.dirname(paths.socket));

  /** Each open connection with the number of its requests that have no finished response. */
  const connections = new Map<Socket, number>();
  /** Requests being worked on, including those whose client has gone. */
  const working = new Set<Promise<void>>();
  /** Responses left open for as long as their client wants the host; none of them is work that `close()` waits for. */
  const held = new Set<http.ServerResponse>();
  let closed: Promise<void> | undefined;
  /** Which file at the socket's path is this host's. */
  let own: number | undefined;

  /** The token is read for each request, so the file alone decides which token is valid. */
  function authorised(incoming: http.IncomingMessage): boolean {
    const expected = readToken(paths.clientToken);
    const header = incoming.headers.authorization;
    return expected !== undefined && header !== undefined && header.startsWith('Bearer ') && tokensEqual(header.slice(7), expected);
  }

  /** Read the body away without keeping it, then answer with an error. */
  async function refuse(incoming: http.IncomingMessage, response: http.ServerResponse, status: number, code: string, message: string): Promise<void> {
    await readBody(incoming, 0, requestMs);
    fail(response, status, code, message);
  }

  function tooLarge(incoming: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    return refuse(incoming, response, 413, 'body_too_large', `a request body may hold ${String(MAX_BODY_BYTES)} bytes`);
  }

  /** The checks run in this order: declared body size, token, origin, body size as read, JSON, shape. */
  async function route(incoming: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (Number(incoming.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
      await tooLarge(incoming, response);
      return;
    }
    if (!authorised(incoming)) {
      await refuse(incoming, response, 401, 'unauthorised', 'a valid client token is required');
      return;
    }
    if (closed !== undefined) {
      response.setHeader('connection', 'close');
      await refuse(incoming, response, 503, 'draining', 'the host is stopping');
      return;
    }
    if (incoming.method === 'GET' && incoming.url === '/v1/hello') {
      send(response, 200, { protocol, build, pid: process.pid });
      return;
    }
    if (incoming.method === 'POST' && incoming.url === '/v1/drain') {
      drain(response);
      return;
    }
    if (incoming.method === 'GET' && incoming.url === '/v1/hold' && options.onHold !== undefined) {
      incoming.resume();
      hold(response, options.onHold);
      return;
    }
    if (incoming.method === 'POST' && incoming.url === '/v1/handle') {
      await answer(incoming, response);
      return;
    }
    await refuse(incoming, response, 404, 'not_found', 'no such route');
  }

  /** The headers say that the hold has begun. The response then stays open until one side drops the connection. */
  function hold(response: http.ServerResponse, onHold: () => () => void): void {
    const release = onHold();
    held.add(response);
    response.once('close', () => {
      held.delete(response);
      release();
    });
    response.writeHead(200);
    response.flushHeaders();
  }

  async function answer(incoming: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const origin = originOf(incoming.headers['x-atlas-origin']);
    if (origin === undefined) {
      await refuse(incoming, response, 400, 'invalid_origin', 'x-atlas-origin is cli, mcp or hook');
      return;
    }
    const body = await readBody(incoming, MAX_BODY_BYTES, requestMs);
    if (body === undefined) {
      // Already read to the end.
      fail(response, 413, 'body_too_large', `a request body may hold ${String(MAX_BODY_BYTES)} bytes`);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      fail(response, 400, 'invalid_json', 'the body is not JSON');
      return;
    }
    const request = asRequest(parsed);
    if (request === undefined) {
      fail(response, 400, 'invalid_request', 'the body is not a Request');
      return;
    }
    let sent = false;
    // Kept now: the response is detached from its connection once it has been written.
    const connection = incoming.socket;
    const delivered = new Promise<boolean>((resolve) => {
      // `writableFinished` alone is not enough: Node 24 sets it also when the write failed because the client had gone.
      // The connection then holds the error.
      response.once('close', () => resolve(sent && response.writableFinished && connection.errored === null));
      if (response.destroyed) resolve(false);
    });
    // An interim `102 Processing`. A client gives up on a host that is silent, and a build may take minutes.
    const alive = setInterval(() => {
      if (!response.destroyed) response.writeProcessing();
    }, options.keepaliveMs ?? KEEPALIVE_MS);
    let envelope: Envelope;
    try {
      envelope = await handle(request, origin, incoming.headers['x-atlas-allow-build'] === '1', delivered);
    } finally {
      clearInterval(alive);
    }
    // A drain may have started while the handler ran; this connection is not reused.
    if (closed !== undefined) response.setHeader('connection', 'close');
    // Node 24 drops what is written to a connection that is closing, then calls the response finished and holds no error.
    sent = connection.writable;
    send(response, 200, envelope);
  }

  const server = http.createServer(
    { headersTimeout: headersMs, requestTimeout: requestMs, connectionsCheckingInterval: Math.min(1_000, requestMs) },
    (incoming, response) => {
      const socket = incoming.socket;
      connections.set(socket, (connections.get(socket) ?? 0) + 1);
      response.on('close', () => {
        const count = connections.get(socket);
        if (count === undefined) return;
        connections.set(socket, count - 1);
        if (closed !== undefined && count === 1) socket.end(() => socket.destroy());
      });
      const work = route(incoming, response).catch(() => {
        // The cause is not sent back: it can name local paths.
        if (response.headersSent || socket.destroyed) response.destroy();
        else fail(response, 500, 'internal_error', 'the host could not answer this request');
      });
      working.add(work);
      void work.finally(() => working.delete(work));
    },
  );
  server.on('connection', (socket) => {
    connections.set(socket, 0);
    socket.on('close', () => connections.delete(socket));
  });

  function close(): Promise<void> {
    if (closed !== undefined) return closed;
    // Someone may have deleted this host's files and another host taken its place: that one's socket stays.
    if (own !== undefined && inodeOf(paths.socket) === own) fs.rmSync(paths.socket, { force: true });
    const stopped = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    // A connection with nothing in flight would otherwise hold the server open, and so would a held one.
    for (const [socket, count] of connections) if (count === 0) socket.destroy();
    for (const response of held) response.destroy();
    closed = stopped.then(async () => {
      await Promise.allSettled(working);
    });
    return closed;
  }

  /** Reached once: after `close()`, every later request is answered 503. */
  function drain(response: http.ServerResponse): void {
    options.onDraining?.();
    // Stop listening before the reply is written, so that a client which has the reply cannot connect again.
    const done = close();
    response.setHeader('connection', 'close');
    send(response, 200, { draining: true });
    void done.then(options.onDrain);
  }

  // Closing a server removes whatever is at the path it was bound to, so it is bound under a name of its own and then
  // moved to the path clients use, over a socket a dead host left there. The name is as short as `host.sock`, because a
  // socket's path may hardly be longer.
  const bound = path.join(path.dirname(paths.socket), `.${randomBytes(4).toString('hex')}`);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(bound, () => {
      server.off('error', reject);
      resolve();
    });
  });
  try {
    fs.renameSync(bound, paths.socket);
    own = inodeOf(paths.socket);
  } catch (error) {
    server.close();
    throw error;
  }
  // A failed accept must not end the host; the client sees its own connection error and tries again.
  server.on('error', () => {});

  return { close };
}
