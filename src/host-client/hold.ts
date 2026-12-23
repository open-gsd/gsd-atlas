/**
 * One connection to the resident host, kept open for as long as the process that asks runs (D-21). A host does not
 * count as idle while it is open, and the operating system closes it however the process ends, so no lease file,
 * heartbeat or process check is needed. It carries the client token and nothing else.
 *
 * It only joins a host that already serves: it starts none, creates no file, writes nothing to the standard streams,
 * never throws and never keeps its process alive.
 */
import http from 'node:http';
import path from 'node:path';
import { isOwnDirectory, readToken } from '../host-transport/index.ts';
import type { HostPaths } from '../host-transport/index.ts';

/** How long after a failed or ended hold it is asked for again: far less than the host's idle time. */
const HOLD_RETRY_MS = 30_000;

export function holdResidentHost(options: { readonly paths: HostPaths; readonly retryMs?: number }): { stop(): void } {
  const { paths, retryMs = HOLD_RETRY_MS } = options;
  let request: http.ClientRequest | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  function again(): void {
    if (!stopped) timer = setTimeout(ask, retryMs).unref();
  }

  function ask(): void {
    // As in `exchange`: the token goes only to a socket in a directory this user owns. Looked at for each request, and
    // without both no connection is made at all.
    const token = isOwnDirectory(path.dirname(paths.socket)) ? readToken(paths.clientToken) : undefined;
    if (token === undefined) {
      again();
      return;
    }
    const outgoing = http.request({ socketPath: paths.socket, path: '/v1/hold', headers: { authorization: `Bearer ${token}` }, agent: false });
    outgoing.on('socket', (socket) => socket.unref());
    outgoing.on('response', (response) => {
      response.on('error', () => {});
      // A host that refuses, or that has no such route, holds nothing.
      if (response.statusCode !== 200) outgoing.destroy();
      else response.resume();
    });
    outgoing.on('error', () => {});
    // However it went: no host, a refusal, or a hold that ended.
    outgoing.on('close', again);
    outgoing.end();
    request = outgoing;
  }

  ask();

  return {
    stop(): void {
      stopped = true;
      clearTimeout(timer);
      request?.destroy();
    },
  };
}
