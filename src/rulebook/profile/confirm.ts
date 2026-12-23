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
import { renderConcept } from '../okf/frontmatter.ts';
import { buildProfileConcept, conceptPathIn } from './concept.ts';
import type { ProfileEdits } from './concept.ts';
import { proposeProfile } from './propose.ts';
import type { ProfileProposal } from './types.ts';

export type ConfirmOrigin = 'cli' | 'mcp' | 'hook';

export interface RepositoryWriter {
  /** `refused` for a path that is not inside the repository. The file is replaced whole or left as it was. */
  writeText(relPath: string, text: string): Promise<'written' | 'refused' | 'failed'>;
}

/**
 * A writer confined to `repoDir`: a temporary file in the target's directory, flushed, then renamed over the target.
 * Every directory on the way is resolved before anything is made or written in it, so a link that leads out of the
 * repository is refused. A directory swapped for a link during the write is a race this narrows and cannot close.
 */
export function createRepositoryWriter(repoDir: string): RepositoryWriter {
  return {
    async writeText(relPath, text) {
      const segments = relPath.split('/');
      const name = segments.pop() ?? '';
      if (path.isAbsolute(relPath) || [...segments, name].some((s) => s === '' || s === '.' || s === '..')) return 'refused';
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

export type ProfileRefusalReason = 'write_refused' | 'write_failed';

export interface ProfileRefusal {
  readonly ok: false;
  readonly code: 'not_permitted' | 'bad_request';
  /** A fixed code. Never repository text. */
  readonly reason: ProfileRefusalReason;
}

export interface ProfilePreview {
  readonly ok: true;
  /** The concept as it will be written, without who confirmed it and when. */
  readonly concept_text: string;
  /** sha256 of `concept_text`, which holds the inputs hash: what the confirm call has to repeat. */
  readonly sha256: string;
  readonly proposal: ProfileProposal;
  readonly difference_from_confirmed: readonly never[];
}

interface PreviewInput {
  readonly fs: ProjectFs;
  /** A repo-relative directory, `''` for the repository root. */
  readonly root: string;
  readonly edits: Readonly<Record<string, unknown>>;
}

/** What confirming `edits` would write now. Writes nothing. */
export async function previewConfirm(input: PreviewInput): Promise<ProfilePreview | ProfileRefusal> {
  const proposal = await proposeProfile({ fs: input.fs, root: input.root });
  const concept = buildProfileConcept({ proposal, edits: input.edits as ProfileEdits });
  const text = renderConcept(concept.frontmatter, concept.body);
  return { ok: true, concept_text: text, sha256: createHash('sha256').update(text, 'utf8').digest('hex'), proposal, difference_from_confirmed: [] };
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

/** Writes the concept the person was shown as a preview. */
export async function confirmProfile(input: ConfirmInput): Promise<{ readonly ok: true; readonly path: string } | ProfileRefusal> {
  const proposal = await proposeProfile({ fs: input.fs, root: input.root });
  const concept = buildProfileConcept({
    proposal,
    edits: input.edits as ProfileEdits,
    humanId: input.humanId,
    version: input.version,
    now: input.clock.now(),
  });
  const file = conceptPathIn(input.root);
  const written = await input.writer.writeText(file, renderConcept(concept.frontmatter, concept.body));
  if (written !== 'written') return { ok: false, code: 'bad_request', reason: `write_${written}` };
  return { ok: true, path: file };
}
