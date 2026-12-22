/** Where the files of the resident host of one user and major version live (ADR 16 decision 2, Proposed). */
import path from 'node:path';
import {
  CLIENT_TOKEN_FILE,
  HOOK_TOKEN_FILE,
  HOST_DIR_PREFIX,
  HOST_RECORD_FILE,
  LEASE_FILE,
  OUTAGE_LOG_FILE,
  SOCKET_FILE,
} from './defaults.ts';

export interface HostPaths {
  /** The host directory, mode 0700. */
  readonly dir: string;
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
  /** The system temp directory, used when the socket path under `cacheRoot` would be too long. */
  readonly tmpDir: string;
}

export function hostPaths(input: HostPathsInput): HostPaths {
  const dir = path.join(input.cacheRoot, 'gsd-atlas', `${HOST_DIR_PREFIX}${String(input.majorVersion)}`);
  return {
    dir,
    socket: path.join(dir, SOCKET_FILE),
    clientToken: path.join(dir, CLIENT_TOKEN_FILE),
    hookToken: path.join(dir, HOOK_TOKEN_FILE),
    lease: path.join(dir, LEASE_FILE),
    outageLog: path.join(dir, OUTAGE_LOG_FILE),
    hostRecord: path.join(dir, HOST_RECORD_FILE),
  };
}
