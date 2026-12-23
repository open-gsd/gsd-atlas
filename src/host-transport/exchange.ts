/**
 * One request to the host socket and its reply, given up when the host falls silent. A request may take as long as it
 * needs: while it is worked on the host says so every few seconds, and any word from it starts the wait again.
 */
import http from 'node:http';
import path from 'node:path';
import type { Clock } from '../facts/index.ts';
import type { HostPaths } from './paths.ts';
import { isOwnDirectory, readToken } from './tokens.ts';

export interface ExchangeRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface Reply {
  readonly status: number;
  readonly text: string;
}

/** The host took the connection and then said nothing for the whole wait: it is stopped, or it hangs. */
export class HostSilent extends Error {
  constructor(silentMs: number) {
    super(`it took the connection and gave no sign of life for ${String(silentMs / 1_000)} seconds`);
  }
}

/** The wait is counted in this many steps, so that a client which was itself stopped for a while does not blame the host. */
const STEPS = 12;

/** Call `silent` once `silentMs` have passed without `heard()`. */
function watchSilence(clock: Pick<Clock, 'after'>, silentMs: number, silent: () => void): { heard(): void; stop(): void } {
  let passed = 0;
  let cancel = (): void => {};
  const step = (): void => {
    cancel = clock.after(silentMs / STEPS, () => {
      passed += 1;
      if (passed >= STEPS) silent();
      else step();
    });
  };
  step();
  return {
    heard: () => {
      passed = 0;
    },
    stop: () => cancel(),
  };
}

/**
 * Send `request` with the client token. The token goes only to a socket in a directory this user owns, so a socket
 * another user planted never receives it. Rejects with `HostSilent`, or with the connection's own error.
 */
export function exchange(paths: HostPaths, request: ExchangeRequest, silentMs: number, clock: Pick<Clock, 'after'>): Promise<Reply> {
  const token = readToken(paths.clientToken);
  if (token === undefined || !isOwnDirectory(path.dirname(paths.socket))) {
    return Promise.reject(Object.assign(new Error('no resident host has started here'), { code: 'ENOENT' }));
  }
  const body = request.body ?? '';
  return new Promise<Reply>((resolve, reject) => {
    const outgoing = http.request({
      socketPath: paths.socket,
      method: request.method,
      path: request.path,
      headers: { ...request.headers, authorization: `Bearer ${token}`, 'content-length': Buffer.byteLength(body) },
      agent: false,
    });
    const silence = watchSilence(clock, silentMs, () => {
      reject(new HostSilent(silentMs));
      outgoing.destroy();
    });
    const failed = (error: Error): void => {
      silence.stop();
      reject(error);
    };
    outgoing.on('information', () => silence.heard());
    outgoing.on('error', failed);
    outgoing.on('response', (response) => {
      silence.heard();
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        silence.heard();
        chunks.push(chunk);
      });
      response.on('error', failed);
      response.on('end', () => {
        silence.stop();
        resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    outgoing.end(body);
  });
}
