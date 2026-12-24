/**
 * The protected files (RULE-14, RULE-12; D-34, D-35, D-46; plan 05-29): rules, exceptions, lowered rules, checklists, the
 * environment profile and the shared folder are changed by a person, and an agent writes a draft. A file is protected by
 * where it is and by the type its front matter names, before and after, so that neither a move nor a change of the type
 * takes it out. No exception and no lowered rule opens this rule.
 *
 * Pure: the caller names the places, and says where a path lands.
 */
import path from 'node:path';

import { CONCEPT_TYPES } from './bundle/concepts.ts';
import { DRAFT_PROBLEMS, draftPathOf, readDraft, targetOfDraft } from './drafts.ts';
import type { FileChange, Finding } from './judge.ts';
import { parseConcept } from './okf/frontmatter.ts';
import { PROFILE_CONCEPT_TYPE } from './profile/concept.ts';

export const PROTECTED_RULE_ID = 'atlas/protected-files';

/** The folder below `okf/atlas/` that each type of rule file belongs in. */
const FOLDERS: ReadonlyMap<string, string> = new Map([
  [CONCEPT_TYPES.rule, 'rules'],
  [CONCEPT_TYPES.exception, 'exceptions'],
  [CONCEPT_TYPES.lowering, 'lowered'],
  [CONCEPT_TYPES.checklist, 'checklists'],
]);

/** The types of an OKF file that a person approves, wherever the file is. */
export const PROTECTED_TYPES: readonly string[] = [...FOLDERS.keys(), PROFILE_CONCEPT_TYPE];

const PROTECTED_FOLDERS: readonly string[] = [...FOLDERS.values()].map((folder) => `okf/atlas/${folder}`);
const DRAFTS = 'okf/atlas/drafts';

export interface ProtectedPlaces {
  /** Where the environment profile is, from the worktree root. */
  readonly profilePath: string;
  /** The folder of the shared rules: from the worktree root when it is inside, else absolute. */
  readonly sharedDir?: string;
}

/** A path with forward slashes and with `.` and `..` resolved. */
const plain = (file: string): string => path.posix.normalize(file.replaceAll('\\', '/')).replace(/\/+$/, '');
/** As paths are compared: a file system may not tell the cases of letters apart. */
const folded = (file: string): string => plain(file).toLowerCase();
const below = (file: string, folder: string): boolean => file === folder || file.startsWith(`${folder}/`);

const inShared = (file: string, { sharedDir }: ProtectedPlaces): boolean => sharedDir !== undefined && below(folded(file), folded(sharedDir));
const isProfile = (file: string, { profilePath }: ProtectedPlaces): boolean => folded(file) === folded(profilePath);
const inRuleFolder = (file: string): boolean => PROTECTED_FOLDERS.some((folder) => below(folded(file), folder));

/** Whether the file at `file` is protected by where it is, whatever it holds. */
export function isProtectedPath(file: string, places: ProtectedPlaces): boolean {
  return isProfile(file, places) || inRuleFolder(file) || inShared(file, places);
}

/** A path that can stand in a command. Any other one is not put into a command an agent is told to have a person run. */
export const PLAIN_PATH = /^[A-Za-z0-9._/-]+$/;

const SOURCE = 'a built-in rule of gsd-atlas';
const RULE: Finding['rule'] = {
  id: PROTECTED_RULE_ID,
  title: 'Only a person changes rules and the profile',
  source: SOURCE,
  status: 'stable',
  enforced_as: 'exact_fact',
  applies_to: ['node'],
  verified_by: 'gsd-atlas',
};
const FACTS: Finding['facts'] = [
  {
    statement:
      'Atlas takes rules, exceptions, lowered rules, checklists and the environment profile from a person. An agent proposes a change and does not make it.',
    citation: { source: SOURCE },
  },
];

const PROFILE_WAY = 'A person changes the environment profile. Say what should change and why, and ask them to run `gsd-atlas profile confirm`.';
const SHARED_WAY = "This file is in the folder of shared rules. A change to it belongs in the business's own repository, where a person makes it.";
const NO_DRAFT_WAY = 'A person changes this file. Say what should change and why, and ask them to make the change.';
const AUTHOR_PROBLEM =
  'A draft names the agent that wrote it: write `generated.by: agent:<name>` with the name of your host, for example `agent:claude-code` or `agent:codex`.';

/** What is said of a finding: the way, and the draft that would do it, where a draft can. */
interface Way {
  readonly text: string;
  readonly draft?: string;
}

const draftWay = (draft: string): Way => ({
  text: `A person changes this file. Write the change as a draft at \`${draft}\`, with \`status: draft\` and \`generated.by: agent:<name>\`, and ask a person to run \`gsd-atlas rules approve ${draft}\`.`,
  draft,
});

/** The way for a file protected by its place or, with `type`, by what it holds. */
function wayFor(file: string, places: ProtectedPlaces, type?: string): Way {
  if (isProfile(file, places) || type === PROFILE_CONCEPT_TYPE) return { text: PROFILE_WAY };
  const folder = type === undefined ? undefined : FOLDERS.get(type);
  const draft = draftPathOf(folder === undefined ? file : `okf/atlas/${folder}/${path.posix.basename(file)}`);
  // The name is the repository's or the agent's, and the command is one a person pastes into a shell.
  return draft === null || !PLAIN_PATH.test(draft) ? { text: NO_DRAFT_WAY } : draftWay(draft);
}

/** Why the draft at `file` is not one, or null when it is. */
function draftProblem(file: string, text: string): Way | null {
  const read = readDraft(file, text);
  if (read.ok) return null;
  const problem = read.problem === DRAFT_PROBLEMS.author ? AUTHOR_PROBLEM : read.problem;
  return { text: `A person approves a draft, so it has to be one. ${problem}`, ...(targetOfDraft(file) === null || !PLAIN_PATH.test(file) ? {} : { draft: file }) };
}

/**
 * The protected type a text names in its front matter, if it names one. Front matter too large to parse counts when the
 * name of such a type stands anywhere in it, so that no size takes a file out.
 */
export function protectedTypeIn(text: string | null): string | undefined {
  if (text === null) return undefined;
  const concept = parseConcept(text);
  if ('error' in concept) return PROTECTED_TYPES.find((type) => concept.source?.includes(type) === true);
  const type = concept.frontmatter['type'];
  return typeof type === 'string' && PROTECTED_TYPES.includes(type) ? type : undefined;
}

/** What the rule says of one change. `concerned`: it had something to decide; `file` and `way`: it is a finding. */
interface Decided {
  readonly concerned: boolean;
  readonly file?: string;
  readonly way?: Way;
}

function decide(change: FileChange, places: ProtectedPlaces): Decided {
  // A link and another case give one file two names; it is protected if either is.
  const given = plain(change.path);
  const landed = change.reaches === undefined ? given : plain(change.reaches);
  const names = [landed, given];
  const found = (file: string, way: Way): Decided => ({ concerned: true, file, way });

  const shared = names.find((file) => inShared(file, places));
  if (shared !== undefined) return found(shared, { text: SHARED_WAY });
  const guarded = names.find((file) => isProfile(file, places) || inRuleFolder(file));
  if (guarded !== undefined) return found(guarded, wayFor(guarded, places));
  const draft = names.find((file) => below(folded(file), DRAFTS));
  if (draft !== undefined) {
    // Deleting a draft takes a proposal back.
    const way = change.after === null ? null : draftProblem(draft, change.after);
    return way === null ? { concerned: true } : found(draft, way);
  }
  if (!names.some((file) => folded(file).endsWith('.md'))) return { concerned: false };
  const type = protectedTypeIn(change.before) ?? protectedTypeIn(change.after);
  return type === undefined ? { concerned: false } : found(landed, wayFor(landed, places, type));
}

/**
 * What the rule says about an agent's changes: one finding for each file it may not change. `concerned`: at least one
 * change was to a protected file or to a draft, so the rule was decided.
 */
export function protectedFindings(
  changes: readonly FileChange[],
  places: ProtectedPlaces,
): { readonly findings: readonly Finding[]; readonly concerned: boolean } {
  const findings = new Map<string, Finding>();
  let concerned = false;
  for (const change of changes) {
    if (change.before === change.after) continue;
    const decided = decide(change, places);
    concerned ||= decided.concerned;
    const { file, way } = decided;
    if (file === undefined || way === undefined) continue;
    findings.set(file, {
      rule: RULE,
      key: file,
      path: file,
      approved_way: { text: way.text },
      facts: FACTS,
      ...(way.draft === undefined ? {} : { draft: way.draft }),
    });
  }
  return { findings: [...findings.values()], concerned };
}
