export const NODE_HOST: string = '';

export type FetchFailure = 'offline' | 'timeout' | 'too_large' | 'status' | 'redirected' | 'not_json';

export type NodeJson =
  | { readonly kind: 'ok'; readonly json: unknown; readonly etag: string | null; readonly sha256: string }
  | { readonly kind: 'not_modified' }
  | { readonly kind: 'failed'; readonly reason: FetchFailure };

export interface FetchNodeJsonOptions {
  readonly path: string;
  readonly etag?: string | null | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}

export async function fetchNodeJson(_options: FetchNodeJsonOptions): Promise<NodeJson> {
  return { kind: 'failed', reason: 'offline' };
}
