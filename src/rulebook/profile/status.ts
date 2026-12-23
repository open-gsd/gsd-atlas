/**
 * Where a project's environment profile stands, read from the committed concept (PROF-05; ADR 32 decision 6,
 * Proposed). Until a person has confirmed it, Atlas advises only.
 */
import type { ProjectFs } from '../../project-model/index.ts';
import { parseConcept } from '../okf/frontmatter.ts';
import { conceptPathIn } from './concept.ts';
import type { AtlasProfile } from './concept.ts';

export type ProfileUnconfirmedReason = 'no_concept' | 'unreadable';

/** `status` and `advising_only` are what the Guide's verdicts carry; the rest says why. */
export type ProfileReading =
  | { readonly status: 'unconfirmed'; readonly advising_only: true; readonly reason: ProfileUnconfirmedReason }
  | { readonly status: 'confirmed'; readonly advising_only: false; readonly profile: AtlasProfile };

const unconfirmed = (reason: ProfileUnconfirmedReason): ProfileReading => ({ status: 'unconfirmed', advising_only: true, reason });

export async function readProfileStatus(deps: { readonly fs: ProjectFs; readonly root: string }): Promise<ProfileReading> {
  const read = await deps.fs.readText(conceptPathIn(deps.root));
  if (read.kind === 'missing') return unconfirmed('no_concept');
  if (read.kind !== 'ok') return unconfirmed('unreadable');
  const concept = parseConcept(read.text);
  if ('error' in concept) return unconfirmed('unreadable');
  return { status: 'confirmed', advising_only: false, profile: concept.frontmatter['x-atlas-profile'] as AtlasProfile };
}
