/** Where the files of the resident host of one user and major version live (ADR 16 decision 2, Proposed). */
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  CLIENT_TOKEN_FILE,
  HOOK_TOKEN_FILE,
  HOST_DIR_PREFIX,
  HOST_RECORD_FILE,
  LEASE_FILE,
  OUTAGE_LOG_FILE,
  SOCKET_FILE,
  SOCKET_PATH_LIMITS,
} from './defaults.ts';

export interface HostPaths {
  /** The host directory, mode 0700. */
  readonly dir: string;
  /** `host.sock` in `dir`, or in a hashed directory under the temp directory when that path would be too long. */
  readonly socket: string;
  readonly clientToken: string;
  readonly hookToken: string;
  readonly lease: string;
  readonly outageLog: string;
  readonly hostRecord: string;
}

export interface HostPathsInput {
  /** The user's cache root (see `defaultCacheRoot` in the Fact Store). */
  readonly cacheRoot: string;
  readonly majorVersion: number;
  readonly platform: NodeJS.Platform;
  /**
   * The system temp directory, used when the socket path under `cacheRoot` would be too long. Every client and the
   * host must pass the same one, or they look for the socket in different places.
   */
  readonly tmpDir: string;
}

/**
 * The socket path for `dir`. A Unix socket address is small, so a long `dir` moves the socket (and nothing else) to
 * `<tmpDir>/gsd-atlas-<hash of dir>/`. The temp directory is shared, so that directory is checked for this user's
 * ownership before anyone binds in it or sends a token to it.
 */
function socketPath(dir: string, input: HostPathsInput): string {
  // Any platform other than Linux gets the smaller limit.
  const limit = input.platform === 'linux' ? SOCKET_PATH_LIMITS.linux : SOCKET_PATH_LIMITS.darwin;
  const inDir = path.join(dir, SOCKET_FILE);
  if (Buffer.byteLength(inDir) < limit) return inDir;
  const hash = createHash('sha256').update(dir).digest('hex').slice(0, 16);
  const short = path.join(input.tmpDir, `gsd-atlas-${hash}`, SOCKET_FILE);
  if (Buffer.byteLength(short) >= limit) {
    throw new Error(`the host socket path is too long in both the cache and the temp directory: ${short}`);
  }
  return short;
}

export function hostPaths(input: HostPathsInput): HostPaths {
  const dir = path.join(input.cacheRoot, 'gsd-atlas', `${HOST_DIR_PREFIX}${String(input.majorVersion)}`);
  return {
    dir,
    socket: socketPath(dir, input),
    clientToken: path.join(dir, CLIENT_TOKEN_FILE),
    hookToken: path.join(dir, HOOK_TOKEN_FILE),
    lease: path.join(dir, LEASE_FILE),
    outageLog: path.join(dir, OUTAGE_LOG_FILE),
    hostRecord: path.join(dir, HOST_RECORD_FILE),
  };
}
