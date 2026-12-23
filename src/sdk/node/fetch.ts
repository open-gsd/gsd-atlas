/**
 * The downloads from nodejs.org (SDK-01, D-04; ADR 33 and ADR 3, both Proposed). One host and two paths, so that no
 * request can say anything about a project or a person: a release number is the only part that varies, and the only
 * headers Atlas sets are `accept` and the validator the host itself gave. Node's `fetch` adds its own fixed headers. A
 * redirect is not followed, the body is counted as it arrives, the time is limited and the answer is untrusted.
 *
 * The global `fetch` is used as it is. Behind a proxy it does not know, a request is `offline` and the facts stay
 * missing.
 */
import { createHash } from 'node:crypto';

import { NODE_INDEX_PATH } from './releases.ts';

export const NODE_HOST = 'https://nodejs.org';
export const INDEX_MAX_BYTES = 4 * 1024 * 1024;
export const API_MAX_BYTES = 32 * 1024 * 1024;
export const INDEX_TIMEOUT_MS = 15_000;
export const API_TIMEOUT_MS = 120_000;

export type FetchFailure = 'offline' | 'timeout' | 'too_large' | 'status' | 'redirected' | 'not_json';

export type NodeJson =
  | { readonly kind: 'ok'; readonly json: unknown; readonly etag: string | null; readonly sha256: string }
  | { readonly kind: 'not_modified' }
  | { readonly kind: 'failed'; readonly reason: FetchFailure };

export interface FetchNodeJsonOptions {
  /** `/dist/index.json` or `/docs/v<release>/api/all.json`. Anything else is a `RangeError` and no request. */
  readonly path: string;
  /** The validator of the copy the caller has: an unchanged document is then `not_modified`. */
  readonly etag?: string | null | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  /** A caller that aborts gets a failure; it knows that it aborted. */
  readonly signal?: AbortSignal | undefined;
}

const API_PATH = /^\/docs\/v\d{1,3}\.\d{1,4}\.\d{1,4}\/api\/all\.json$/;
/** An entity tag as HTTP writes one. It comes from outside and goes back into a header. */
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]{0,200}"$/;

const failed = (reason: FetchFailure): NodeJson => ({ kind: 'failed', reason });
const validator = (etag: string | null | undefined): string | null => (typeof etag === 'string' && ETAG.test(etag) ? etag : null);
const ignore = (): void => {};

/** The bytes of a body, or null as soon as it is over `maxBytes`. The declared length is not believed. */
async function counted(reader: ReadableStreamDefaultReader<Uint8Array>, maxBytes: number, stopped: Promise<never>): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await Promise.race([reader.read(), stopped]);
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > maxBytes) return null;
    chunks.push(value);
  }
}

export async function fetchNodeJson(options: FetchNodeJsonOptions): Promise<NodeJson> {
  const { path, maxBytes, timeoutMs, signal } = options;
  if (path !== NODE_INDEX_PATH && !API_PATH.test(path)) throw new RangeError('not a path Atlas reads from nodejs.org');
  if (signal?.aborted === true) return failed('timeout');

  const request = options.fetch ?? fetch;
  const sent = validator(options.etag);
  const deadline = new AbortController();
  // A timer of its own, not `AbortSignal.timeout`, whose timer would let the process end in the middle of a request.
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  const stop = signal === undefined ? deadline.signal : AbortSignal.any([deadline.signal, signal]);
  const stopped = new Promise<never>((_, reject) => {
    stop.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
  });
  stopped.catch(ignore);

  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const headers = { accept: 'application/json', ...(sent === null ? {} : { 'if-none-match': sent }) };
    response = await Promise.race([request(`${NODE_HOST}${path}`, { headers, redirect: 'manual', signal: stop }), stopped]);
    const { status } = response;
    if (status === 304 && sent !== null) return { kind: 'not_modified' };
    if (response.type === 'opaqueredirect' || (status >= 300 && status < 400 && status !== 304)) return failed('redirected');
    if (status !== 200) return failed('status');

    reader = response.body?.getReader();
    const bytes = reader === undefined ? Buffer.alloc(0) : await counted(reader, maxBytes, stopped);
    if (bytes === null) return failed('too_large');
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      return failed('not_json');
    }
    return { kind: 'ok', json, etag: validator(response.headers.get('etag')), sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch {
    return failed(stop.aborted ? 'timeout' : 'offline');
  } finally {
    clearTimeout(timer);
    // What was not read is given up, so that the connection is not held.
    (reader === undefined ? response?.body?.cancel() : reader.cancel())?.catch(ignore);
  }
}
