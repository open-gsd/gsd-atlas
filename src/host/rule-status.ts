/**
 * One summary of a repository's rules, facts and failures (RULE-15 and RULE-16; D-17), for `status` and for the session
 * context, so that both say what the edit hook goes by. It reads the rule sets and the catalog: it writes neither and
 * starts no download.
 */
import fs from 'node:fs';
import path from 'node:path';

import { openCatalog } from '../fact-store/index.ts';
import { cleanField } from '../query/index.ts';
import type { RuleSourceFailure, RuleStatus } from '../query/index.ts';
import { PROJECT_PLATFORM, allHeld, applicableRules, approvalOf, builtinFamilies } from '../rulebook/index.ts';
import type { ProfileReading, RuleSet } from '../rulebook/index.ts';
import { factsRange } from './facts.ts';
import type { FactsKeeper } from './facts.ts';
import type { Resolved } from './route.ts';
import { factsFrom } from './rulebook.ts';
import type { RuleSets } from './rules.ts';

export interface RuleStatusDeps {
  readonly sets: Pick<RuleSets, 'read' | 'catalogFile' | 'sharedDir'>;
  readonly facts: Pick<FactsKeeper, 'state' | 'lastReport'>;
  /** The profile as the caller read it. Undefined: it can not be read. */
  readonly reading: ProfileReading | undefined;
}

/** The rules that can block and those that only advise, the built-in ones included. */
function counts(set: RuleSet): Pick<RuleStatus, 'enforced' | 'advice'> {
  const lowered = new Set(
    set.lowerings.filter((each) => each.scope === 'repository' && approvalOf(each.concept).state === 'approved').map((each) => each.concept.rule),
  );
  const builtin = builtinFamilies('node');
  const advised = builtin.filter((family) => lowered.has(family.id)).length;
  const { rules, guidance } = applicableRules(set, { platform: PROJECT_PLATFORM });
  return { enforced: builtin.length - advised + rules.length, advice: advised + guidance.length };
}

/**
 * The day the oldest Node document `range` needs was read, or null when the catalog lacks one of them. Without a range
 * any line it holds will do.
 */
async function readAt(file: string, range: string | null): Promise<string | null> {
  if (!fs.existsSync(file)) return null;
  try {
    const catalog = await openCatalog({ file });
    try {
      const facts = factsFrom(catalog, range);
      // Without a range no line is needed, so the policy would call nothing complete. What the catalog holds was read all
      // the same, and the reader is still told its oldest day.
      const wanted = range === null ? facts.ready : facts.needed;
      if (!allHeld(wanted, facts)) return null;
      const dates = catalog
        .sdks('node')
        .filter((sdk) => wanted.includes(Number(sdk.version.split('.', 1)[0])))
        .map((sdk) => sdk.readAt)
        .sort();
      return dates[0] ?? null;
    } finally {
      catalog.close();
    }
  } catch {
    return null;
  }
}

async function factsOf(range: string | null, { sets, facts }: RuleStatusDeps): Promise<NonNullable<RuleStatus['facts']>> {
  const failed = (facts.lastReport()?.failed ?? []).map(({ source, reason }) => ({ source: cleanField(source), reason }));
  const read_at = await readAt(sets.catalogFile, range);
  // The keeper says whether the person turned the download off and whether one runs; the catalog says what is there.
  const kept = facts.state(range ?? '');
  const state = kept === 'off' ? 'off' : read_at !== null ? 'ready' : kept === 'building' ? 'building' : 'missing';
  return { state, read_at, failed };
}

/** Each source once. */
const once = (failures: readonly RuleSourceFailure[]): RuleSourceFailure[] => [
  ...new Map(failures.map((each) => [`${each.source}\n${each.reason}`, each])).values(),
];

export async function ruleStatus(repo: Resolved, deps: RuleStatusDeps): Promise<RuleStatus> {
  const { sets, reading } = deps;
  const { set, bundle, failures } = await sets.read(repo);
  const { repository, shared } = bundle;
  /** A file of the shared folder is named where it is, so that a person finds it. */
  const inShared = (file: string): string => (sets.sharedDir === undefined ? file : path.join(sets.sharedDir, file));
  const unreadable = [
    ...repository.unreadable,
    ...(shared?.unreadable ?? []).map(({ path: file, problem }) => ({ path: inShared(file), problem })),
  ].map(({ path: file, problem }) => ({ path: cleanField(file), problem }));

  // Without a confirmed profile nothing is enforced, so only what cannot be read is worth saying.
  if (reading === undefined || reading.status === 'unconfirmed') {
    return { enforced: 0, advice: 0, unreadable, pending: [], review: [], ended: [], drafts: [], sources_failed: [] };
  }

  const both = (of: (report: typeof repository) => readonly string[]): string[] => [...of(repository), ...(shared === null ? [] : of(shared))].map(cleanField);
  const facts = await factsOf(factsRange(reading), deps);
  return {
    ...counts(set),
    facts,
    unreadable,
    pending: both((report) => report.pending),
    review: both((report) => report.review),
    ended: both((report) => report.ended),
    drafts: [...repository.drafts, ...(shared?.drafts ?? []).map(inShared)].map(cleanField),
    sources_failed: once([...failures, ...facts.failed]),
  };
}
