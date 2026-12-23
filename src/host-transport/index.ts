/**
 * The resident host's transport: one host per user and major version, elected with a lease, serving HTTP over a
 * Unix socket behind a token, and the loopback hook route behind a second one (ADR 16 and ADR 31, both Proposed).
 */
export {
  CLIENT_TOKEN_FILE,
  DEFAULT_HOOK_PORT,
  HOOK_COMMAND_TIMEOUT_MS,
  HOOK_MAX_BODY_BYTES,
  HOOK_ROUTE_PREFIX,
  HOOK_TOKEN_FILE,
  HOST_DIR_PREFIX,
  HOST_RECORD_FILE,
  HOST_SILENT_MS,
  LEASE_FILE,
  MAX_BODY_BYTES,
  OUTAGE_LOG_FILE,
  SOCKET_FILE,
  SOCKET_PATH_LIMITS,
} from './defaults.ts';
export { HostSilent, exchange } from './exchange.ts';
export type { Reply } from './exchange.ts';
export { askHello, connectOrElect, electHost, sayHello } from './election.ts';
export type { ConnectDeps, Connection, ElectDeps, Election, Hello } from './election.ts';
export { hostPaths } from './paths.ts';
export type { HostPaths, HostPathsInput } from './paths.ts';
export { serveHostSocket } from './server.ts';
export type { HostSocketServer, ServeHostSocketOptions, TransportOrigin } from './server.ts';
export { ensureTokens, isOwnDirectory, readToken, repairTokens, rotateHookToken, tokensEqual } from './tokens.ts';
export type { RandomSource } from './tokens.ts';
export { serveHookRoute } from './hook-route.ts';
export type { HookReply, HookRoute, ServeHookRouteOptions } from './hook-route.ts';
export { OUTAGE_REASONS, appendOutage, dropOutages, keepLastTold, lastToldOutage, outagesWithout, pendingOutages } from './outage.ts';
export type { Outage, OutageLog, OutageReason } from './outage.ts';
export { predecessorOutage, readHostRecord, recordHostExit, recordHostStart } from './host-record.ts';
export type { HostExit, HostExitReason, HostRecord, HostRecordPaths, HostStart, PredecessorOutage } from './host-record.ts';
