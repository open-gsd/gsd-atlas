/**
 * The exit codes of the command-line adapter and the places that decide one (QRY-04, D-11, D-14, the mcp-contract
 * amendment). Each is a pure function of a reply or of the command line, so a script can rely on the code without
 * reading any text.
 *
 * 0  ok
 * 1  usage error, invalid arguments, or a target that is neither a module folder nor a known module id
 * 2  any other failure (not_indexed, not_a_repo, parse and store errors, an internal error)
 * 3  the writer lease is held by another process, or the host is busy: try again, or use the other process
 * 4  check only: the change breaks a rule
 * 5  check only: rules apply to the change and none of them could be checked
 *
 * `check --commit-hook` ends with 0 and a warning where it would end with 2, 3 or 5, so that only a rule break or a
 * command line that Atlas does not understand stops a commit (D-14).
 */
import { parseArgs } from 'node:util';

export const EXIT_OK = 0;
export const EXIT_USAGE = 1;
export const EXIT_FAILURE = 2;
export const EXIT_LEASE_HELD = 3;
export const EXIT_RULE_BREAK = 4;
export const EXIT_NOTHING_CHECKED = 5;

/** Diagnostic codes that mean the caller asked for something that cannot be asked (exit 1). */
const USAGE_CODES: ReadonlySet<string> = new Set(['module_not_found', 'invalid_args']);

/** Diagnostic codes that mean "not now, and not here" (exit 3). */
const LEASE_CODES: ReadonlySet<string> = new Set(['lease_held', 'busy']);

/** The part of an envelope the mapping reads; `diagnostics` may be missing on a malformed reply. */
export interface ExitInput {
  readonly ok: boolean;
  readonly diagnostics?: readonly { readonly code: string }[] | undefined;
}

/**
 * The exit code for a reply. Precedence: usage (1), then lease held or busy (3, even when other errors ride along),
 * then any other failure (2), then ok (0). A not-ok reply without a diagnostic list is a failure.
 */
export function exitCodeFor(envelope: ExitInput): number {
  const codes = (envelope.diagnostics ?? []).map((diagnostic) => diagnostic.code);
  if (codes.some((code) => USAGE_CODES.has(code))) return EXIT_USAGE;
  if (codes.some((code) => LEASE_CODES.has(code))) return EXIT_LEASE_HELD;
  return envelope.ok ? EXIT_OK : EXIT_FAILURE;
}

/** The part of a check's result that its exit code is decided from. */
export interface CheckExitInput {
  readonly outcome: string;
  readonly enforcing: boolean;
  readonly verdict: { readonly kind: string };
}

/**
 * The exit code of a check that was carried out. A verdict that blocks is a rule break. Without one, only an enforced
 * change that no rule could be checked for fails (D-11, D-13), and the commit hook lets that one through (D-14).
 */
export function checkExitCode(result: CheckExitInput, { commitHook }: { readonly commitHook: boolean }): number {
  if (result.verdict.kind !== 'proceed') return EXIT_RULE_BREAK;
  return result.enforcing && result.outcome === 'nothing_checked' && !commitHook ? EXIT_NOTHING_CHECKED : EXIT_OK;
}

/** The flags of `check` that take a value, so that the value is not read as the command. */
const VALUE_FLAGS = { repo: { type: 'string' }, cwd: { type: 'string' }, base: { type: 'string' }, 'rules-dir': { type: 'string' } } as const;

/** Whether `argv` is a `check` that a commit hook runs. A command line with a mistake in it counts too. */
export function isCommitHookCheck(argv: readonly string[]): boolean {
  const { positionals, values } = parseArgs({ args: [...argv], strict: false, allowPositionals: true, options: VALUE_FLAGS });
  return positionals[0] === 'check' && values['commit-hook'] !== undefined;
}

/**
 * How a run ends that broke off without an exit code of its own. `decided` is the code the command had already returned:
 * a break that was found still stops the commit. Without one, the commit hook lets the commit go ahead and says so (D-14).
 */
export function brokenOffExit(argv: readonly string[], decided?: number): { readonly code: number; readonly warning: string | null } {
  if (decided !== undefined) return { code: decided, warning: null };
  if (!isCommitHookCheck(argv)) return { code: EXIT_FAILURE, warning: null };
  return { code: EXIT_OK, warning: 'gsd-atlas: warning: this commit was not checked: Atlas broke off before it had judged it' };
}
