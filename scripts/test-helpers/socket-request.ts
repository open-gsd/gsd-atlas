/**
 * Test support for the resident host transport: one HTTP request over a Unix socket, on its own connection.
 * Lives outside `src` so it is neither built nor run as a test.
 */
import http from 'node:http';

export interface SocketRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  /** Sent as `Authorization: Bearer <token>` when given. */
  readonly token?: string | undefined;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Keep the connection for reuse; by default each request has its own. */
  readonly agent?: http.Agent;
}

export interface SocketReply {
  readonly status: number;
  /** The parsed JSON body, or the text when it is not JSON. */
  readonly body: unknown;
}

export function socketRequest(socketPath: string, request: SocketRequest): Promise<SocketReply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...request.headers };
    if (request.token !== undefined) headers['authorization'] = `Bearer ${request.token}`;
    const outgoing = http.request(
      { socketPath, method: request.method, path: request.path, headers, agent: request.agent ?? false, timeout: 20_000 },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown = text;
          try {
            body = JSON.parse(text);
          } catch {
            // kept as text
          }
          resolve({ status: response.statusCode ?? 0, body });
        });
      },
    );
    outgoing.on('timeout', () => outgoing.destroy(new Error('the request timed out')));
    outgoing.on('error', reject);
    outgoing.end(request.body);
  });
}
