/**
 * The hook route (ADR 16 decision 9 and ADR 31 decision 8, both Proposed): HTTP on 127.0.0.1 for agent hosts whose
 * hooks POST a payload, so that no process starts per call. Only the hook token is accepted, and the route reaches only
 * the handler it is given. Every refusal is a non-2xx with an empty body, which a hook host treats as a non-blocking
 * failure, so the agent's action goes on.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HOOK_MAX_BODY_BYTES, HOOK_ROUTE_PREFIX } from './defaults.ts';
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
}

export type HookRoute =
  | { readonly listening: true; readonly port: number; close(): Promise<void> }
  | { readonly listening: false; readonly error: 'EADDRINUSE'; readonly port: number };

/** `<surface>/<event>`, after the prefix. */
const ROUTE = /^([a-z0-9-]+)\/([a-z0-9-]+)$/;

function send(response: http.ServerResponse, status: number, body = ''): void {
  const headers: http.OutgoingHttpHeaders = { 'content-length': Buffer.byteLength(body) };
  if (body !== '') headers['content-type'] = 'application/json';
  response.writeHead(status, headers);
  response.end(body);
}

/**
 * The request body, or undefined when it holds more than `cap` bytes; nothing past the cap is kept, but it is still
 * read, so that the client can finish sending and then see the answer.
 */
function readBody(incoming: http.IncomingMessage, cap: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    incoming.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= cap) chunks.push(chunk);
      else chunks.length = 0;
    });
    incoming.on('end', () => resolve(size <= cap ? Buffer.concat(chunks).toString('utf8') : undefined));
    incoming.on('error', reject);
    incoming.on('close', () => reject(new Error('the request ended early')));
  });
}

/** Serve the hook route on 127.0.0.1 only. A port that is taken is a result, not an error. */
export async function serveHookRoute(options: ServeHookRouteOptions): Promise<HookRoute> {
  const { hookTokenFile, handle } = options;

  function authorised(incoming: http.IncomingMessage): boolean {
    const expected = readToken(hookTokenFile);
    const header = incoming.headers.authorization;
    return expected !== undefined && header !== undefined && header.startsWith('Bearer ') && tokensEqual(header.slice(7), expected);
  }

  /** Read the body away without keeping it, then answer with the status alone. */
  async function refuse(incoming: http.IncomingMessage, response: http.ServerResponse, status: number): Promise<void> {
    await readBody(incoming, 0);
    send(response, status);
  }

  /** The checks run in this order: declared body size, token, path, body size as read. */
  async function route(incoming: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (Number(incoming.headers['content-length'] ?? 0) > HOOK_MAX_BODY_BYTES) return refuse(incoming, response, 413);
    if (!authorised(incoming)) return refuse(incoming, response, 401);
    const url = incoming.url ?? '';
    const match = incoming.method === 'POST' && url.startsWith(HOOK_ROUTE_PREFIX) ? ROUTE.exec(url.slice(HOOK_ROUTE_PREFIX.length)) : null;
    if (match === null) return refuse(incoming, response, 404);
    const body = await readBody(incoming, HOOK_MAX_BODY_BYTES);
    if (body === undefined) return send(response, 413);
    const reply = await handle(match[1] ?? '', match[2] ?? '', body);
    send(response, reply.status, reply.body);
  }

  const server = http.createServer((incoming, response) => {
    void route(incoming, response).catch(() => {
      if (response.headersSent || incoming.socket.destroyed) response.destroy();
      else send(response, 500);
    });
  });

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
  // A failed accept must not end the host; the client sees its own connection error.
  server.on('error', () => {});

  return {
    listening: true,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
