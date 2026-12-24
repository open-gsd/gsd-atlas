/**
 * Where a project's environment profile stands (PROF-05 and PROF-07; ADR 32 decision 6, Proposed). The concept in the
 * worktree counts while a person's confirmation of it stands. Otherwise the last committed one does, when it is
 * confirmed, until a person confirms the change (T-05-64). With neither, Atlas advises only. Nothing is written.
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ProjectFs } from '../../project-model/index.ts';
import { isCurrentHumanVerification, parseConcept } from '../okf/frontmatter.ts';
import { conceptPathIn, contentHash, PROFILE_CONCEPT_TYPE, profileOf, sourceValues, valuesOf } from './concept.ts';
import type { AtlasProfile, ProfileEdits, ProfileValueName } from './concept.ts';
import { proposeProfile } from './propose.ts';
import type { ProfileProposal } from './types.ts';

export type ProfileUnconfirmedReason = 'no_concept' | 'unreadable' | 'no_current_human_verification' | 'edited_after_confirmation';

export interface ProfileDifference {
  readonly field: ProfileValueName;
  readonly confirmed: string | readonly string[] | null;
  readonly proposed: string | readonly string[] | null;
}

/**
 * `status` and `advising_only` are what the Guide's verdicts carry; the rest says why. `profile` is the confirmed one,
 * which keeps applying while a change waits for a person. `pending`: the concept in the worktree is not confirmed, for
 * that reason, and `profile` is the committed one.
 */
export type ProfileReading =
  | {
      readonly status: 'unconfirmed';
      readonly advising_only: true;
      readonly reason: ProfileUnconfirmedReason;
      /** The committed profile could not be asked for, so one may be in force. No rule counts as decided. */
      readonly committed_unread?: true;
    }
  | { readonly status: 'confirmed'; readonly advising_only: false; readonly profile: AtlasProfile; readonly pending?: ProfileUnconfirmedReason }
  | {
      readonly status: 'changed';
      readonly advising_only: false;
      readonly reason: 'inputs_changed';
      readonly profile: AtlasProfile;
      readonly pending?: ProfileUnconfirmedReason;
      /** What confirming again would change, values a person edited included. Never empty. */
      readonly difference: readonly ProfileDifference[];
    };

const value = z.string().nullable();
const values = z.array(z.string()).nullable();

const PROFILE_SHAPE: z.ZodType<AtlasProfile> = z.looseObject({
  platforms: z.array(z.string()),
  'deployment-targets': z.looseObject({ node: value }),
  'node-line': value,
  'language-levels': z.looseObject({ typescript: z.looseObject({ declared: value, installed: value, target: value, lib: values }) }),
  'types-node': z.looseObject({ declared: value, installed: value }),
  'rule-packs': z.array(z.string()),
  evidence: z.array(
    z.looseObject({
      field: z.enum(['node_floor', 'node_line', 'typescript', 'types_node', 'ts_target', 'ts_lib', 'rule_packs']),
      file: z.string(),
      key: z.string(),
      raw: z.union([z.string(), z.array(z.string())]),
      'file-sha256': z.string(),
      chain: z.array(z.string()).optional(),
    }),
  ),
});

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

type Confirmed =
  | { readonly ok: true; readonly profile: AtlasProfile; readonly inputsSha256: string }
  | { readonly ok: false; readonly reason: ProfileUnconfirmedReason };

/** The profile a concept holds, if a person's confirmation of exactly this content still stands. */
export function readConfirmed(frontmatter: Readonly<Record<string, unknown>>): Confirmed {
  const no = (reason: ProfileUnconfirmedReason): Confirmed => ({ ok: false, reason });
  try {
    if (frontmatter['type'] !== PROFILE_CONCEPT_TYPE) return no('unreadable');
    if (!isCurrentHumanVerification(frontmatter)) return no('no_current_human_verification');
    const profile = frontmatter['x-atlas-profile'];
    const confirmation = recordOf(frontmatter['x-atlas-confirmation']);
    const inputsSha256 = confirmation['inputs-sha256'];
    if (
      frontmatter['status'] !== 'stable' ||
      typeof inputsSha256 !== 'string' ||
      confirmation['content-sha256'] !== contentHash(profile, inputsSha256)
    ) {
      return no('edited_after_confirmation');
    }
    const shaped = PROFILE_SHAPE.safeParse(profile);
    return shaped.success ? { ok: true, profile: shaped.data, inputsSha256 } : no('unreadable');
  } catch {
    // Aliases can make a structure that holds itself, which cannot be hashed.
    return no('unreadable');
  }
}

/** The fields in which confirming `proposal` with `edits` would differ from the `confirmed` profile. */
export function profileDifference(confirmed: AtlasProfile, proposal: ProfileProposal, edits: ProfileEdits = {}): readonly ProfileDifference[] {
  const before = valuesOf(confirmed);
  const after = valuesOf(profileOf(proposal, edits));
  return (Object.keys(after) as ProfileValueName[])
    .filter((field) => !isDeepStrictEqual(before[field], after[field]))
    .map((field) => ({ field, confirmed: before[field], proposed: after[field] }));
}

/**
 * Whether a value read from the files moved since the confirmation, to something other than what was confirmed (D-27).
 * A value a person edited differs from its source from the start, so it counts only once that source moves.
 */
function movedFromConfirmed(confirmed: AtlasProfile, proposal: ProfileProposal): boolean {
  const held = valuesOf(confirmed);
  const then = sourceValues(confirmed.evidence);
  const now = sourceValues(profileOf(proposal, {}).evidence);
  return (Object.keys(now) as (keyof typeof now)[]).some(
    (name) => !isDeepStrictEqual(then[name], now[name]) && !isDeepStrictEqual(held[name], now[name]),
  );
}

const unconfirmed = (reason: ProfileUnconfirmedReason): ProfileReading => ({ status: 'unconfirmed', advising_only: true, reason });

/** The profile the text of a concept holds. */
function confirmedIn(text: string): Confirmed {
  const concept = parseConcept(text);
  return 'error' in concept ? { ok: false, reason: 'unreadable' } : readConfirmed(concept.frontmatter);
}

async function inWorktree(fs: ProjectFs, root: string): Promise<Confirmed> {
  try {
    const read = await fs.readText(conceptPathIn(root));
    if (read.kind === 'ok') return confirmedIn(read.text);
    return { ok: false, reason: read.kind === 'missing' ? 'no_concept' : 'unreadable' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

interface ProfileSource {
  readonly fs: ProjectFs;
  readonly root: string;
  /**
   * The text of the concept at `root` in the last commit, or in the commit a check compares with. Null: that commit
   * holds none. Absent: there is no committed version. It is asked only when the worktree's concept is not confirmed.
   */
  readonly committed?: () => Promise<string | null>;
}

type Unconfirmed = Extract<Confirmed, { readonly ok: false }>;

/** The committed profile, if it is confirmed. `unread`: it could not be asked for, which is not the same as none. */
async function inCommit({ committed }: ProfileSource): Promise<Exclude<Confirmed, Unconfirmed> | 'unread' | undefined> {
  try {
    const text = await committed?.();
    if (text === undefined || text === null) return undefined;
    const found = confirmedIn(text);
    return found.ok ? found : undefined;
  } catch {
    return 'unread';
  }
}

export async function readProfileStatus(deps: ProfileSource): Promise<ProfileReading> {
  const current = await inWorktree(deps.fs, deps.root);
  const confirmed = current.ok ? current : await inCommit(deps);
  // Only a worktree concept that is not confirmed leaves nothing, and its reason is the one to give.
  if (confirmed === undefined) return unconfirmed((current as Unconfirmed).reason);
  if (confirmed === 'unread') return { status: 'unconfirmed', advising_only: true, reason: (current as Unconfirmed).reason, committed_unread: true };
  const pending = current.ok ? {} : { pending: current.reason };
  const { profile } = confirmed;
  // A project file that can not be read or compared ends nothing: the confirmed profile stays in force.
  const proposal = await proposeProfile({ fs: deps.fs, root: deps.root }).catch(() => undefined);
  if (proposal === undefined) return { status: 'confirmed', advising_only: false, profile, ...pending };
  // Equal inputs mean that nothing moved. Unequal ones may still give the same values: an edit elsewhere in a file.
  if (proposal.inputs_sha256 === confirmed.inputsSha256 || !movedFromConfirmed(profile, proposal)) {
    return { status: 'confirmed', advising_only: false, profile, ...pending };
  }
  return { status: 'changed', advising_only: false, reason: 'inputs_changed', profile, ...pending, difference: profileDifference(profile, proposal) };
}
