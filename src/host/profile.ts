/**
 * The profile request kinds (PROF-03 and PROF-05; ADR 31 decision 13 and ADR 32 decision 6, both Proposed): preview,
 * confirm and status of a repository's environment profile. The Host resolves the repository and hands the work to the
 * Rulebook. Confirming is a person's: a request whose origin is not `cli` is refused before its arguments are read.
 *
 * The preview and the status carry values read from the project's files. A surface that prints them cleans them.
 */
import { z } from 'zod';
import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { ERROR_SCHEMA, errorEnvelope } from '../query/index.ts';
import { confirmProfile, createRepositoryWriter, previewConfirm } from '../rulebook/index.ts';
import type { ProfileReading, ProfileRefusal } from '../rulebook/index.ts';
import { notePersonWrite } from './person-writes.ts';
import { firstProblem } from './route.ts';
import type { Resolved, Selection } from './route.ts';
import type { RequestContext } from './types.ts';

export const PROFILE_KINDS = ['profile_preview', 'profile_confirm', 'profile_status'] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];

export const isProfileKind = (kind: string): kind is ProfileKind => (PROFILE_KINDS as readonly string[]).includes(kind);

export const PROFILE_PREVIEW_SCHEMA = 'gsd-atlas.profile-preview/1';
export const PROFILE_CONFIRM_SCHEMA = 'gsd-atlas.profile-confirm/1';
export const PROFILE_STATUS_SCHEMA = 'gsd-atlas.profile-status/1';

export interface ProfileDeps {
  readonly clock: Pick<Clock, 'now'>;
  /** The Atlas version a confirmation records. */
  readonly version: string;
  resolveRepo(selection: Selection): Promise<Resolved | null>;
  /** Where the profile stands, as every answer of the host reads it. Preview and confirm read the worktree's files. */
  readProfile(repo: Resolved): Promise<ProfileReading>;
  /** A profile was confirmed: what follows from it starts here. The reply does not wait for it. */
  onConfirmed?(repo: Resolved): void;
}

const text = z.string().min(1);
const selection = { repo: text.optional(), cwd: text.optional() };
/** The Rulebook checks each edit's name and value. */
const edits = z.record(z.string(), z.unknown()).optional();

const SCHEMAS = {
  profile_preview: z.strictObject({ ...selection, edits }),
  profile_confirm: z.strictObject({ ...selection, edits, sha256: z.string().optional(), human_id: z.string().optional() }),
  profile_status: z.strictObject({ ...selection }),
} as const;

interface Args {
  readonly repo?: string;
  readonly cwd?: string;
  readonly edits?: Record<string, unknown>;
  readonly sha256?: string;
  readonly human_id?: string;
}

const CONFIRM_FORBIDDEN = 'A profile is confirmed only by a person at a terminal; this server cannot confirm one.';

/** The Rulebook's refusal as an envelope. `reason` is one of its fixed codes, never repository text. */
function refused(refusal: ProfileRefusal): Envelope {
  return failEnvelope(ERROR_SCHEMA, [diagnostic(refusal.code, 'error', `The profile was not accepted: ${refusal.reason}.`, refusal.reason)]);
}

/** The Rulebook's view of the worktree's files, through the confined reader. */
export function projectFs(repo: Pick<Resolved, 'tree' | 'worktree'>): ProjectFs {
  const read = (file: string) => repo.tree.readText(repo.worktree, file);
  return {
    readText: read,
    async exists(files) {
      const found = new Set<string>();
      for (const file of files) if ((await read(file)).kind === 'ok') found.add(file);
      return found;
    },
  };
}

export async function handleProfile(kind: ProfileKind, request: Request, context: RequestContext, deps: ProfileDeps): Promise<Envelope> {
  if (kind === 'profile_confirm' && context.origin !== 'cli') return errorEnvelope('not_permitted', CONFIRM_FORBIDDEN);
  const parsed = SCHEMAS[kind].safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const args = parsed.data as Args;
  const repo = await deps.resolveRepo({ repo: args.repo, cwd: args.cwd });
  if (repo === null) return errorEnvelope('not_a_repo', 'repo must be an existing directory inside a git repository.');

  if (kind === 'profile_status') return okEnvelope(PROFILE_STATUS_SCHEMA, await deps.readProfile(repo));

  const project = { fs: projectFs(repo), root: '', edits: args.edits ?? {} };
  if (kind === 'profile_preview') {
    const preview = await previewConfirm(project);
    if (!preview.ok) return refused(preview);
    const { ok: _ok, ...shown } = preview;
    return okEnvelope(PROFILE_PREVIEW_SCHEMA, shown);
  }

  const written = await confirmProfile({
    ...project,
    writer: createRepositoryWriter(repo.worktree),
    previewSha256: args.sha256,
    humanId: args.human_id ?? '',
    origin: context.origin,
    clock: deps.clock,
    version: deps.version,
  });
  if (!written.ok) return refused(written);
  const now = await projectFs(repo).readText(written.path);
  if (now.kind === 'ok') notePersonWrite(repo.worktree, written.path, now.text);
  deps.onConfirmed?.(repo);
  return okEnvelope(PROFILE_CONFIRM_SCHEMA, { path: written.path });
}
