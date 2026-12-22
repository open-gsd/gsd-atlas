/**
 * The host's Unix socket endpoint (ADR 16 decision 9, Proposed): HTTP/1.1, every route behind the client token.
 * It knows nothing about the Host, the Guide or tenants; the handler it is given does the work.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Envelope, Request } from '../facts/index.ts';
import { HEADERS_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from './defaults.ts';
import type { HostPaths } from './paths.ts';
import { ensurePrivateDir, ensureTokens, readToken, tokensEqual } from './tokens.ts';

/** Who a request says it comes from. */
export type TransportOrigin = 'cli' | 'mcp' | 'hook';

export interface ServeHostSocketOptions {
  readonly paths: HostPaths;
  readonly handle: (request: Request, origin: TransportOrigin) => Promise<Envelope>;
  /** The build version hello reports. */
  readonly build: string;
  readonly protocol: number;
  /** Called once, after a drain request has been served and the requests in flight have finished. */
  readonly onDrain: () => void;
}

export interface HostSocketServer {
  /** Stop accepting connections and resolve once the requests in flight have finished. Safe to call twice. */
  close(): Promise<void>;
}

function send(response: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  response.end(text);
}

function fail(response: http.ServerResponse, status: number, code: string, message: string): void {
  send(response, status, { error: { code, message } });
}

async function readBody(incoming: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Serve the host socket. Only the process that holds the host lease may call this: it removes a socket file that a
 * dead host left behind before it binds.
 */
export async function serveHostSocket(options: ServeHostSocketOptions): Promise<HostSocketServer> {
  const { paths, handle, build, protocol } = options;
  ensureTokens(paths);
  ensurePrivateDir(path.dirname(paths.socket));

  /** The token is read for each request, so the file alone decides which token is valid. */
  function authorised(incoming: http.IncomingMessage): boolean {
    const expected = readToken(paths.clientToken);
    const header = incoming.headers.authorization;
    return expected !== undefined && header !== undefined && header.startsWith('Bearer ') && tokensEqual(header.slice(7), expected);
  }

  async function route(incoming: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!authorised(incoming)) {
      fail(response, 401, 'unauthorised', 'a valid client token is required');
      return;
    }
    if (incoming.method === 'GET' && incoming.url === '/v1/hello') {
      send(response, 200, { protocol, build, pid: process.pid });
      return;
    }
    if (incoming.method === 'POST' && incoming.url === '/v1/handle') {
      const header = incoming.headers['x-atlas-origin'];
      const origin: TransportOrigin = header === 'cli' || header === 'hook' ? header : 'mcp';
      const request = JSON.parse(await readBody(incoming)) as Request;
      send(response, 200, await handle(request, origin));
      return;
    }
    fail(response, 404, 'not_found', 'no such route');
  }

  const server = http.createServer(
    { headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS, connectionsCheckingInterval: 1_000 },
    (incoming, response) => {
      route(incoming, response).catch(() => {
        // The cause is not sent back: it can name local paths.
        if (response.headersSent) response.destroy();
        else fail(response, 500, 'internal_error', 'the host could not answer this request');
      });
    },
  );

  fs.rmSync(paths.socket, { force: true });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(paths.socket, () => {
      server.off('error', reject);
      resolve();
    });
  });
  // A failed accept must not end the host; the client sees its own connection error and tries again.
  server.on('error', () => {});

  let closed: Promise<void> | undefined;
  return {
    close() {
      closed ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closed;
    },
  };
}
