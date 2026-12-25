/**
 * The hook route (ADR 16 decision 9 and ADR 31 decision 8, both Proposed): HTTP on 127.0.0.1 for agent hosts whose
 * hooks POST a payload, so that no process starts per call. Any program on the machine, and any page in a browser, can
 * try the port, so only the hook token is accepted, a request with an `Origin` or a foreign `Host` is refused, and the
 * route reaches only the handler it is given. Every refusal is a non-2xx with an empty body, which a hook host treats
 * as a non-blocking failure, so the agent's action goes on.
 */
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HEADERS_TIMEOUT_MS, HOOK_MAX_BODY_BYTES, HOOK_ROUTE_PREFIX, REQUEST_TIMEOUT_MS } from './defaults.ts';
import { readToken, tokensEqual } from './tokens.ts';

export interface HookReply {
  readonly status: number;
  /** A JSON document, or empty. */
  readonly body: string;
}

export interface ServeHookRouteOptions {
  /** 0 picks a free port. */
  readonly port: number;
  readonly hookTokenFile: string;
  readonly handle: (surface: string, event: string, body: string) => Promise<HookReply>;
  /** How long a client may take to send its headers and its request. Default 5 and 30 seconds. */
  readonly timeouts?: { readonly headersMs: number; readonly requestMs: number };
  /** Called for each call refused for its token. The hook host shows the agent nothing of it, so `status` has to. */
  readonly onRefused?: (why: 'token_rejected' | 'token_unreadable') => void;
  /**
   * Called for each call with an accepted token and path whose connection closed before its answer was sent, unless the
   * route is closing: the caller gave up, or was cut off, and the agent's action went on unchecked.
   */
  readonly onUnanswered?: () => void;
}

export type HookRoute =
  | {
      readonly listening: true;
      readonly port: number;
      /** Stop accepting connections and resolve once the requests in flight are answered. Safe to call twice. */
      close(): Promise<void>;
    }
  | { readonly listening: false; readonly error: 'EADDRINUSE'; readonly port: number };

/** `<surface>/<event>`, after the prefix. */
const ROUTE = /^([a-z0-9-]+)\/([a-z0-9-]+)$/;

/**
 * The answers written to a connection that was already closing. Node 24 drops such an answer, then calls the response
 * finished and holds no error.
 */
const dropped = new WeakSet<http.ServerResponse>();

/** The longest an answer waits for the datagram of `readWhatWasSent`, which comes back at once unless it is lost. */
const LOOPBACK_WAIT_MS = 100;

/**
 * Read what a caller has already sent before it is answered, the end or the reset of its connection too. A write to a
 * caller that has gone can succeed, and after an answer the connection is ended and nothing more is read from it, so a
 * caller that was not heard by then counts as answered. A turn of the event loop is not enough: macOS delivers what is
 * sent over loopback a little later, from a queue. So a datagram is sent to ourselves and waited for. It comes out of
 * that queue after all that went in before it, and the turn that receives it reads the connections too. Should it be
 * lost or not be sendable, the answer goes on what has been read by then.
 *
 * What cannot be known: a caller that goes after this and before it has read the answer. The write succeeds, and what
 * its connection says afterwards is what a caller that did read the answer can say too.
 */
async function readWhatWasSent(): Promise<void> {
  await new Promise<void>((resolve) => {
    const socket = dgram.createSocket('udp4');
    const done = (): void => {
      clearTimeout(bound);
      socket.close();
      // What became readable together with the datagram has been read before an immediate runs.
      setImmediate(resolve);
    };
    const bound = setTimeout(done, LOOPBACK_WAIT_MS);
    socket.once('error', done);
    socket.once('message', done);
    socket.bind(0, '127.0.0.1', () => socket.send('.', socket.address().port, '127.0.0.1'));
  });
}

/**
 * No connection is kept open after an answer. When the host has been blocked for longer than Node's keep-alive timeout,
 * that timer closes a left-open connection before the call waiting on it is read, so the call is never seen and never
 * recorded as unanswered. On loopback, a new connection for each call costs next to nothing.
 */
function send(response: http.ServerResponse, status: number, body = ''): void {
  if (response.socket?.writable !== true) dropped.add(response);
  const headers: http.OutgoingHttpHeaders = { 'content-length': Buffer.byteLength(body), connection: 'close' };
  if (body !== '') headers['content-type'] = 'application/json';
  response.writeHead(status, headers);
  response.end(body);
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

/**
 * The hook token in `file`. It costs one `stat` per call; the file is read again only when its inode, size or
 * modification time differs, so a rotated token holds from the next request on.
 */
function tokenReader(file: string): () => string | undefined {
  let held: { readonly version: string; readonly token: string } | undefined;
  return () => {
    let version: string;
    try {
      const { ino, size, mtimeNs } = fs.statSync(file, { bigint: true });
      version = `${String(ino)}:${String(size)}:${String(mtimeNs)}`;
    } catch {
      return undefined;
    }
    if (held?.version === version) return held.token;
    const token = readToken(file);
    held = token === undefined ? undefined : { version, token };
    return token;
  };
}

/** Serve the hook route on 127.0.0.1 only. A port that is taken is a result, not an error. */
export async function serveHookRoute(options: ServeHookRouteOptions): Promise<HookRoute> {
  const { handle } = options;
  const headersMs = options.timeouts?.headersMs ?? HEADERS_TIMEOUT_MS;
  const requestMs = options.timeouts?.requestMs ?? REQUEST_TIMEOUT_MS;
  const token = tokenReader(options.hookTokenFile);

  /** The port bound, which the `Host` of a request has to name. */
  let port = options.port;
  /** Requests being worked on, each until its response is finished or its connection is gone. */
  const working = new Set<Promise<unknown>>();
  let closed: Promise<void> | undefined;

  function authorised(incoming: http.IncomingMessage): boolean {
    const expected = token();
    const header = incoming.headers.authorization;
    if (expected !== undefined && header !== undefined && header.startsWith('Bearer ') && tokensEqual(header.slice(7), expected)) return true;
    options.onRefused?.(expected === undefined ? 'token_unreadable' : 'token_rejected');
    return false;
  }

  /** Read the body away without keeping it, then answer with the status alone. */
  async function refuse(incoming: http.IncomingMessage, response: http.ServerResponse, status: number): Promise<void> {
    await readBody(incoming, 0, requestMs);
    send(response, status);
  }

  /**
   * The checks run in this order: declared body size, Host, Origin, token, path, body size as read. `accept` is called
   * once the token and the path have passed, before the body is read.
   */
  async function route(incoming: http.IncomingMessage, response: http.ServerResponse, accept: () => void): Promise<void> {
    if (Number(incoming.headers['content-length'] ?? 0) > HOOK_MAX_BODY_BYTES) return refuse(incoming, response, 413);
    const { host, origin } = incoming.headers;
    // Another name for this address is what DNS rebinding looks like, and only a browser sends an Origin.
    if (host !== `127.0.0.1:${String(port)}` && host !== `localhost:${String(port)}`) return refuse(incoming, response, 403);
    if (origin !== undefined) return refuse(incoming, response, 403);
    if (!authorised(incoming)) return refuse(incoming, response, 401);
    const url = incoming.url ?? '';
    const match = incoming.method === 'POST' && url.startsWith(HOOK_ROUTE_PREFIX) ? ROUTE.exec(url.slice(HOOK_ROUTE_PREFIX.length)) : null;
    if (match === null) return refuse(incoming, response, 404);
    accept();
    const body = await readBody(incoming, HOOK_MAX_BODY_BYTES, requestMs);
    const reply = body === undefined ? { status: 413, body: '' } : await handle(match[1] ?? '', match[2] ?? '', body);
    await readWhatWasSent();
    send(response, reply.status, reply.body);
  }

  const server = http.createServer(
    { headersTimeout: headersMs, requestTimeout: requestMs, connectionsCheckingInterval: Math.min(1_000, requestMs) },
    (incoming, response) => {
      let accepted = false;
      // Kept now: the response is detached from its connection once it has been written.
      const connection = incoming.socket;
      const answered = new Promise<void>((resolve) =>
        response.on('close', () => {
          resolve();
          // A closing route ends connections itself, so what ends then says nothing about the caller.
          // `writableFinished` alone is not enough: Node 24 sets it also when the write failed because the caller had
          // gone. The connection then holds the error.
          const unsent = !response.writableFinished || connection.errored !== null || dropped.has(response);
          if (accepted && closed === undefined && unsent) options.onUnanswered?.();
        }),
      );
      const work = route(incoming, response, () => {
        accepted = true;
      }).catch(async () => {
        // The cause is not sent back: it can name local paths.
        if (response.headersSent || incoming.socket.destroyed) return void response.destroy();
        if (accepted) await readWhatWasSent();
        send(response, 500);
      });
      const pending = Promise.all([work, answered]);
      working.add(pending);
      void pending.finally(() => working.delete(pending));
    },
  );

  const taken = await new Promise<boolean>((resolve, reject) => {
    const failed = (error: NodeJS.ErrnoException): void => {
      if (error.code === 'EADDRINUSE') resolve(true);
      else reject(error);
    };
    server.once('error', failed);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', failed);
      resolve(false);
    });
  });
  if (taken) return { listening: false, error: 'EADDRINUSE', port: options.port };
  port = (server.address() as AddressInfo).port;
  // A failed accept must not end the host; the client sees its own connection error.
  server.on('error', () => {});

  async function stop(): Promise<void> {
    const stopped = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await Promise.allSettled(working);
    // Nothing is left that waits for an answer; a half-sent request would otherwise hold the server open.
    server.closeAllConnections();
    await stopped;
  }

  return {
    listening: true,
    port,
    close: () => (closed ??= stop()),
  };
}
