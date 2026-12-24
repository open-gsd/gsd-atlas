/**
 * Turns a proposed profile into the OKF concept in the repository (PROF-03, PROF-04; ADR 32 decision 6 and ADR 31
 * decision 13, both Proposed). It follows the alpha's `allow`: a preview with its hash, then a write that recomputes
 * the preview and requires the same hash. The concept is the one file Atlas writes inside a repository.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isInside } from '../../facts/index.ts';
import type { Clock } from '../../facts/index.ts';
import type { ProjectFs } from '../../project-model/index.ts';
import { parseConcept, renderConcept } from '../okf/frontmatter.ts';
import type { Concept } from '../okf/frontmatter.ts';
import { buildProfileConcept, conceptPathIn } from './concept.ts';
import type { ProfileEdits } from './concept.ts';
import { proposeProfile } from './propose.ts';
import { profileDifference, readConfirmed } from './status.ts';
import type { ProfileDifference } from './status.ts';
import type { ProfileProposal } from './types.ts';

export type ConfirmOrigin = 'cli' | 'mcp' | 'hook';

export interface RepositoryWriter {
  /** The repository's real path, or the path as given when it does not resolve: one name, however it was reached. */
  readonly repository: string;
  /** `refused` for a path that is not inside the repository. The file is replaced whole or left as it was. */
  writeText(relPath: string, text: string): Promise<'written' | 'refused' | 'failed'>;
  /** Removes a file of the repository. `removed` also when it is already gone. */
  remove(relPath: string): Promise<'removed' | 'refused' | 'failed'>;
}

/** The names of a repo-relative `/` path, or undefined when it could lead elsewhere. */
function namesOf(relPath: string): { readonly folders: readonly string[]; readonly file: string } | undefined {
  const folders = relPath.split('/');
  const file = folders.pop() ?? '';
  if (path.isAbsolute(relPath) || [...folders, file].some((s) => s === '' || s === '.' || s === '..')) return undefined;
  return { folders, file };
}

/**
 * A writer confined to `repoDir`: a temporary file in the target's directory, flushed, then renamed over the target.
 * Every directory on the way is resolved before anything is made or written in it, so a link that leads out of the
 * repository is refused. A directory swapped for a link during the write is a race this narrows and cannot close.
 */
export function createRepositoryWriter(repoDir: string): RepositoryWriter {
  let repository = path.resolve(repoDir);
  try {
    repository = fs.realpathSync.native(repoDir);
  } catch {
    // A folder that is not there: writing says so.
  }
  return {
    repository,
    async remove(relPath) {
      const names = namesOf(relPath);
      if (names === undefined) return 'refused';
      try {
        const root = fs.realpathSync.native(repoDir);
        let dir = root;
        for (const segment of names.folders) {
          dir = fs.realpathSync.native(path.join(dir, segment));
          if (!isInside(root, dir)) return 'refused';
        }
        // A link in the last place is removed itself, not what it points at.
        await fs.promises.unlink(path.join(dir, names.file));
        return 'removed';
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        return code === 'ENOENT' || code === 'ENOTDIR' ? 'removed' : 'failed';
      }
    },
    async writeText(relPath, text) {
      const names = namesOf(relPath);
      if (names === undefined) return 'refused';
      const { folders: segments, file: name } = names;
      let temporary: string | undefined;
      try {
        const root = fs.realpathSync.native(repoDir);
        let dir = root;
        for (const segment of segments) {
          const next = path.join(dir, segment);
          try {
            await fs.promises.mkdir(next);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          }
          dir = fs.realpathSync.native(next);
          if (!isInside(root, dir)) return 'refused';
        }
        temporary = path.join(dir, `.${name}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`);
        const handle = await fs.promises.open(temporary, 'wx');
        try {
          await handle.writeFile(text);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.promises.rename(temporary, path.join(dir, name));
        temporary = undefined;
        return 'written';
      } catch {
        return 'failed';
      } finally {
        if (temporary !== undefined) await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
      }
    },
  };
}

export const PROFILE_EDITABLE_FIELDS = ['node_floor', 'ts_target', 'ts_lib', 'rule_packs'] as const;

/**
 * The values of the `target` option in the TypeScript tsconfig reference, its "Allowed" list at
 * https://www.typescriptlang.org/tsconfig/#target, read 2026-12-22. Compared without regard to case. The installed
 * compiler is not asked: the rulebook never imports it, and a repository may have none.
 */
const TS_TARGET_VALUES = [
  'es6', 'es2015', 'es2016', 'es2017', 'es2018', 'es2019', 'es2020', 'es2021', 'es2022', 'es2023', 'es2024', 'es2025', 'es2026', 'esnext',
] as const;

const VERSION = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const LIB_NAME = /^[A-Za-z0-9]{1,32}(?:\.[A-Za-z0-9_]{1,32}){0,3}$/;
const RULE_PACK = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** The id a person types when confirming or approving. */
export const HUMAN_ID = /^[A-Za-z0-9._@-]{1,64}$/;

const matches = (value: unknown, pattern: RegExp): boolean => typeof value === 'string' && pattern.test(value);
const listOf = (value: unknown, pattern: RegExp, max: number): boolean =>
  Array.isArray(value) && value.length <= max && value.every((item) => matches(item, pattern));

const VALID: Readonly<Record<(typeof PROFILE_EDITABLE_FIELDS)[number], (value: unknown) => boolean>> = {
  node_floor: (value) => matches(value, VERSION),
  ts_target: (value) => typeof value === 'string' && (TS_TARGET_VALUES as readonly string[]).includes(value.toLowerCase()),
  ts_lib: (value) => listOf(value, LIB_NAME, 128),
  rule_packs: (value) => listOf(value, RULE_PACK, 32),
};

export type ProfileRefusalReason =
  | 'not_a_person'
  | 'no_preview'
  | 'stale_preview'
  | 'unknown_field'
  | 'invalid_value'
  | 'invalid_human_id'
  | 'existing_unreadable'
  | 'write_refused'
  | 'write_failed';

export interface ProfileRefusal {
  readonly ok: false;
  readonly code: 'not_permitted' | 'bad_request';
  /** A fixed code. Never repository text. */
  readonly reason: ProfileRefusalReason;
}

const refuse = (code: ProfileRefusal['code'], reason: ProfileRefusalReason): ProfileRefusal => ({ ok: false, code, reason });

/** The edits as typed values, or why not. What arrives here may be any JSON. */
function checkEdits(edits: unknown): { readonly ok: true; readonly edits: ProfileEdits } | ProfileRefusal {
  if (typeof edits !== 'object' || edits === null || Array.isArray(edits)) return refuse('bad_request', 'invalid_value');
  for (const [field, value] of Object.entries(edits)) {
    if (!(PROFILE_EDITABLE_FIELDS as readonly string[]).includes(field)) return refuse('bad_request', 'unknown_field');
    if (!VALID[field as keyof typeof VALID](value)) return refuse('bad_request', 'invalid_value');
  }
  return { ok: true, edits: edits as ProfileEdits };
}

export interface ProfilePreview {
  readonly ok: true;
  /** The concept as it will be written, without who confirmed it and when. */
  readonly concept_text: string;
  /** sha256 of `concept_text`, which holds the inputs hash: what the confirm call has to repeat. */
  readonly sha256: string;
  readonly proposal: ProfileProposal;
  /** Empty when there is no confirmed profile to compare with. */
  readonly difference_from_confirmed: readonly ProfileDifference[];
}

interface PreviewInput {
  readonly fs: ProjectFs;
  /** A repo-relative directory, `''` for the repository root. */
  readonly root: string;
  readonly edits: Readonly<Record<string, unknown>>;
}

/** A preview, with what the confirm call needs to write it. */
interface Prepared {
  readonly ok: true;
  readonly preview: ProfilePreview;
  readonly edits: ProfileEdits;
  readonly existing: Concept | undefined;
}

async function prepare(input: PreviewInput): Promise<Prepared | ProfileRefusal> {
  const checked = checkEdits(input.edits);
  if (!checked.ok) return checked;
  const { edits } = checked;
  // A file that is there and cannot be read as a concept is somebody's content: it is never written over.
  const read = await input.fs.readText(conceptPathIn(input.root));
  let existing: Concept | undefined;
  if (read.kind !== 'missing') {
    const parsed = read.kind === 'ok' ? parseConcept(read.text) : undefined;
    if (parsed === undefined || 'error' in parsed) return refuse('bad_request', 'existing_unreadable');
    existing = parsed;
  }
  const proposal = await proposeProfile({ fs: input.fs, root: input.root });
  const text = textOf(buildProfileConcept({ proposal, edits, existing }), existing);
  if (text === undefined) return refuse('bad_request', 'existing_unreadable');
  const confirmed = existing === undefined ? undefined : readConfirmed(existing.frontmatter);
  const preview: ProfilePreview = {
    ok: true,
    concept_text: text,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    proposal,
    difference_from_confirmed: confirmed?.ok === true ? profileDifference(confirmed.profile, proposal, edits) : [],
  };
  return { ok: true, preview, edits, existing };
}

/** The file's text, or undefined when the concept being replaced cannot be written back (an anchor it shares). */
function textOf(concept: ReturnType<typeof buildProfileConcept>, existing: Concept | undefined): string | undefined {
  try {
    return renderConcept(concept.frontmatter, concept.body, existing?.source);
  } catch {
    return undefined;
  }
}

/** What confirming `edits` would write now. Writes nothing. */
export async function previewConfirm(input: PreviewInput): Promise<ProfilePreview | ProfileRefusal> {
  const prepared = await prepare(input);
  return prepared.ok ? prepared.preview : prepared;
}

interface ConfirmInput extends PreviewInput {
  readonly writer: RepositoryWriter;
  readonly previewSha256: string | undefined;
  /** The id the person typed (`Q7.human_id = typed`). Never read from git configuration or the machine. */
  readonly humanId: string;
  readonly origin: ConfirmOrigin;
  readonly clock: Pick<Clock, 'now'>;
  readonly version: string;
}

/**
 * Writes the concept the person was shown as a preview. Only the CLI may call it, with the hash of a preview that the
 * files and the edits still give. Every check comes before any write.
 */
export async function confirmProfile(input: ConfirmInput): Promise<{ readonly ok: true; readonly path: string } | ProfileRefusal> {
  if (input.origin !== 'cli') return refuse('not_permitted', 'not_a_person');
  if (!input.previewSha256) return refuse('not_permitted', 'no_preview');
  const checked = checkEdits(input.edits);
  if (!checked.ok) return checked;
  if (!matches(input.humanId, HUMAN_ID)) return refuse('bad_request', 'invalid_human_id');
  const prepared = await prepare(input);
  if (!prepared.ok) return prepared;
  const { preview, edits, existing } = prepared;
  if (preview.sha256 !== input.previewSha256) return refuse('not_permitted', 'stale_preview');

  const concept = buildProfileConcept({
    proposal: preview.proposal,
    edits,
    existing,
    humanId: input.humanId,
    version: input.version,
    now: input.clock.now(),
  });
  const text = textOf(concept, existing);
  if (text === undefined) return refuse('bad_request', 'existing_unreadable');
  const file = conceptPathIn(input.root);
  const written = await input.writer.writeText(file, text);
  if (written !== 'written') return refuse('bad_request', `write_${written}`);
  return { ok: true, path: file };
}
