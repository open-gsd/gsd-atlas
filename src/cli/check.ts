/**
 * `gsd-atlas check` (GUIDE-13, RULE-06; D-10, D-11, D-13, D-14, D-24): the command a commit hook and CI judge a change
 * with. It sends one request, prints what the Host found and says in its exit code what a script has to know
 * (src/cli/exit.ts). A break is told in the words of a block (src/hook-adapters/block-text.ts), which an adapter may not
 * import; scripts/check-e2e.test.ts compares the two.
 *
 * It imports only the host-client seam (adapter rule). Paths, keys, rule texts and reasons come from the repository, so
 * each is printed with its control and hidden characters escaped and never starts a line: a CI system reads some lines of
 * a log as commands.
 */
import path from 'node:path';

import { z } from 'zod';

import { takesException, verdictSchema } from '../host-client/index.ts';
import type { Envelope } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, checkExitCode, exitCodeFor } from './exit.ts';
import { ask, definedOf, warn } from './profile.ts';
import type { ProfileIo as CheckIo, ProfileSelection as Selection } from './profile.ts';
import { oneLine, printEnvelope, show, visible } from './text.ts';

export { checkExitCode };

/** The most items of advice a verdict holds, where it blocks and where it does not; past that there may be more. */
const ADVICE_BESIDE_BREAKS = 5;
const ADVICE_ALONE = 50;

const BREAK = z.looseObject({
  rule: z.looseObject({
    id: z.string(),
    title: z.string(),
    source: z.string(),
    status: z.string().optional(),
    verified_by: z.string().optional(),
    bundle: z.string().optional(),
  }),
  approved_way: z.looseObject({ text: z.string(), example: z.string().optional() }),
  facts: z.array(
    z.looseObject({
      statement: z.string(),
      citation: z.looseObject({
        source: z.string(),
        url: z.string().optional(),
        read_at: z.string().optional(),
        read_at_version: z.string().optional(),
        verified_by: z.string().optional(),
      }),
    }),
  ),
  path: z.string().optional(),
  key: z.string().optional(),
});

type Break = z.infer<typeof BREAK>;

/** The result of a check, `CheckResult` of src/host/check.ts, as far as this command reads it. */
const RESULT = z.looseObject({
  outcome: z.string(),
  verdict: verdictSchema,
  older: z.looseObject({ count: z.number(), breaks: z.array(BREAK).optional() }),
  checked: z.number(),
  unchecked: z.array(z.looseObject({ rule_id: z.string(), reason: z.string() })),
  enforcing: z.boolean(),
  compared: z.looseObject({ base: z.string().nullable(), files: z.number(), no_common_commit: z.boolean().optional() }),
  approvals: z.array(z.looseObject({ kind: z.string(), path: z.string(), by: z.string().nullable(), state: z.string() })),
  failures: z.array(z.looseObject({ source: z.string(), reason: z.string() })),
  not_read: z.looseObject({ count: z.number(), files: z.array(z.looseObject({ path: z.string(), why: z.string() })) }).optional(),
  profile_pending: z.string().optional(),
});

type Result = z.infer<typeof RESULT>;

/** Why a rule could not be checked, in words. A reason this command does not know is printed as it is. */
const REASONS: Readonly<Record<string, string>> = {
  sdk_facts_missing: "Node's data is missing",
  typescript_facts_missing: "TypeScript's data is missing",
  engines_range_missing: 'package.json declares no range of Node versions',
  catalog_unavailable: 'the catalog of facts can not be read',
  language_not_supported: 'the language is not supported',
  parse_failed: 'a file could not be parsed',
  file_too_large: 'a file is too large',
  full_lane_only: 'only the full check judges it',
  linter_disabled: 'the linter is turned off',
  linter_not_installed: 'the linter is not installed',
  linter_config_error: "the linter's config has an error",
  linter_config_not_committed: "the linter's config is not committed",
  linter_timeout: 'the linter took too long',
  linter_parse_error: 'the linter could not parse a file',
  shared_rules_unreadable: 'the shared rules folder can not be read',
  user_config_ignored: 'the user settings are invalid and were ignored',
  rule_unreadable: 'a rule file or the committed profile can not be read',
};

const NOT_READ: Readonly<Record<string, string>> = {
  merge_conflict: 'a merge conflict',
  too_large: 'too large',
  unreadable: 'unreadable',
  over_the_file_limit: 'over the number of files one check reads',
};

/** The marks some CI systems read as a command wherever they stand in a line, such as `##[` and `##vso[`. */
const unmarked = (text: string): string => text.replace(/##(?=[a-z]*\[)/gi, '#\\u0023');
/** A value of the repository, escaped. */
const plain = (text: string): string => unmarked(visible(text));
/** A path or an id in quotes, so that it is seen where it starts and ends. */
const quoted = (text: string): string => unmarked(show(text));

/** `code` in the words of `words`, or the code itself. */
const inWords = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? (words[code] as string) : plain(code));

const counted = (count: number, one: string, many = `${one}s`): string => `${String(count)} ${count === 1 ? one : many}`;

/** A titled part of the report, or nothing when it has no lines. */
const part = (title: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [title, ...lines]);

const ENFORCED = 'The environment profile is confirmed, so a rule break fails this check.';
const NOT_ENFORCED =
  'Nothing is enforced until a person confirms the environment profile with `gsd-atlas profile confirm`. What is found below is advice.';
const PROFILE_MOVED =
  "The project's files have changed since the profile was confirmed; the confirmed profile applies until a person confirms it again.";

/** In the words of `gsd-atlas profile`. */
const pendingLine = (why: string): string =>
  `A change to the profile waits for a person (${plain(why)}); the committed profile applies until a person confirms again.`;

function exampleLines(example: string | undefined): string[] {
  if (example === undefined) return [];
  const [first = '', ...more] = example.trimEnd().split(/\r\n|[\r\n\u2028\u2029]/).map((line) => plain(line));
  if (more.length === 0) return [`Example: ${first}`];
  // A runner of CI trims a line before it looks for `::`, so indentation alone does not keep a line from being one.
  return ['Example:', ...[first, ...more].map((line) => (line.trimStart().startsWith('::') ? `  | ${line}` : `  ${line}`))];
}

function factLine({ statement, citation }: Break['facts'][number]): string {
  const { source, url, read_at, read_at_version, verified_by } = citation;
  const from = [
    `source: ${plain(source)}${url === undefined || url === source ? '' : `, ${plain(url)}`}`,
    ...(read_at === undefined ? [] : [`read ${plain(read_at)}`]),
    ...(read_at_version === undefined ? [] : [`version ${plain(read_at_version)}`]),
    ...(verified_by === undefined ? [] : [`\`verified_by\` ${plain(verified_by)}`]),
  ];
  return `- ${plain(statement)} (${from.join(', ')})`;
}

/** One break as a block tells it: the approved way, the rule, where, and the facts with their sources and dates. */
function breakLines({ rule, approved_way, facts, path: file, key }: Break): string[] {
  const where = [...(file === undefined ? [] : [plain(file)]), ...(key === undefined ? [] : [file === undefined ? plain(key) : `(${plain(key)})`])];
  const verified = [
    ...(rule.verified_by === undefined ? [] : [`\`verified_by\`: ${plain(rule.verified_by)}.`]),
    ...(rule.status === undefined ? [] : [`\`status\`: ${plain(rule.status)}.`]),
  ];
  return [
    `Approved way: ${plain(approved_way.text)}`,
    ...exampleLines(approved_way.example),
    `Rule: ${plain(rule.title)} (${plain(rule.id)}, ${plain(rule.source)})`,
    ...(where.length === 0 ? [] : [`Where: ${where.join(' ')}`]),
    'Facts:',
    ...facts.map(factLine),
    ...(verified.length === 0 ? [] : [verified.join(' ')]),
  ];
}

/** Several breaks, each with its number out of `total`; a single one has none. */
const numbered = (what: string, breaks: readonly Break[], total: number): string[] =>
  breaks.flatMap((each, at) => [...(total === 1 ? [] : [`${what} ${String(at + 1)} of ${String(total)}:`]), ...breakLines(each)]);

/** How to ask for an exception, for the first break that takes one. Nothing when none does. */
function exceptionLines(breaks: readonly Break[], total: number, draftPath: string | undefined): string[] {
  const at = breaks.findIndex(({ rule }) => takesException(rule));
  if (at === -1) return [];
  // The verdict's draft is the first break's. That of another break is not named.
  const draft = at === 0 ? draftPath : undefined;
  const which = total === 1 || (at === 0 && draft === undefined) ? '' : ` to break ${String(at + 1)}`;
  const where = draft === undefined ? 'in okf/atlas/drafts/exceptions/' : `at ${plain(draft)}`;
  return [`For an exception${which}, write a draft ${where}. In it, write your name as \`generated.by: agent:<name>\`.`];
}

function blockLines({ verdict }: Result): string[] {
  if (verdict.kind === 'proceed') return [];
  const { kind: _kind, more_breaks: more = [], omitted = 0, draft_path: draft, ...first } = verdict;
  const breaks: readonly Break[] = [first, ...more];
  const total = breaks.length + omitted;
  const left =
    omitted === 0
      ? []
      : [`Atlas does not show ${counted(omitted, 'more break', 'more breaks')}. To see ${omitted === 1 ? 'it' : 'them'}, run \`gsd-atlas ask check\`.`];
  return ['Atlas stopped this change.', ...numbered('Break', breaks, total), ...left, ...exceptionLines(breaks, total, draft)];
}

function adviceLines({ verdict }: Result): string[] {
  const advice: readonly Break[] = verdict.advice ?? [];
  const cap = verdict.kind === 'proceed' ? ADVICE_ALONE : ADVICE_BESIDE_BREAKS;
  return part('Advice, not enforced:', [
    ...numbered('Advice', advice, advice.length),
    ...(advice.length < cap ? [] : ['There may be more advice than is listed here.']),
  ]);
}

function olderLines({ older: { count, breaks } }: Result): string[] {
  if (count === 0) return [];
  const title = `Older breaks in the changed files, not counted: ${String(count)}`;
  return breaks === undefined ? [`${title} (listed with --older)`] : [title, ...numbered('Older break', breaks, breaks.length)];
}

/** How many rules the unchecked entries name: one rule can be there for more than one reason. */
const ruleCount = ({ unchecked }: Result): number => new Set(unchecked.map(({ rule_id }) => rule_id)).size;

function notReadLines({ not_read: notRead }: Result): string[] {
  if (notRead === undefined) return [];
  const left = notRead.count - notRead.files.length;
  return [
    `Not read, ${counted(notRead.count, 'file')}:`,
    ...notRead.files.map(({ path: file, why }) => `  - ${plain(file)}: ${inWords(NOT_READ, why)}`),
    ...(left > 0 ? [`  and ${String(left)} more`] : []),
  ];
}

/** The last line: what the check as a whole came to. */
function summary(result: Result): string {
  const { outcome, verdict, compared, enforcing } = result;
  if (compared.files === 0 && result.not_read === undefined) return 'No file changed, so there was nothing to check.';
  if (outcome === 'no_rule_applies') return 'No Atlas rule applies to the files of this change.';
  const rules = ruleCount(result);
  if (outcome === 'nothing_checked') {
    return `Nothing was checked: none of the ${counted(rules, 'rule')} that apply could be checked.`;
  }
  // Only a verdict that blocks leaves breaks out, and it counts them; where nothing blocks, what is found is advice.
  const breaks = verdict.kind === 'proceed' ? 0 : 1 + (verdict.more_breaks?.length ?? 0) + (verdict.omitted ?? 0);
  const advice = verdict.advice?.length ?? 0;
  const found = [
    ...(enforcing || breaks > 0 ? [counted(breaks, 'rule break')] : []),
    ...(advice === 0 ? [] : [`${counted(advice, 'item')} of advice`]),
  ];
  return `Checked ${counted(result.checked, 'rule')}, ${String(rules)} not checked${found.length === 0 ? '' : `: ${found.join(', ')}`}.`;
}

/** The report, in this order: enforcement, approvals and exceptions, breaks, advice, unchecked rules, summary. */
function report(result: Result): string[] {
  return [
    result.enforcing ? ENFORCED : NOT_ENFORCED,
    ...(result.profile_pending === undefined ? [] : [pendingLine(result.profile_pending)]),
    ...(result.verdict.profile.status === 'changed' ? [PROFILE_MOVED] : []),
    ...part(
      'Approvals and exceptions in this change:',
      result.approvals.map(
        ({ path: file, kind, state, by }) => `  ${quoted(file)}: ${plain(kind)}, ${plain(state)}, ${by === null ? 'no typed id' : `typed id ${quoted(by)}`}`,
      ),
    ),
    ...blockLines(result),
    ...adviceLines(result),
    ...olderLines(result),
    ...part(
      `Not checked, ${counted(ruleCount(result), 'rule')}:`,
      result.unchecked.map(({ rule_id: id, reason }) => `  - ${plain(id)}: ${inWords(REASONS, reason)} (${plain(reason)})`),
    ),
    ...notReadLines(result),
    ...part(
      'Sources that failed:',
      result.failures.map(({ source, reason }) => `  - ${plain(source)}: ${plain(reason)}`),
    ),
    ...(result.compared.no_common_commit === true ? ['The base and HEAD have no common commit, so the change was compared with the base itself.'] : []),
    summary(result),
  ];
}

/** The one line a commit hook shows for a commit that goes ahead unchecked. */
const notChecked = (why: string): string => `gsd-atlas: warning: this commit was not checked: ${why}\n`;

export interface CheckCommandInput extends Selection {
  readonly staged: boolean;
  readonly base?: string | undefined;
  readonly rulesDir?: string | undefined;
  readonly commitHook: boolean;
  readonly older: boolean;
  readonly json: boolean;
  /** The command's working directory and environment, where paths and the index of a commit come from. */
  readonly workdir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

function requestArgs({ repo, cwd, staged, base, rulesDir, commitHook, older, workdir, env }: CheckCommandInput): Record<string, unknown> {
  // git gives a commit hook the index of the commit, which is not the worktree's own for `git commit -a`.
  const index = env['GIT_INDEX_FILE'];
  const named = { ...(index === undefined || index === '' ? {} : { index_file: path.resolve(workdir, index) }) };
  return {
    ...definedOf({ repo, cwd }),
    ...(staged ? { staged: true, ...named } : base === undefined ? { worktree: true } : { base }),
    ...(rulesDir === undefined ? {} : { rules_dir: path.resolve(workdir, rulesDir) }),
    ...(older ? { include_older: true } : {}),
    // The host counts a commit hook's run as a commit.
    ...(commitHook ? { commit_hook: true } : {}),
  };
}

/**
 * Run `gsd-atlas check`. In a commit hook a run that could not judge the change ends with 0 and a warning, whatever kept
 * it from judging, a refused request included (D-14). Resolves to the process exit code.
 */
export async function runCheckCommand(io: CheckIo, input: CheckCommandInput): Promise<number> {
  /** A run without a judgement: the commit hook lets the commit go ahead, everywhere else it fails as `code` says. */
  const unjudged = (why: string, code: number, print: () => void): number => {
    if (!input.commitHook) {
      print();
      return code;
    }
    io.stderr.write(notChecked(why));
    return EXIT_OK;
  };

  /** For what is printed as it came: JSON keeps its values with the marks escaped. */
  const marked = {
    stdout: { write: (text: string) => io.stdout.write(unmarked(text)) },
    stderr: { write: (text: string) => io.stderr.write(unmarked(text)) },
  };
  const reply: Envelope | null = await ask(io, 'check', requestArgs(input));
  if (reply === null) return unjudged('the request to the resident host failed', EXIT_FAILURE, () => {});
  if (!reply.ok) {
    const [first] = reply.diagnostics;
    const why = first === undefined ? 'the host refused the request' : `${oneLine(first.code)}: ${oneLine(first.message)}`;
    return unjudged(why, exitCodeFor(reply), () => printEnvelope(marked, reply));
  }
  const parsed = RESULT.safeParse(reply.data);
  if (!parsed.success) {
    const why = 'the host answered in a shape this command cannot read';
    return unjudged(why, EXIT_FAILURE, () => io.stderr.write(`gsd-atlas: error check_reply_unreadable: ${why}\n`));
  }
  const result = parsed.data;
  if (input.json) printEnvelope(marked, reply);
  else {
    warn({ ...io, ...marked }, reply);
    io.stdout.write(`${report(result).join('\n')}\n`);
  }
  if (input.commitHook && result.outcome === 'nothing_checked' && result.verdict.kind === 'proceed') {
    const reasons = [...new Set(result.unchecked.map(({ reason }) => inWords(REASONS, reason)))];
    io.stderr.write(notChecked(`none of the ${counted(ruleCount(result), 'rule')} that apply could be checked (${reasons.join('; ')})`));
  }
  return checkExitCode(result, { commitHook: input.commitHook });
}
