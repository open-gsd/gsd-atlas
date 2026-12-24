/**
 * The approvals a diff of rule files needs (RULE-14, RULE-11; D-13, D-26; plan 05-33). The edit hook keeps an agent's
 * hand off these files in a session, and a change of a branch can bring anything, so the texts before and after are
 * compared: what a rule, exception, lowering, checklist or the profile says can change only with an approval given for
 * it, and an approved rule, checklist or profile does not just disappear. Every approval the change gives, lacks or takes
 * away is noted for the reviewer. An approval holds the id that was typed; nothing here can tell who typed it (D-26).
 *
 * Which file is which is what the loader of a bundle says, so a file that no longer counts as a rule is a rule taken away.
 * Pure: it reads the texts it is given.
 */
import { approvalOf, conceptHash } from './bundle/concepts.ts';
import type { ConceptBase } from './bundle/concepts.ts';
import { loadBundle } from './bundle/load.ts';
import type { Bundle, LoadedFrom } from './bundle/load.ts';
import { BUNDLE_MAX_LEVELS, createTextsReader } from './bundle/reader.ts';
import type { FileChange, Finding, RuleId } from './judge.ts';
import { isCurrentHumanVerification, parseConcept } from './okf/frontmatter.ts';
import { PROFILE_CONCEPT_PATH } from './profile/concept.ts';
import { readConfirmed } from './profile/status.ts';
import { PROTECTED_TYPES } from './protected.ts';

export const APPROVAL_RULE_ID: RuleId = 'atlas/unreviewed-approval';

/** One OKF file before and after. A file that did not change is given too: it says which rule a name belonged to. */
export interface ApprovalChange extends Pick<FileChange, 'path' | 'before' | 'after'> {
  /** Why the caller could not read a side. The file is then named and never taken for removed. */
  readonly unread?: string;
}

/** One approval the change gives, lacks or takes away. The host's note has the same shape. */
export interface ApprovalNote {
  readonly kind: 'rule' | 'checklist' | 'profile' | 'exception' | 'lowering';
  readonly path: string;
  /** The id that was typed for a new or renewed approval, as the file records it. */
  readonly by: string | null;
  readonly state: 'new' | 'renewed' | 'missing' | 'outdated' | 'removed';
}

export interface ApprovalFindings {
  readonly breaks: readonly Finding[];
  readonly notes: readonly ApprovalNote[];
  /** At least one changed file is one this rule looks at, so the rule was decided. */
  readonly concerned: boolean;
}

const SOURCE = 'a built-in rule of gsd-atlas';
const RULE: Finding['rule'] = {
  id: APPROVAL_RULE_ID,
  title: "A changed rule or profile needs a person's approval",
  source: SOURCE,
  status: 'stable',
  enforced_as: 'exact_fact',
  applies_to: ['node'],
  verified_by: 'gsd-atlas',
};
const WHY =
  'A change of a rule, exception, lowered rule, checklist or the environment profile carries the approval of it. Atlas records the id that was typed and does not prove who typed it, so the reviewer of the change checks that.';

const SAID = {
  missing: 'This change holds no approval by a person of what the file says.',
  outdated: 'The approval in this file is not one of what the file says after this change.',
  removedRule: 'This change takes an approved rule or checklist away.',
  removedProfile: 'This change removes a confirmed environment profile.',
} as const;

const APPROVE_PROFILE = 'Ask a person to run `gsd-atlas profile confirm` and to include what it writes in this change.';
const RESTORE_PROFILE = 'Restore the file. Where the profile should change, ask a person to run `gsd-atlas profile confirm`.';
const RETIRE =
  'Restore the file. To retire it, a person first sets `status: deprecated`, or `superseded_by`, with their approval in a change of its own. A later change removes it.';
const BY_HAND = 'Restore the approved version, or ask a person to add their own entry to `verified`, with the current time, and to remove `x-atlas-approval`.';
const REPAIR = 'Correct the file so that it reads, or restore it.';

/** A path that can stand in a command. Any other one is not put into a text an agent reads. */
const PLAIN_PATH = /^[A-Za-z0-9._/-]+$/;
const approveWay = (path: string): string =>
  `Ask a person to run \`gsd-atlas rules approve${PLAIN_PATH.test(path) ? ` ${path}` : ''}\` and to include what it writes in this change. Where it says that nothing is pending, they add their own entry to \`verified\`, with the current time.`;

/** What a file says is shown on one line, and not at any length. */
const oneLine = (value: string): string => value.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').slice(0, 80);

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const DRAFTS = /^okf\/atlas\/drafts\//i;
const RULE_FOLDERS = /^okf\/atlas\/(?:rules|exceptions|lowered|checklists)\//i;

/** Whether a text names a type that a person approves. */
function typed(text: string | null): boolean {
  const concept = text === null ? undefined : parseConcept(text);
  if (concept === undefined || 'error' in concept) return false;
  const type = concept.frontmatter['type'];
  return typeof type === 'string' && PROTECTED_TYPES.includes(type);
}

/** A person's verification: the id that was typed and when. */
interface Verification {
  readonly by: string;
  readonly at: number;
}

function verificationsOf(frontmatter: Readonly<Record<string, unknown>>): readonly Verification[] {
  const verified = frontmatter['verified'];
  return (Array.isArray(verified) ? verified : [verified]).flatMap((entry: unknown) => {
    const { by, at } = (entry ?? {}) as { readonly by?: unknown; readonly at?: unknown };
    const time = typeof at === 'string' ? Date.parse(at) : Number.NaN;
    return typeof by === 'string' && /^human:./.test(by) && !Number.isNaN(time) ? [{ by, at: time }] : [];
  });
}

/** One side of a file, as far as its approval goes. */
interface Version {
  /** What is compared: everything but verifications and Atlas's own lifecycle and approval keys. */
  readonly hash: string;
  readonly verifications: readonly Verification[];
  readonly generatedAt: number;
  /** A person's approval stands for this content, whatever the status is. */
  readonly signed: boolean;
  /** Without an approval this is a break even where there was none before. */
  readonly needsApproval: boolean;
}

function generatedAt(frontmatter: Readonly<Record<string, unknown>>): number {
  const at = (frontmatter['generated'] as { readonly at?: unknown } | null | undefined)?.at;
  return typeof at === 'string' ? Date.parse(at) : Number.NaN;
}

function versionOf(concept: Pick<ConceptBase, 'frontmatter' | 'body' | 'status'>): Version {
  const { frontmatter, body, status } = concept;
  return {
    hash: conceptHash(frontmatter, body),
    verifications: verificationsOf(frontmatter),
    generatedAt: generatedAt(frontmatter),
    signed: approvalOf(concept).state !== 'outdated' && isCurrentHumanVerification(frontmatter),
    // A draft and a deprecated concept enforce nothing.
    needsApproval: status === 'stable',
  };
}

/** The profile is signed when it reads as confirmed. A text that is no concept is a version nobody approved. */
function profileVersion(text: string): Version {
  const concept = parseConcept(text);
  const unsigned: Version = { hash: `text ${text}`, verifications: [], generatedAt: Number.NaN, signed: false, needsApproval: true };
  if ('error' in concept) return unsigned;
  const { frontmatter, body } = concept;
  try {
    return {
      hash: conceptHash(frontmatter, body),
      verifications: verificationsOf(frontmatter),
      generatedAt: generatedAt(frontmatter),
      signed: readConfirmed(frontmatter).ok,
      needsApproval: true,
    };
  } catch {
    // Aliases can make a structure that holds itself, which cannot be hashed.
    return unsigned;
  }
}

type Compared =
  | { readonly breaks: false; readonly state: 'new' | 'renewed' | 'missing'; readonly by: string | null }
  | { readonly breaks: true; readonly state: 'missing' | 'outdated'; readonly by: null };

const latestOf = (all: readonly Verification[]): Verification | undefined => [...all].sort((a, b) => b.at - a.at || order(a.by, b.by))[0];

/** What the change from `before` to `after` does to the approval. Null: nothing that anyone has to hear of. */
function compare(before: Version | undefined, after: Version): Compared | null {
  const earlier = before?.verifications ?? [];
  const held = new Set(earlier.map(({ by, at }) => `${String(at)} ${by}`));
  const added = after.verifications.filter(({ by, at }) => !held.has(`${String(at)} ${by}`));
  // A verification of this content: given after its date, and after every earlier one, whatever date the file claims.
  const last = latestOf(earlier)?.at ?? -Infinity;
  const fresh = latestOf(added.filter(({ at }) => at >= after.generatedAt && at > last));
  const given = (by: Verification): Compared => ({ state: before?.signed === true ? 'renewed' : 'new', by: oneLine(by.by), breaks: false });
  if (after.signed && fresh !== undefined) return given(fresh);
  if (before !== undefined && before.hash === after.hash && before.signed === after.signed) {
    const also = latestOf(added);
    return after.signed && also !== undefined ? given(also) : null;
  }
  if (before?.signed !== true && !after.needsApproval) return { breaks: false, state: 'missing', by: null };
  return { breaks: true, state: after.verifications.length > 0 ? 'outdated' : 'missing', by: null };
}

type Kind = Exclude<ApprovalNote['kind'], 'profile'>;

interface Placed {
  readonly kind: Kind;
  readonly concept: ConceptBase & LoadedFrom;
}

/** Every rule, exception, lowering and checklist of a side, by the kind and id that the host knows it under. */
function conceptsOf(bundle: Bundle): ReadonlyMap<string, Placed> {
  const lists = [
    ['rule', bundle.rules],
    ['exception', bundle.exceptions],
    ['lowering', bundle.lowerings],
    ['checklist', bundle.checklists],
  ] as const;
  return new Map(lists.flatMap(([kind, list]) => list.map((concept) => [`${kind} ${concept.id}`, { kind, concept }] as const)));
}

const bundleOf = (texts: ReadonlyMap<string, string>): Promise<Bundle> =>
  loadBundle({ reader: createTextsReader(texts), adapter: 'repository', root: 'okf' });

/** Whether a removal of this version is one a person has to have approved before: it was approved, and is not retired. */
function heldInPlace(concept: ConceptBase): boolean {
  const version = versionOf(concept);
  const deprecated = concept.status === 'deprecated';
  const replaced = concept.frontmatter['superseded_by'];
  const retired = version.signed && (deprecated || (typeof replaced === 'string' ? replaced.trim() !== '' : Array.isArray(replaced) && replaced.length > 0));
  const approved = approvalOf(concept).state === 'approved' || (deprecated && version.verifications.length > 0);
  return approved && !retired;
}

/** The pairs of concepts that are one on both sides: by name, and then by content where a file was only renamed. */
function paired(before: ReadonlyMap<string, Placed>, after: ReadonlyMap<string, Placed>): readonly (readonly [Placed | undefined, Placed | undefined])[] {
  const pairs: (readonly [Placed | undefined, Placed | undefined])[] = [];
  const names = [...new Set([...before.keys(), ...after.keys()])].sort(order);
  const added = names.filter((name) => !before.has(name));
  const taken = new Set<string>();
  for (const name of names) {
    const old = before.get(name);
    if (old === undefined) continue;
    let next = after.get(name);
    if (next === undefined) {
      const hash = conceptHash(old.concept.frontmatter, old.concept.body);
      const same = added.filter((each) => {
        const found = after.get(each) as Placed;
        return !taken.has(each) && found.kind === old.kind && conceptHash(found.concept.frontmatter, found.concept.body) === hash;
      });
      const moved = same.find((each) => after.get(each)?.concept.text === old.concept.text) ?? same[0];
      if (moved !== undefined) {
        taken.add(moved);
        next = after.get(moved);
      }
    }
    pairs.push([old, next]);
  }
  for (const name of added) if (!taken.has(name)) pairs.push([undefined, after.get(name)]);
  return pairs;
}

export async function approvalFindings(changes: readonly ApprovalChange[]): Promise<ApprovalFindings> {
  const breaks = new Map<string, Finding>();
  const notes: ApprovalNote[] = [];
  let concerned = false;

  /** One finding for each file: the first one said of it stays. */
  const broken = (path: string, said: string, way: string): void => {
    if (breaks.has(path)) return;
    breaks.set(path, {
      rule: RULE,
      key: path,
      path,
      approved_way: { text: way },
      facts: [said, WHY].map((statement) => ({ statement, citation: { source: SOURCE } })),
    });
  };
  const unreadable = (path: string, problem: string): void => {
    concerned = true;
    broken(path, `This file can not be read: ${oneLine(problem)}.`, REPAIR);
  };

  const before = new Map<string, string>();
  const after = new Map<string, string>();
  const changed = new Map<string, ApprovalChange>();
  for (const change of changes) {
    const { path, unread } = change;
    if (unread !== undefined) {
      if (!DRAFTS.test(path) && (path === PROFILE_CONCEPT_PATH || RULE_FOLDERS.test(path) || typed(change.before))) unreadable(path, unread);
      continue;
    }
    if (change.before !== change.after) changed.set(path, change);
    // A file deeper than the levels of a bundle is not read, so it is not there.
    if (path.split('/').length - 1 > BUNDLE_MAX_LEVELS) continue;
    if (change.before !== null) before.set(path, change.before);
    if (change.after !== null) after.set(path, change.after);
  }

  const [old, next] = await Promise.all([bundleOf(before), bundleOf(after)]);

  // First, so that what is said of a file that no longer reads is why.
  for (const { path, problem, field } of next.unreadable) {
    const change = changed.get(path);
    if (change === undefined || path === PROFILE_CONCEPT_PATH || DRAFTS.test(path)) continue;
    if (RULE_FOLDERS.test(path) || typed(change.after)) unreadable(path, field === undefined ? problem : `${problem} (${field})`);
  }

  for (const [was, is] of paired(conceptsOf(old), conceptsOf(next))) {
    if (was !== undefined && is !== undefined && was.concept.path === is.concept.path && was.concept.text === is.concept.text) continue;
    concerned = true;
    if (is === undefined) {
      const { kind, concept } = was as Placed;
      notes.push({ kind, path: concept.path, by: null, state: 'removed' });
      // Without an exception or a lowered rule the repository is only stricter.
      if ((kind === 'rule' || kind === 'checklist') && heldInPlace(concept)) broken(concept.path, SAID.removedRule, RETIRE);
      continue;
    }
    const found = compare(was === undefined ? undefined : versionOf(was.concept), versionOf(is.concept));
    if (found === null) continue;
    const { path } = is.concept;
    notes.push({ kind: is.kind, path, by: found.by, state: found.state });
    if (found.breaks) broken(path, SAID[found.state], is.concept.status === 'stable' ? approveWay(path) : BY_HAND);
  }

  const profile = changed.get(PROFILE_CONCEPT_PATH);
  if (profile !== undefined) {
    concerned = true;
    const path = PROFILE_CONCEPT_PATH;
    const was = profile.before === null ? undefined : profileVersion(profile.before);
    if (profile.after === null) {
      notes.push({ kind: 'profile', path, by: null, state: 'removed' });
      if (was?.signed === true) broken(path, SAID.removedProfile, RESTORE_PROFILE);
    } else {
      const found = compare(was, profileVersion(profile.after));
      if (found !== null) {
        notes.push({ kind: 'profile', path, by: found.by, state: found.state });
        if (found.breaks) broken(path, SAID[found.state], APPROVE_PROFILE);
      }
    }
  }

  return {
    breaks: [...breaks.values()].sort((a, b) => order(a.path, b.path)),
    notes: notes.sort((a, b) => order(a.path, b.path) || order(a.kind, b.kind)),
    concerned,
  };
}
