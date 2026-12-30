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

/** The ports a person allows, `from` and `to` both included. */
export interface AllowedPorts {
  readonly from: number;
  readonly to: number;
}

export interface PickHookPortOptions {
  /** The person's range. Absent: `HOOK_PORT_RANGE`, with `HOOK_PORT_TRIES` tries. */
  readonly range?: AllowedPorts;
  /** TEST ONLY: a random whole number from `from` up to, not including, `below`. */
  readonly draw?: (from: number, below: number) => number;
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

/**
 * Every port of the range in a random order, each tried once, so the range is never called full while one of its ports is
 * free. The order is shuffled one step for each try.
 */
async function pickAllowed(
  range: AllowedPorts,
  draw: (from: number, below: number) => number,
  isFree: (port: number) => Promise<boolean>,
): Promise<number | undefined> {
  const ports = Array.from({ length: range.to - range.from + 1 }, (_, at) => range.from + at);
  for (let at = 0; at < ports.length; at += 1) {
    const other = draw(at, ports.length);
    const port = ports[other] as number;
    ports[other] = ports[at] as number;
    if (await isFree(port)) return port;
  }
  return undefined;
}

/** A free port, or undefined when none was found: in the whole of a given range, else in `HOOK_PORT_TRIES` tries. */
export async function pickHookPort(options: PickHookPortOptions = {}): Promise<number | undefined> {
  const draw = options.draw ?? ((from: number, below: number) => randomInt(from, below));
  const isFree = options.isFree ?? canListen;
  if (options.range !== undefined) return pickAllowed(options.range, draw, isFree);
  for (let attempt = 0; attempt < HOOK_PORT_TRIES; attempt += 1) {
    const port = draw(HOOK_PORT_RANGE.from, HOOK_PORT_RANGE.below);
    if (await isFree(port)) return port;
  }
  return undefined;
}
