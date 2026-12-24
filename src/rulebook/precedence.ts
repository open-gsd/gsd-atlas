/**
 * What a person's exceptions and lowered rules leave of the findings, with the stricter rule winning (RULE-07; D-15 to
 * D-20; ADR 32 decision 9, Proposed). One pure function, so that who may open what is decided in one place:
 *
 * - nothing a repository holds changes what a shared (business) rule blocks, and nothing shared opens a repository's rule;
 * - only an exception or lowering that a person's approval stands for counts, whatever the caller hands in;
 * - only a built-in rule can be lowered, and only by the repository.
 *
 * A comment in code is read by nothing here. The result does not depend on the order of what is given.
 */
import { createHash } from 'node:crypto';

import { covers, shownId, within } from './authored.ts';
import type { ActiveRule } from './authored.ts';
import { approvalOf } from './bundle/concepts.ts';
import type { ExceptionConcept, LoweringConcept } from './bundle/concepts.ts';
import { fill, WORDING } from './families/wording.ts';
import type { Finding } from './judge.ts';
import { foldKey } from './uses/key.ts';

export interface ActiveException {
  /** The concept's id. It is shown as `repo/<id>` or `shared/<id>`. */
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  readonly concept: ExceptionConcept;
}

export interface ActiveLowering {
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  readonly concept: LoweringConcept;
}

/** Everything the repository and the shared folder add to the built-in rules, in the versions in force. */
export interface RuleSet {
  readonly rules: readonly ActiveRule[];
  readonly exceptions: readonly ActiveException[];
  readonly lowerings: readonly ActiveLowering[];
  /** How many rule files of the repository could not be read. */
  readonly unreadable: number;
  readonly shared: 'none' | 'ready' | 'unreadable';
  /** The person's settings were ignored, so it is not known whether they name a shared folder. */
  readonly configIgnored?: boolean;
}

export const emptyRuleSet = (): RuleSet => ({ rules: [], exceptions: [], lowerings: [], unreadable: 0, shared: 'none' });

export interface Precedence {
  readonly breaks: readonly Finding[];
  readonly advice: readonly Finding[];
  /** What an exception let through: its rule, the key that was used and the exception. */
  readonly allowed: readonly { readonly rule: string; readonly key: string; readonly exception: string }[];
  /** Exceptions whose fact is no longer the recorded one. They hold until a person decides (D-17). */
  readonly review: readonly { readonly exception: string; readonly because: 'fact_changed' }[];
  /** Approved exceptions whose last day has passed. */
  readonly ended: readonly string[];
  /** Approved lowerings that name a rule that cannot be lowered. */
  readonly refused: readonly string[];
}

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const findingOrder = (a: Finding, b: Finding): number => order(a.path, b.path) || order(a.rule.id, b.rule.id) || order(a.key, b.key);

/**
 * What an exception records of the fact behind a finding, to see later that it changed. It takes the rule, the key and
 * what the facts state, and leaves out what differs without the fact differing: the version and address of the document
 * that was read, and the member through which a module's level was met.
 */
export function factHash({ rule, key, facts }: Finding): string {
  const through = fill(WORDING.comesFrom, { api: '', module: key });
  const stated = facts.map(({ statement, citation: { read_at_version: version } }) => {
    const unversioned = version === undefined ? statement : statement.replaceAll(`Node ${version}`, 'Node');
    const at = unversioned.indexOf(through);
    return at === -1 ? unversioned : `${key}${unversioned.slice(at + through.length)}`;
  });
  return createHash('sha256').update(JSON.stringify([rule.id, key, stated]), 'utf8').digest('hex');
}

const approved = (concept: ExceptionConcept | LoweringConcept): boolean => approvalOf(concept).state === 'approved';

/** A repository never opens a shared rule, and the shared folder's exceptions are not about a repository's own rules. */
const opens = (scope: 'repository' | 'shared', rule: string): boolean => !rule.startsWith(scope === 'repository' ? 'shared/' : 'repo/');

/** The module each finding's uses were all taken through, by `throughKey`. */
export type Through = ReadonlyMap<string, string>;

export const throughKey = (rule: string, key: string, path: string): string => `${rule}\n${key}\n${path}`;

/** An exception for a folder takes in a file only when both its names, as named and as it lands, are in the folder. */
const covering = ({ scope, concept }: ActiveException, { rule, key, path }: Finding, landed: string, through: Through): boolean =>
  concept.rule === rule.id &&
  opens(scope, rule.id) &&
  // A part that was taken through a module is a use of that module too, as it is for a ban.
  [key, through.get(throughKey(rule.id, key, path))].some((each) => each !== undefined && covers(concept.api, each)) &&
  (concept.in === null || (within(path, concept.in) && within(landed, concept.in)));

/**
 * `today` is a day as `YYYY-MM-DD` in UTC. Without it no exception with an end date holds. `lands` says where the path of
 * a finding lands, when that is another name. `through` names the module a finding's part was taken through.
 */
export function applyPrecedence(
  found: Pick<Precedence, 'breaks' | 'advice'>,
  set: RuleSet,
  today: string | undefined,
  lands: ReadonlyMap<string, string> = new Map(),
  through: Through = new Map(),
): Precedence {
  const standing = set.exceptions.filter((each) => approved(each.concept));
  const live = standing.filter(({ concept: { until } }) => until === null || (today !== undefined && today <= until));
  const ended = standing.filter(({ concept: { until } }) => until !== null && today !== undefined && today > until);

  const lowerings = set.lowerings.filter((each) => approved(each.concept));
  const builtin = ({ concept }: ActiveLowering): boolean => concept.rule.startsWith('atlas/');
  const lowered = new Set(lowerings.filter((each) => each.scope === 'repository' && builtin(each)).map((each) => each.concept.rule));

  const allowed = new Map<string, Precedence['allowed'][number]>();
  /** The exceptions whose recorded fact could be compared with a finding's, and those for which one is still the same. */
  const compared = new Set<string>();
  const same = new Set<string>();

  /** Whether an exception lets the finding through, noting which. */
  const excepted = (finding: Finding): boolean => {
    const by = live.filter((each) => covering(each, finding, lands.get(finding.path) ?? finding.path, through));
    for (const each of by) {
      const exception = shownId(each);
      allowed.set(`${finding.rule.id}\n${finding.key}\n${exception}`, { rule: finding.rule.id, key: finding.key, exception });
      const { api, fact_sha256: recorded } = each.concept;
      // A member's fact says nothing of the fact that was recorded for its module.
      if (recorded === null || foldKey(api) !== foldKey(finding.key)) continue;
      compared.add(exception);
      if (factHash(finding) === recorded) same.add(exception);
    }
    return by.length > 0;
  };

  const breaks: Finding[] = [];
  const advice = found.advice.filter((finding) => !excepted(finding));
  for (const finding of found.breaks) {
    if (excepted(finding)) continue;
    if (!lowered.has(finding.rule.id)) {
      breaks.push(finding);
      continue;
    }
    const { draft: _draft, ...advised } = finding;
    advice.push(advised);
  }

  return {
    breaks: breaks.sort(findingOrder),
    advice: advice.sort(findingOrder),
    allowed: [...allowed.values()].sort((a, b) => order(a.rule, b.rule) || order(a.key, b.key) || order(a.exception, b.exception)),
    review: [...compared]
      .filter((exception) => !same.has(exception))
      .sort(order)
      .map((exception) => ({ exception, because: 'fact_changed' as const })),
    ended: ended.map(shownId).sort(order),
    refused: lowerings.filter((each) => !builtin(each)).map(shownId).sort(order),
  };
}
