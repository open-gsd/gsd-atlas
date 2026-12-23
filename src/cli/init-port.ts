/**
 * The choice of a user's hook port (team decision: a port of their own, so that no one can know it beforehand). It is
 * drawn at random from a range below the ports operating systems give to outgoing connections (Linux from 32768, macOS
 * from 49152), so an ordinary connection is unlikely to hold it when the resident host starts. Imports node: built-ins
 * only (adapter rule).
 *
 * A random port is harder to guess, not secret: another account on the machine can still find it while the host listens.
 */
import { randomInt } from 'node:crypto';
import net from 'node:net';

/** `from` is included and `below` is not. */
export const HOOK_PORT_RANGE = { from: 20_000, below: 32_768 } as const;

export const HOOK_PORT_TRIES = 32;

export interface PickHookPortOptions {
  /** TEST ONLY: the source of candidates. */
  readonly draw?: () => number;
  /** TEST ONLY: whether a candidate can be listened on. */
  readonly isFree?: (port: number) => Promise<boolean>;
}

/** True when 127.0.0.1 can be listened on at `port` now. */
function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** A free port, or undefined when none of the tries found one. */
export async function pickHookPort(options: PickHookPortOptions = {}): Promise<number | undefined> {
  const draw = options.draw ?? (() => randomInt(HOOK_PORT_RANGE.from, HOOK_PORT_RANGE.below));
  const isFree = options.isFree ?? canListen;
  for (let attempt = 0; attempt < HOOK_PORT_TRIES; attempt += 1) {
    const port = draw();
    if (await isFree(port)) return port;
  }
  return undefined;
}
