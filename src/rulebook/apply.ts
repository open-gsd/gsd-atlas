/** Stub for the failing tests. */
import type { Clock } from '../facts/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import type { RuleSet } from './precedence.ts';
import type { ConfirmOrigin, RepositoryWriter } from './profile/confirm.ts';

export type ApplyRequest =
  | { readonly op: 'allow'; readonly rule: string; readonly api: string; readonly reason: string; readonly in?: string; readonly until?: string }
  | { readonly op: 'lower'; readonly rule: string; readonly reason: string }
  | { readonly op: 'approve'; readonly path: string };

export interface PreviewInput {
  readonly fs: ProjectFs;
  readonly set: RuleSet;
  readonly request: ApplyRequest;
  readonly now: number;
  readonly factSha256?: string;
}

export interface ApplyInput extends PreviewInput {
  readonly writer: RepositoryWriter;
  readonly previewSha256: string | undefined;
  readonly humanId: string;
  readonly origin: ConfirmOrigin;
  readonly clock: Pick<Clock, 'now'>;
  readonly version: string;
}

export interface ApplyPreview {
  readonly ok: true;
  readonly path: string;
  readonly text: string;
  readonly sha256: string;
  readonly removes?: string;
  readonly replaces: boolean;
}

export interface ApplyRefusal {
  readonly ok: false;
  readonly code: 'not_permitted' | 'bad_request';
  readonly reason: string;
}

export type ApplyResult = { readonly ok: true; readonly path: string; readonly already?: true } | ApplyRefusal;

export async function previewApply(_input: PreviewInput): Promise<ApplyPreview | ApplyRefusal> {
  return { ok: false, code: 'bad_request', reason: 'not written yet' };
}

export async function applyChangeSet(_input: ApplyInput): Promise<ApplyResult> {
  return { ok: false, code: 'bad_request', reason: 'not written yet' };
}
