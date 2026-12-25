/**
 * What the project's linter found before and after a change, as findings of the Atlas rules that require a linter rule
 * (RULE-08, D-12, D-23; ADR 32, Proposed). Only the linter rules that an Atlas rule names are read from an answer, and
 * the words of a finding come from the Atlas rule: the linter's messages never leave its process.
 *
 * Nothing here starts a process. The caller hands in the port that does (`LintPort`), and only in the full lane.
 */
import { concerns, findingOf, landed, shownId } from '../authored.ts';
import type { ActiveRule, AuthoredDecision } from '../authored.ts';
import type { FileChange, Unchecked, UncheckedReason } from '../judge.ts';
import { LINTABLE_FILE } from './protocol.ts';
import type { LinterFile, LinterFileResult, LinterRule } from './protocol.ts';
import type { LinterOutcome } from './run.ts';

/** `linter_disabled` and `linter_config_not_committed` come from the host, which then starts nothing. */
export type LintPortOutcome =
  | LinterOutcome
  | { readonly ok: false; readonly reason: 'linter_disabled' | 'linter_config_not_committed' };

export interface LintRequest {
  readonly rules: readonly LinterRule[];
  readonly files: readonly LinterFile[];
}

export type LintPort = (request: LintRequest) => Promise<LintPortOutcome>;

type RequiredRule = ActiveRule & { readonly concept: { readonly check: { readonly kind: 'required_lint_rule' } } };

export const requiresLinter = (rule: ActiveRule): rule is RequiredRule => rule.concept.check?.kind === 'required_lint_rule';

/** The Atlas rules one linter run answers, and the linter rules it is asked for. */
interface LintRun {
  readonly rules: readonly ActiveRule[];
  readonly request: readonly LinterRule[];
}

/** A linter takes one set of options per rule, so rules that name one linter rule with other options go to another run. */
function lintRuns(rules: readonly ActiveRule[]): readonly LintRun[] {
  const runs: { readonly rules: ActiveRule[]; readonly request: Map<string, LinterRule> }[] = [];
  for (const rule of rules.filter(requiresLinter)) {
    const { linter_rule: id, options } = rule.concept.check;
    const asked: LinterRule = options === null ? { id } : { id, options: [...options] };
    let run = runs.find(({ request }) => !request.has(id) || JSON.stringify(request.get(id)) === JSON.stringify(asked));
    if (run === undefined) runs.push((run = { rules: [], request: new Map() }));
    run.rules.push(rule);
    run.request.set(id, asked);
  }
  return runs.map((run) => ({ rules: run.rules, request: [...run.request.values()] }));
}

/** A rule about either name of a file is about the file: the one the change names and the one it lands on. */
const about = (rule: ActiveRule, change: FileChange, platform: string): boolean =>
  concerns(rule, change.path, platform) || concerns(rule, landed(change) ?? change.path, platform);

/** The name the linter is given: where the file lands, when the linter can read a file of that name. */
const linted = (change: FileChange): string => [landed(change), change.path].find((name) => name !== undefined && LINTABLE_FILE.test(name)) ?? change.path;

/**
 * Ask the linter about these rules: one request per run, with the contents after the change first and those before it
 * behind them. A port that fails is a reason, as every failed run is.
 */
export async function lintChanges(
  rules: readonly ActiveRule[],
  changes: readonly FileChange[],
  platform: string,
  lint: LintPort,
): Promise<readonly LinterFindingsInput[]> {
  const answered: LinterFindingsInput[] = [];
  // One after the other: each run loads the whole configuration of the project.
  for (const run of lintRuns(rules)) {
    const asked = changes.filter((change) => run.rules.some((rule) => about(rule, change, platform)));
    // A file that is only deleted gives the linter nothing to be asked about.
    if (!asked.some(({ after }) => after !== null)) continue;
    const after = asked.flatMap((change) => (change.after === null ? [] : [{ path: linted(change), content: change.after }]));
    const before = asked.flatMap((change) => (change.before === null ? [] : [{ path: linted(change), content: change.before }]));
    let outcome: LintPortOutcome;
    try {
      outcome = await lint({ rules: run.request, files: [...after, ...before] });
    } catch {
      outcome = { ok: false, reason: 'linter_config_error' };
    }
    const side = (from: number, to?: number): LintPortOutcome =>
      outcome.ok ? { ok: true, files: outcome.files.slice(from, to) } : outcome;
    answered.push({ rules: run.rules, changes: asked, platform, outcomeAfter: side(0, after.length), outcomeBefore: side(after.length) });
  }
  return answered;
}

export interface LinterFindingsInput {
  readonly rules: readonly ActiveRule[];
  readonly changes: readonly FileChange[];
  /** The platform of the judged project. */
  readonly platform: string;
  /** The answer about the contents before the change, and about those after it. */
  readonly outcomeBefore: LintPortOutcome;
  readonly outcomeAfter: LintPortOutcome;
}

/** What one rule says of one file of the call, in the shape the judge counts. */
interface Linted extends AuthoredDecision {
  readonly path: string;
  readonly before: AuthoredDecision['byKey'];
  readonly proven: boolean;
}

export interface LinterFindings {
  readonly files: readonly Linted[];
  /** The rules that were decided for at least one file. */
  readonly checked: readonly string[];
  readonly unchecked: readonly Unchecked[];
}

/** Why a file's answer says nothing, or null when the file was linted. */
function unreadOf(result: LinterFileResult | undefined): UncheckedReason | null {
  // A file without an answer, or one the configuration ignores, was not looked at.
  if (result === undefined || result.ignored === true) return 'linter_config_error';
  return result.parse_error ? 'linter_parse_error' : null;
}

/** The findings of `rule` in one file's answer: every report of its linter rule is one blocking use. */
function reported(rule: RequiredRule, path: string, result: LinterFileResult | undefined): AuthoredDecision['byKey'] {
  const { linter_rule: named } = rule.concept.check;
  const key = `eslint:${named}`;
  const blocking = result?.findings.filter((finding) => finding.rule === named).length ?? 0;
  return new Map(blocking === 0 ? [] : [[key, { finding: findingOf(rule, key, path), blocking }]]);
}

const byPath = (outcome: Extract<LintPortOutcome, { ok: true }>): ReadonlyMap<string, LinterFileResult> =>
  new Map(outcome.files.map((file) => [file.path, file]));

export function linterFindings({ rules, changes, platform, outcomeBefore, outcomeAfter }: LinterFindingsInput): LinterFindings {
  const files: Linted[] = [];
  const checked = new Set<string>();
  const unchecked: Unchecked[] = [];
  if (!outcomeAfter.ok || !outcomeBefore.ok) {
    const { reason } = !outcomeAfter.ok ? outcomeAfter : (outcomeBefore as Extract<LintPortOutcome, { ok: false }>);
    for (const rule of rules) unchecked.push({ rule_id: shownId(rule), reason });
    return { files, checked: [], unchecked };
  }
  const now = byPath(outcomeAfter);
  const stood = byPath(outcomeBefore);

  for (const rule of rules.filter(requiresLinter)) {
    const id = shownId(rule);
    const mayBlock = rule.enforced && rule.concept.approved_way !== null;
    for (const change of changes) {
      const { path, before, after } = change;
      if (!about(rule, change, platform)) continue;
      const sent = linted(change);
      const earlier = before === null ? undefined : stood.get(sent);
      const unreadBefore = before === null ? null : unreadOf(earlier);
      const was = reported(rule, path, earlier);
      if (after === null) {
        // What a deleted file held counts as there before, so that moving it adds nothing.
        if (unreadBefore === null) files.push({ id, mayBlock, path, byKey: new Map(), before: was, proven: true });
        continue;
      }
      const result = now.get(sent);
      const unread = unreadOf(result) ?? unreadBefore;
      if (unread === null) checked.add(id);
      else unchecked.push({ rule_id: id, reason: unread });
      files.push({ id, mayBlock, path, byKey: reported(rule, path, result), before: was, proven: unread === null });
    }
  }
  return { files, checked: [...checked], unchecked };
}
