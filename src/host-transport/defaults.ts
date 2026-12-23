/**
 * Names and limits of the resident host's transport (ADR 16 decisions 2 and 9, Proposed). The file names and the
 * socket path are what every client uses, so a change here needs a coordinated client change.
 */

/** The host directory is `<cache root>/gsd-atlas/host-<major version>/`. */
export const HOST_DIR_PREFIX = 'host-';
export const SOCKET_FILE = 'host.sock';
/** The token that reaches the whole Request surface, on the socket only. */
export const CLIENT_TOKEN_FILE = 'client.token';
/** The token that reaches only the hook route. */
export const HOOK_TOKEN_FILE = 'hook.token';
/** The SQLite file the elected host keeps locked for its whole life. */
export const LEASE_FILE = 'host-lease.db';
/** The host's start and exit record. */
export const HOST_RECORD_FILE = 'host.json';
export const OUTAGE_LOG_FILE = 'outage.log';

/** The largest request body the host reads. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The size of a Unix socket address (`sun_path`), the closing NUL included, so a path must be shorter. */
export const SOCKET_PATH_LIMITS = { darwin: 104, linux: 108 } as const;

/** How long a client may take to send the headers, and the whole request. */
export const HEADERS_TIMEOUT_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 30_000;

/** How long a client waits for the reply to a hello before it counts the host as not serving. */
export const HELLO_TIMEOUT_MS = 2_000;

/** How often a client asks again while another process is becoming the host, and the jittered pause between asks. */
export const CONNECT_TRIES = 60;
export const CONNECT_DELAY_MIN_MS = 25;
export const CONNECT_DELAY_MAX_MS = 75;

/** The port of the loopback hook route unless user config names another (ADR 16 decision 9, Proposed). */
export const DEFAULT_HOOK_PORT = 46375;
/** A hook posts to `/hooks/<surface>/<event>`. */
export const HOOK_ROUTE_PREFIX = '/hooks/';
/** The largest hook payload the route reads. A larger one is refused, and the agent's action goes on unchecked. */
export const HOOK_MAX_BODY_BYTES = 1024 * 1024;
/**
 * After this long the SessionStart and PreCompact command hooks stop waiting for the host and print that it is
 * unreachable. The timeout written for those hooks in the agent's settings has to be longer than this.
 */
export const HOOK_COMMAND_TIMEOUT_MS = 3_000;
