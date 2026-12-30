/**
 * `gsd-atlas rules` and its subcommands (RULE-02, RULE-12, RULE-13, RULE-15, RULE-16): what applies here and what
 * failed, the three changes a person makes, and reading Node's data again. A change follows `profile confirm`:
 *   - without a terminal on standard input, output and error it sends nothing and exits 1;
 *   - the person is shown the whole file that would be written, then types their id;
 *   - the write carries the hash of the preview, and the Host writes only if the files still give that preview.
 * The terminal check is this process's own: it keeps an agent's shell out, and it is not proof that a person typed. A
 * changed rule file is seen in a pull request, and `gsd-atlas check` lists it.
 *
 * It imports only the host-client seam (adapter rule). Values come from repository files, so every one is printed with
 * its control and hidden characters escaped.
 */
import { z } from 'zod';

import { NODE_DATA_PROVIDER } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, exitCodeFor } from './exit.ts';
import { ask, block, definedOf, idQuestion, warn } from './profile.ts';
import type { ProfileIo as TerminalIo, ProfileSelection as Selection } from './profile.ts';
import { oneLine, printEnvelope, show } from './text.ts';

const APPROVAL = z.looseObject({ state: z.string(), by: z.string().optional(), at: z.string().optional() });
const FILE_PROBLEMS = z.looseObject({
  drafts: z.array(z.string()),
  unreadable: z.array(z.looseObject({ path: z.string(), problem: z.string() })),
  ended: z.array(z.string()),
  review: z.array(z.string()),
  pending: z.array(z.string()),
});

const LISTING = z.looseObject({
  rules: z.array(
    z.looseObject({
      id: z.string(),
      title: z.string(),
      scope: z.string(),
      status: z.string(),
      enforced: z.boolean(),
      approval: APPROVAL,
      approved_way: z.looseObject({ text: z.string() }).nullable(),
      source: z.string(),
      bundle: z.string().optional(),
      lowered_by: z.string().optional(),
    }),
  ),
  exceptions: z.array(
    z.looseObject({
      id: z.string(),
      rule: z.string(),
      api: z.string(),
      in: z.string().nullable(),
      until: z.string().nullable(),
      reason: z.string(),
      approval: APPROVAL,
    }),
  ),
  lowerings: z.array(z.looseObject({ id: z.string(), rule: z.string(), reason: z.string(), approval: APPROVAL })),
  bundle: z.looseObject({ repository: FILE_PROBLEMS, shared: FILE_PROBLEMS.nullable() }),
  failures: z.array(z.looseObject({ source: z.string(), reason: z.string() })),
});

type Listing = z.infer<typeof LISTING>;

const PREVIEW = z.looseObject({
  path: z.string(),
  text: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  replaces: z.boolean(),
  removes: z.string().optional(),
});

const APPLIED = z.looseObject({ path: z.string(), already: z.boolean().optional(), draftLeft: z.boolean().optional() });

const REFRESHED = z.looseObject({
  off: z.boolean().optional(),
  repaired: z.boolean().optional(),
  built: z.array(z.string()),
  kept: z.array(z.string()),
  failed: z.array(z.looseObject({ source: z.string(), reason: z.string() })),
});

const NEEDS_TERMINAL = 'gsd-atlas: error rules_needs_terminal: this needs a person to run it at a terminal (standard input, output and error)\n';
const REASON_QUESTION = 'Why is this needed? Type the reason, or press Enter to cancel: ';
const SETTING = `providers.disabled: ${NODE_DATA_PROVIDER}`;

function unreadable(io: TerminalIo): number {
  io.stderr.write('gsd-atlas: error rules_reply_unreadable: the host answered in a shape this command cannot read\n');
  return EXIT_FAILURE;
}

const approvedBy = ({ state, by, at }: z.infer<typeof APPROVAL>): string => {
  if (state === 'outdated') return 'nobody since it changed';
  if (state !== 'approved' || by === undefined) return 'nobody';
  return `${show(by)}${at === undefined ? '' : ` at ${oneLine(at)}`}`;
};

/** A titled part of the report, or nothing when it has no lines. */
const part = (title: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [title, ...lines]);

function ruleLines(rule: Listing['rules'][number]): string[] {
  const effect = rule.enforced ? 'blocks' : rule.lowered_by === undefined ? 'advises only' : `advises only (lowered by ${oneLine(rule.lowered_by)})`;
  const bundle = rule.bundle === undefined ? '' : ` (bundle ${show(rule.bundle)})`;
  return [
    `  ${oneLine(rule.id)}: ${show(rule.title)}`,
    `    ${effect}; status ${oneLine(rule.status)}; scope ${oneLine(rule.scope)}${bundle}`,
    `    approved way: ${rule.approved_way === null ? 'none' : show(rule.approved_way.text)}`,
    `    approved by: ${approvedBy(rule.approval)}`,
    `    from: ${show(rule.source)}`,
  ];
}

/** The same kind of entry of the repository's files and of the shared folder's, which are named as such. */
function ofBoth({ bundle }: Listing, pick: (files: z.infer<typeof FILE_PROBLEMS>) => readonly string[]): string[] {
  return [
    ...pick(bundle.repository).map((each) => `  ${each}`),
    ...(bundle.shared === null ? [] : pick(bundle.shared).map((each) => `  shared folder: ${each}`)),
  ];
}

function report(listing: Listing): string[] {
  const reason = (text: string): string => `    reason: ${show(text.trim())}`;
  return [
    'Rules that apply here:',
    ...listing.rules.flatMap(ruleLines),
    ...part(
      'Exceptions:',
      listing.exceptions.flatMap((each) => [
        `  ${oneLine(each.id)}: ${oneLine(each.rule)} allows ${show(each.api)}${each.in === null ? '' : ` in ${show(each.in)}`}${each.until === null ? '' : ` until ${oneLine(each.until)}`}`,
        reason(each.reason),
        `    approved by: ${approvedBy(each.approval)}`,
      ]),
    ),
    ...part(
      'Lowered rules:',
      listing.lowerings.flatMap((each) => [
        `  ${oneLine(each.id)}: ${oneLine(each.rule)} advises only`,
        reason(each.reason),
        `    approved by: ${approvedBy(each.approval)}`,
      ]),
    ),
    ...part('Drafts waiting for "gsd-atlas rules approve <path>":', ofBoth(listing, (files) => files.drafts.map(oneLine))),
    ...part('Changed since they were approved, waiting for a new approval:', ofBoth(listing, (files) => files.pending.map(oneLine))),
    ...part('Exceptions whose last day has passed:', ofBoth(listing, (files) => files.ended.map(oneLine))),
    ...part('Exceptions for a person to look at, because the fact behind them changed:', ofBoth(listing, (files) => files.review.map(oneLine))),
    ...part('Files that could not be read:', ofBoth(listing, (files) => files.unreadable.map(({ path, problem }) => `${oneLine(path)}: ${oneLine(problem)}`))),
    ...part(
      'Sources that failed:',
      listing.failures.map(({ source, reason: why }) => `  ${oneLine(source)}: ${oneLine(why)}`),
    ),
  ];
}

/** Run `gsd-atlas rules`. It writes nothing, so it needs no terminal. Resolves to the process exit code. */
export async function runRules(io: TerminalIo, input: Selection & { readonly json: boolean }): Promise<number> {
  const reply = await ask(io, 'rules_list', definedOf(input));
  if (reply === null) return EXIT_FAILURE;
  if (!reply.ok || input.json) {
    printEnvelope(io, reply);
    return exitCodeFor(reply);
  }
  const listing = LISTING.safeParse(reply.data);
  if (!listing.success) return unreadable(io);
  warn(io, reply);
  io.stdout.write(`${report(listing.data).join('\n')}\n`);
  return EXIT_OK;
}

/** The line a person typed, trimmed; empty when the input is closed. */
async function typed(io: TerminalIo, question: string): Promise<string> {
  try {
    return (await (io.prompt as (question: string) => Promise<string>)(question)).trim();
  } catch {
    return '';
  }
}

type Change = Readonly<Record<string, string>>;

/**
 * Preview, show, ask for the id, then write. `reason` asks for the reason first when none was given; `change` builds the
 * change from it. Resolves to the process exit code.
 */
async function changeRules(io: TerminalIo, selection: Selection, given: { readonly reason?: string | undefined } | null, change: (reason: string) => Change): Promise<number> {
  // Checked first and before anything is sent: no terminal, no request that could write.
  if (io.isTTY !== true || io.stdoutIsTTY !== true || io.prompt === undefined) {
    io.stderr.write(NEEDS_TERMINAL);
    return EXIT_USAGE;
  }
  const nothing = (why: string): number => {
    io.stderr.write(`gsd-atlas: nothing was written${why}\n`);
    return EXIT_USAGE;
  };
  let reason = '';
  if (given !== null) {
    reason = given.reason ?? (await typed(io, REASON_QUESTION));
    if (given.reason === undefined && reason === '') return nothing(': a reason is needed');
  }

  const args = { ...definedOf(selection), change: change(reason) };
  const previewReply = await ask(io, 'rules_preview', args);
  if (previewReply === null) return EXIT_FAILURE;
  if (!previewReply.ok) {
    printEnvelope(io, previewReply);
    return exitCodeFor(previewReply);
  }
  const preview = PREVIEW.safeParse(previewReply.data);
  if (!preview.success) return unreadable(io);
  warn(io, previewReply);
  const { path, text, sha256, replaces, removes } = preview.data;
  const review = [
    `gsd-atlas: review this before it is written to ${show(path)}:`,
    '----',
    block(text).replace(/\n$/, ''),
    '----',
    'Who approved it and when (and, for a new file, who wrote it) are added when it is written.',
    ...(replaces ? ['It takes the place of the file that is there now.'] : []),
    ...(removes === undefined ? [] : [`The draft ${show(removes)} is removed.`]),
  ];
  io.stderr.write(`${review.join('\n')}\n`);
  const id = await typed(io, idQuestion('to write it'));
  if (id === '') return nothing('');

  const done = await ask(io, 'rules_apply', { ...args, sha256, human_id: id });
  if (done === null) return EXIT_FAILURE;
  printEnvelope(io, done);
  if (!done.ok) return exitCodeFor(done);
  const written = APPLIED.safeParse(done.data);
  if (!written.success) return EXIT_OK;
  const file = show(written.data.path);
  io.stderr.write(
    written.data.already === true ? `gsd-atlas: ${file} already says this, so it was not written again\n` : `gsd-atlas: wrote ${file}. Review it in a pull request.\n`,
  );
  if (written.data.draftLeft === true && removes !== undefined) {
    io.stderr.write(`gsd-atlas: warning: the draft ${show(removes)} is still there; delete it by hand\n`);
  }
  return EXIT_OK;
}

/** Run `gsd-atlas rules allow <rule> <api>`: an exception for one API. */
export function runRulesAllow(
  io: TerminalIo,
  input: Selection & { readonly rule: string; readonly api: string; readonly reason?: string | undefined; readonly in?: string | undefined; readonly until?: string | undefined },
): Promise<number> {
  const { rule, api, until } = input;
  return changeRules(io, input, input, (reason) => ({
    op: 'allow',
    rule,
    api,
    reason,
    ...(input.in === undefined ? {} : { in: input.in }),
    ...(until === undefined ? {} : { until }),
  }));
}

/** Run `gsd-atlas rules lower <rule>`: a built-in rule advises instead of blocking. */
export function runRulesLower(io: TerminalIo, input: Selection & { readonly rule: string; readonly reason?: string | undefined }): Promise<number> {
  return changeRules(io, input, input, (reason) => ({ op: 'lower', rule: input.rule, reason }));
}

/** Run `gsd-atlas rules approve <path>`: a proposed or changed rule file takes effect. */
export function runRulesApprove(io: TerminalIo, input: Selection & { readonly path: string }): Promise<number> {
  return changeRules(io, input, null, () => ({ op: 'approve', path: input.path }));
}

/** What a refresh with the download off says: what it did with a damaged catalog, and what stays missing. */
function offLines(repaired: boolean, built: number, failed: number): string[] {
  const off = `The download of Node's data is turned off (${SETTING}), or the user configuration file was ignored, so nothing was read from nodejs.org.`;
  if (!repaired) return [off, "Node's data that the catalog does not hold is missing until the download is allowed."];
  const done =
    built + failed === 0
      ? 'The SDK catalog was damaged. Atlas removed it. This machine has nothing to build it from.'
      : `The SDK catalog was damaged. Atlas removed it and built again from this machine: ${String(built)} built, ${String(failed)} failed.`;
  return [done, off, "Node's data is missing until the download is allowed."];
}

/**
 * Run `gsd-atlas rules refresh`: the Host reads Node's data again and this waits for it. Every source that failed gets
 * its own line. It approves nothing, so it asks for no id; it downloads, so a person starts it.
 */
export async function runRulesRefresh(io: TerminalIo, input: Selection & { readonly json: boolean }): Promise<number> {
  if (io.isTTY !== true) {
    io.stderr.write(NEEDS_TERMINAL);
    return EXIT_USAGE;
  }
  io.stderr.write(`gsd-atlas: reading Node's API data from nodejs.org, which can take a while (turned off with ${SETTING})\n`);
  const reply = await ask(io, 'rules_refresh', definedOf(input));
  if (reply === null) return EXIT_FAILURE;
  if (!reply.ok) {
    printEnvelope(io, reply);
    return exitCodeFor(reply);
  }
  const report = REFRESHED.safeParse(reply.data);
  if (!report.success) return unreadable(io);
  const { off, repaired, built, kept, failed } = report.data;
  const exit = failed.length === 0 ? EXIT_OK : EXIT_FAILURE;
  if (input.json) {
    printEnvelope(io, reply);
    return exit;
  }
  warn(io, reply);
  const lines =
    off === true
      ? offLines(repaired === true, built.length, failed.length)
      : [`Node's data: ${String(built.length)} built, ${String(kept.length)} kept, ${String(failed.length)} failed.`];
  lines.push(...failed.map(({ source, reason }) => `  ${oneLine(source)}: ${oneLine(reason)}`));
  io.stdout.write(`${lines.join('\n')}\n`);
  return exit;
}
