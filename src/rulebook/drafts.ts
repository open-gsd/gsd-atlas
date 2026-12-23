/** Stub for the failing tests. */
export const DRAFT_PROBLEMS = {
  path: 'path',
  size: 'size',
  unreadable: 'unreadable',
  type: 'type',
  status: 'status',
  author: 'write `generated.by: agent:<name>`',
  verified: 'verified',
  approval: 'approval',
  name: 'name',
  reason: 'reason',
  fields: 'fields',
} as const;

export type DraftReading = { readonly ok: true; readonly target: string; readonly type: string } | { readonly ok: false; readonly problem: string };

export function targetOfDraft(_draftPath: string): string | null {
  return null;
}

export function draftPathOf(_targetPath: string): string | null {
  return null;
}

export function readDraft(_path: string, _text: string): DraftReading {
  return { ok: false, problem: 'not written yet' };
}
