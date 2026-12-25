/**
 * One linter run (RULE-08): the worker is started through the CommandRunner by its exact shape, with the rules and file
 * contents on standard input, and its reply is checked before anything of it is used (T-05-20).
 *
 * It runs the repository's ESLint configuration, which is code (D-47). Only the caller of the full lane may call this;
 * nothing in an edit hook can reach it. A run that fails has a reason and no finding, and never throws. The worker's error
 * output is dropped, so nothing of the source reaches a log or a message (T-05-21).
 */
import { ESLINT_WORKER_ID } from '../../command-runner/index.ts';
import type { CommandRunner } from '../../command-runner/index.ts';
import { linterReplySchema } from './protocol.ts';
import type { LinterFile, LinterFileResult, LinterRequest, LinterRule } from './protocol.ts';
import { resolveLinterWorkerPath } from './worker-url.ts';

/** The most one run may take. A configuration that never ends stops here (T-05-22). */
export const LINTER_TIMEOUT_MS = 120_000;

export type LinterFailure = 'linter_not_installed' | 'linter_config_error' | 'linter_timeout';

export type LinterOutcome =
  /** One entry for each file asked, in the order asked. */
  | { readonly ok: true; readonly files: readonly LinterFileResult[] }
  | { readonly ok: false; readonly reason: LinterFailure };

export interface RunLinterOptions {
  /** Its built-in shapes must hold `eslintWorkerShape` for this Node binary and `resolveLinterWorkerPath()`. */
  readonly runner: CommandRunner;
  /** Canonical absolute path of the repository. */
  readonly repoDir: string;
  /** The linter rules that Atlas rules name. */
  readonly rules: readonly LinterRule[];
  /** Contents to judge; one path may appear twice, for the content before and after a change. */
  readonly files: readonly LinterFile[];
  readonly timeoutMs?: number;
}

const failed = (reason: LinterFailure): LinterOutcome => ({ ok: false, reason });

/** The reply is the last line of the output; anything a configuration wrote before it is not read. */
function replyOf(stdout: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(stdout).trimEnd().split('\n').at(-1) ?? '') as unknown;
}

export async function runLinter(options: RunLinterOptions): Promise<LinterOutcome> {
  const { runner, repoDir, rules, files } = options;
  if (rules.length === 0 || files.length === 0) {
    return { ok: true, files: files.map((file) => ({ path: file.path, findings: [], parse_error: false })) };
  }
  const request: LinterRequest = { repoDir, rules: [...rules], files: [...files] };
  try {
    const result = await runner.run(
      {
        executable: process.execPath,
        args: [resolveLinterWorkerPath()],
        builtinId: ESLINT_WORKER_ID,
        env: { GSD_ATLAS_WORKER: '1' },
        cwd: repoDir,
        stdin: JSON.stringify(request),
        timeoutMs: options.timeoutMs ?? LINTER_TIMEOUT_MS,
      },
      { repo: repoDir },
    );
    if (result.timedOut) return failed('linter_timeout');
    // `ok` is false for a refused or failed start, a non-zero exit and output over the cap.
    if (!result.ok) return failed('linter_config_error');
    const reply = linterReplySchema.parse(replyOf(result.stdout));
    if (reply.state === 'not_installed') return failed('linter_not_installed');
    if (reply.state === 'config_error') return failed('linter_config_error');
    // A reply that does not answer exactly what was asked is not the protocol.
    if (reply.files.length !== files.length || reply.files.some((file, at) => file.path !== files[at]?.path)) {
      return failed('linter_config_error');
    }
    const wanted = new Set(rules.map((rule) => rule.id));
    return {
      ok: true,
      files: reply.files.map((file) => ({ ...file, findings: file.findings.filter((finding) => wanted.has(finding.rule)) })),
    };
  } catch {
    return failed('linter_config_error');
  }
}
