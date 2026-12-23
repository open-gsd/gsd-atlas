/**
 * The host's two bearer tokens. Each is 32 random bytes in hex, in a file of mode 0600 inside the host directory
 * (mode 0700), written to a temp file and renamed into place. They outlive the host: a restart changes neither.
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HostPaths } from './paths.ts';

export type RandomSource = (size: number) => Uint8Array;

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** Create `dir` for this user only, and refuse one that is a link, not a directory, or another user's. */
export function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!isOwnDirectory(dir)) throw new Error(`refusing to use ${dir}: it is not a directory owned by this user`);
  fs.chmodSync(dir, 0o700);
}

/** True when `dir` is a real directory (not a link) that belongs to this user. */
export function isOwnDirectory(dir: string): boolean {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && (process.getuid === undefined || stat.uid === process.getuid());
  } catch {
    return false;
  }
}

function writeToken(file: string, random: RandomSource): string {
  const token = Buffer.from(random(TOKEN_BYTES)).toString('hex');
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, token, { mode: 0o600, flag: 'wx' });
    fs.chmodSync(temp, 0o600); // the umask may have narrowed or left the mode
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return token;
}

/** Create whichever token file is missing. An existing file is never rewritten, whatever it holds. */
export function ensureTokens(paths: HostPaths, random: RandomSource = randomBytes): void {
  ensurePrivateDir(paths.dir);
  for (const file of [paths.clientToken, paths.hookToken]) {
    if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
    else writeToken(file, random);
  }
}

/**
 * Write a new token over each file that holds none: missing, empty, damaged or unreadable. Only the process that holds
 * the host lease may call this, so no two processes replace one another's. A replaced hook token leaves the one in the
 * user's settings stale; the host counts the calls it then refuses, for `status`.
 */
export function repairTokens(paths: HostPaths, random: RandomSource = randomBytes): void {
  ensurePrivateDir(paths.dir);
  for (const file of [paths.clientToken, paths.hookToken]) if (readToken(file) === undefined) writeToken(file, random);
}

/** Replace the hook token and return the new one. The client token is not touched. */
export function rotateHookToken(paths: HostPaths, random: RandomSource = randomBytes): string {
  ensurePrivateDir(paths.dir);
  return writeToken(paths.hookToken, random);
}

/** The token in `file`, or undefined when the file is missing, unreadable or not a token. */
export function readToken(file: string): string | undefined {
  try {
    const token = fs.readFileSync(file, 'utf8').trim();
    return TOKEN_PATTERN.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/** Compare two tokens in constant time; false when their lengths differ. */
export function tokensEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
