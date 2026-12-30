/**
 * The OKF concept a confirmed profile is (PROF-04; ADR 32 decision 6 and ADR 23, both Proposed). Every key Atlas owns
 * under `x-atlas-*` is built here, and nothing here reads or writes a file.
 */
import { createHash } from 'node:crypto';
import { floorOf, lineOf } from './propose.ts';
import type { Evidence, ProfileFieldName, ProfileProposal } from './types.ts';

/**
 * Where the concept is saved: `Q7.path`, the Open GSD team's ruling on research Open Question 7 (plan 04-19 Task 1,
 * D-02).
 */
export const PROFILE_CONCEPT_PATH = 'okf/atlas/environment-profile.md';

/** The concept's `type`: `Q7.type`, the same ruling (plan 04-19 Task 1, D-02). */
export const PROFILE_CONCEPT_TYPE = 'Environment Profile';

/** The concept's path for the project in `root`, a repo-relative directory (`''` for the repository root). */
export function conceptPathIn(root: string): string {
  const dir = root === '.' ? '' : root.replace(/^\/+|\/+$/g, '');
  return dir === '' ? PROFILE_CONCEPT_PATH : `${dir}/${PROFILE_CONCEPT_PATH}`;
}

/** What a person may change when confirming; everything else is as the project's files say. */
export interface ProfileEdits {
  readonly node_floor?: string;
  readonly ts_target?: string;
  readonly ts_lib?: readonly string[];
  readonly rule_packs?: readonly string[];
}

/** A value of the profile that can differ: each field, and the two declared ranges, which no person can set. */
export type ProfileValueName = ProfileFieldName | 'typescript_declared' | 'types_node_declared';

type ProfileValue = string | readonly string[] | null;

/** One input, as read, with the field it gave. */
export interface ConceptEvidence {
  readonly field: ProfileFieldName;
  readonly file: string;
  readonly key: string;
  readonly raw: string | readonly string[];
  readonly 'file-sha256': string;
  readonly chain?: readonly string[];
}

/** `x-atlas-profile`. Null is a value no source gave. */
export interface AtlasProfile {
  readonly platforms: readonly string[];
  readonly 'deployment-targets': { readonly node: string | null };
  readonly 'node-line': string | null;
  readonly 'language-levels': {
    readonly typescript: {
      readonly declared: string | null;
      readonly installed: string | null;
      readonly target: string | null;
      readonly lib: readonly string[] | null;
    };
  };
  readonly 'types-node': { readonly declared: string | null; readonly installed: string | null };
  readonly 'rule-packs': readonly string[];
  readonly evidence: readonly ConceptEvidence[];
}

const BODY = '\nThis is the environment profile for this repository. A person confirmed it. Atlas only recommends until a person confirms this concept.\n';

const single = (value: string | readonly string[] | null): string | null => (typeof value === 'string' ? value : null);
const list = (value: string | readonly string[] | null): readonly string[] | null => (value === null || typeof value === 'string' ? null : value);

/** The range `package.json` declares. Installed evidence has the key `version`, so it never matches. */
function declared(evidence: readonly Pick<Evidence, 'key' | 'raw'>[], name: string): string | null {
  const found = evidence.find((item) => item.key.endsWith(`.${name}`));
  return found === undefined ? null : single(found.raw);
}

/** `x-atlas-profile` as confirming `proposal` with `edits` writes it. */
export function profileOf(proposal: ProfileProposal, edits: ProfileEdits): AtlasProfile {
  const { fields } = proposal;
  return {
    platforms: [proposal.platform],
    'deployment-targets': { node: edits.node_floor ?? single(fields.node_floor.value) },
    'node-line': single(fields.node_line.value),
    'language-levels': {
      typescript: {
        declared: declared(fields.typescript.evidence, 'typescript'),
        installed: single(fields.typescript.value),
        target: edits.ts_target ?? single(fields.ts_target.value),
        lib: edits.ts_lib ?? list(fields.ts_lib.value),
      },
    },
    'types-node': { declared: declared(fields.types_node.evidence, '@types/node'), installed: single(fields.types_node.value) },
    'rule-packs': edits.rule_packs ?? list(fields.rule_packs.value) ?? [],
    evidence: Object.entries(fields).flatMap(([field, { evidence }]) =>
      evidence.map((item) => ({
        field: field as ProfileFieldName,
        file: item.file,
        key: item.key,
        raw: item.raw,
        'file-sha256': item.fileSha256,
        ...(item.chain === undefined ? {} : { chain: item.chain }),
      })),
    ),
  };
}

/** Each value of the profile as the concept holds it. */
export function valuesOf(profile: AtlasProfile): Readonly<Record<ProfileValueName, ProfileValue>> {
  const { typescript } = profile['language-levels'];
  return {
    node_floor: profile['deployment-targets'].node,
    node_line: profile['node-line'],
    typescript: typescript.installed,
    types_node: profile['types-node'].installed,
    ts_target: typescript.target,
    ts_lib: typescript.lib,
    rule_packs: profile['rule-packs'],
    typescript_declared: typescript.declared,
    types_node_declared: profile['types-node'].declared,
  };
}

/**
 * The values that `evidence` stands for, whatever a person then confirmed. Rule packs have no source. A value with no
 * evidence, or with evidence that gives none, is null.
 */
export function sourceValues(evidence: readonly ConceptEvidence[]): Readonly<Record<Exclude<ProfileValueName, 'rule_packs'>, ProfileValue>> {
  const of = (field: ProfileFieldName): readonly ConceptEvidence[] => evidence.filter((item) => item.field === field);
  const read = (field: ProfileFieldName): ProfileValue => of(field)[0]?.raw ?? null;
  // Installed evidence has the key `version`; the declared range beside it is not the value.
  const installed = (field: ProfileFieldName): string | null => single(of(field).find((item) => item.key === 'version')?.raw ?? null);
  const range = single(read('node_floor'));
  const nvmrc = single(read('node_line'));
  return {
    node_floor: range === null ? null : (floorOf(range) ?? null),
    node_line: nvmrc === null ? null : (lineOf(nvmrc) ?? null),
    typescript: installed('typescript'),
    types_node: installed('types_node'),
    ts_target: single(read('ts_target')),
    ts_lib: list(read('ts_lib')),
    typescript_declared: declared(of('typescript'), 'typescript'),
    types_node_declared: declared(of('types_node'), '@types/node'),
  };
}

/** JSON with every object's keys sorted, so that layout and key order in the file do not count. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
}

/**
 * The hash recorded at confirmation, over the profile and the inputs hash. It shows a hand edit; it is not a
 * signature, and whoever can write the file can compute it. The pull request's review is what stands behind it.
 */
export function contentHash(profile: unknown, inputsSha256: unknown): string {
  return createHash('sha256').update(canonical([profile, inputsSha256]), 'utf8').digest('hex');
}

/** Who confirmed, with which Atlas and when. A preview has none of them. */
type Signature =
  | { readonly humanId: string; readonly version: string; readonly now: number }
  | { readonly humanId?: undefined; readonly version?: undefined; readonly now?: undefined };

/** The concept that is being replaced. */
interface Existing {
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;
}

/** The verifications already there, as history: a new `generated.at` makes each of them no longer current. */
function history(verified: unknown): readonly unknown[] {
  if (Array.isArray(verified)) return verified;
  return verified === undefined || verified === null ? [] : [verified];
}

/**
 * The frontmatter and body of the concept that confirming `proposal` with `edits` writes. Over an `existing` concept,
 * only `type`, `title`, `status`, `generated`, `verified` (appended to) and the two `x-atlas-*` keys are replaced;
 * every other key and the body are kept.
 */
export function buildProfileConcept(
  input: { readonly proposal: ProfileProposal; readonly edits: ProfileEdits; readonly existing?: Existing | undefined } & Signature,
): { readonly frontmatter: Record<string, unknown>; readonly body: string } {
  const profile = profileOf(input.proposal, input.edits);
  const inputs = input.proposal.inputs_sha256;
  const at = input.now === undefined ? undefined : new Date(input.now).toISOString();
  const { generated, ...kept } = input.existing?.frontmatter ?? {};
  const earlier = history(kept['verified']);
  const frontmatter: Record<string, unknown> = {
    ...kept,
    type: PROFILE_CONCEPT_TYPE,
    title: 'Environment profile',
    status: 'stable',
    ...(at === undefined
      ? {}
      : { generated: { by: `gsd-atlas/${input.version ?? ''}`, at }, verified: [...earlier, { by: `human:${input.humanId ?? ''}`, at }] }),
    'x-atlas-profile': profile,
    'x-atlas-confirmation': { 'inputs-sha256': inputs, 'content-sha256': contentHash(profile, inputs) },
  };
  return { frontmatter, body: input.existing?.body ?? BODY };
}
