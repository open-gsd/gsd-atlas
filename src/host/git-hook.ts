/**
 * `git-hook install` (GUIDE-13; D-09, D-14, D-52): the check in front of every commit of a repository that wants it.
 *
 * What a repository already has is never touched. With a hook manager, a configured or shared hooks folder, or a hook of
 * any kind, nothing is written and the answer is the text a person adds themselves. Else a small shell script is written
 * where git takes its hooks from. The one file that is written over is that script itself, unchanged but for its paths.
 *
 * The script stays on people's machines after Atlas is upgraded, so the words it passes, {@link COMMIT_HOOK_ARGS}, are a
 * contract: later versions keep them and what they mean. Only a rule break, or words that a running Atlas refuses, stop
 * a commit; everything else that keeps the check from running is a warning (D-14). Nothing from the repository is in the
 * script or in a printed text.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import { ERROR_SCHEMA, errorEnvelope } from '../query/index.ts';
import { firstProblem } from './route.ts';
import type { Resolved, Selection } from './route.ts';
import type { RequestContext } from './types.ts';

/** The request kind. Only a person sends it. */
export const GIT_HOOK_KIND = 'git_hook_install';
/** Envelope schema of its reply, whose data is {@link GitHookData}. */
export const GIT_HOOK_SCHEMA = 'gsd-atlas.git-hook/1';

/** The words the script, and the line for a shared hook file, pass to Atlas. A later version keeps them (D-38). */
export const COMMIT_HOOK_ARGS = ['check', '--staged', '--commit-hook'] as const;

/** What a repository already has, which keeps Atlas from writing a hook. */
export type HookFound = 'pre_commit' | 'hooks_path' | 'husky' | 'lefthook' | 'pre_commit_config';

/** The absolute paths of this machine that a hook starts Atlas with: a Node, and the file of the `gsd-atlas` command. */
export interface HookPaths {
  readonly node: string;
  readonly entry: string;
}

export interface GitHookData {
  /** Whether the hook of this repository is Atlas's script now. */
  readonly installed: boolean;
  /** The hook that was written, or else the file that what was found takes the line in. */
  readonly path?: string;
  readonly found?: HookFound;
  /** The text a person adds, in one piece; more than one line where the file needs that. */
  readonly line: string;
}

export interface GitHookDeps {
  readonly resolve: (selection: Selection) => Promise<Resolved | null>;
  readonly held: (job: () => Promise<Envelope>) => Promise<Envelope>;
}

const HOOK = 'pre-commit';
/** More than the script can hold with the longest paths there are; a larger file is someone's own. */
const OWN_MAX_BYTES = 64 * 1024;
/** Where lefthook looks for its configuration. */
const LEFTHOOK_FILES = ['', '.', '.config/'].flatMap((where) => ['yml', 'yaml', 'toml', 'json', 'jsonc'].map((ext) => `${where}lefthook.${ext}`));
const PRE_COMMIT_CONFIG = '.pre-commit-config.yaml';

const FORBIDDEN = 'A hook is installed only by a person at a terminal with "gsd-atlas git-hook install"; this server cannot install one.';
const NOT_A_REPO = 'repo must be an existing directory inside a git repository.';
const NO_HOOKS_PATH = 'Git could not say where this repository takes its hooks from, so nothing was written.';
const NOT_WRITTEN = 'The hooks of this repository could not be looked at or written, so no hook was installed.';

/** One word of a POSIX shell, whatever `text` holds. */
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** The script of this version, with the two paths as shell words. */
const script = (node: string, entry: string): string =>
  [
    '#!/bin/sh',
    '# gsd-atlas pre-commit',
    '# Written by "gsd-atlas git-hook install", which also renews it. Delete this file to stop the check at each commit.',
    `node=${node}`,
    `entry=${entry}`,
    'warn() {',
    `  printf '%s\\n' "gsd-atlas: warning: this commit was not checked: $1" >&2`,
    '}',
    'if [ ! -x "$node" ] || [ ! -f "$entry" ]; then',
    `  warn 'Node or Atlas is no longer where this hook looks for it; run "gsd-atlas git-hook install" to renew the hook'`,
    '  exit 0',
    'fi',
    `"$node" "$entry" ${COMMIT_HOOK_ARGS.join(' ')}`,
    'status=$?',
    'case $status in',
    '  0 | 4) exit "$status" ;;',
    '  1)',
    '    # A command line that Atlas refuses, or an Atlas that could not be loaded. --version loads the same modules.',
    '    if "$node" "$entry" --version >/dev/null 2>&1; then',
    `      printf '%s\\n' 'gsd-atlas: the commit is stopped: Atlas runs and refuses the words of this hook. Run "gsd-atlas git-hook install" to renew the hook, then commit again. If Atlas only failed to load this once, committing again is enough.' >&2`,
    '      exit 1',
    '    fi',
    `    warn 'Atlas does not start; repair or reinstall it, then run "gsd-atlas git-hook install"'`,
    '    ;;',
    '  *) warn "the check broke off (exit $status)" ;;',
    'esac',
    'exit 0',
    '',
  ].join('\n');

/** The hook that Atlas writes where a repository has none. */
export const hookScript = ({ node, entry }: HookPaths): string => script(quoted(node), quoted(entry));

/**
 * A file that is a script Atlas wrote, with any two words as its paths, and nothing added or changed. A version that
 * changes the script keeps the old one here, so that it can still be renewed.
 */
const OWN: readonly RegExp[] = [script].map((written) => {
  const escaped = written('<node>', '<entry>').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = String.raw`'(?:[^']|'\\'')*'`;
  return new RegExp(`^${escaped.replace('<node>', () => word).replace('<entry>', () => word)}$`);
});

/**
 * The line for a hook that others maintain. It asks for `--version` first, so that a machine without Atlas, or with one
 * that does not start, gets a warning. It holds no single quote, brace or colon, so it can stand in single quotes, in
 * lefthook's `run` and in YAML, and it works under `sh -e`.
 */
const guarded = (run: string): string =>
  `if ${run} --version >/dev/null 2>&1; then ${run} ${COMMIT_HOOK_ARGS.join(' ')} || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi`;

const SHARED_LINE = guarded('gsd-atlas');
const WHERE_IN_A_HOOK =
  '# Put the line below before any line that ends the script. In a hook that is not a shell script, run it with sh -c and stop on its exit code.';

/** The text a person adds where `found` keeps Atlas from writing. Only a hook of this machine alone gets its paths. */
export function hookEntryFor(found: HookFound, { node, entry }: HookPaths): string {
  switch (found) {
    case 'husky':
      return SHARED_LINE;
    case 'lefthook':
      return ['pre-commit:', '  commands:', '    gsd-atlas:', '      run: |-', `        ${SHARED_LINE}`].join('\n');
    case 'pre_commit_config':
      // The framework starts `entry` without a shell, and shows the output of a hook that passes only when verbose.
      return [
        '  - repo: local',
        '    hooks:',
        '      - id: gsd-atlas',
        '        name: gsd-atlas',
        '        language: system',
        '        entry: >-',
        `          sh -c '${SHARED_LINE}'`,
        '        always_run: true',
        '        pass_filenames: false',
        '        verbose: true',
      ].join('\n');
    case 'hooks_path':
      return [WHERE_IN_A_HOOK, SHARED_LINE].join('\n');
    case 'pre_commit':
      return [
        WHERE_IN_A_HOOK,
        SHARED_LINE,
        // A path with a line break would leave the comment, so no such path is printed.
        ...(/[\r\n]/.test(node + entry)
          ? []
          : [
              '# Where git finds no gsd-atlas on the path, put this line in its place. It holds the paths of this machine.',
              `# ${guarded(`${quoted(node)} ${quoted(entry)}`)}`,
            ]),
      ].join('\n');
  }
}

/** Whether something has this name, a link that leads nowhere included. Throws when that can not be seen. */
const there = (file: string): boolean => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/** The hook manager of a worktree and the file it takes the line in. It is named before anything it set up itself. */
function managerOf(worktree: string): { readonly found: HookFound; readonly file: string } | undefined {
  const at = (name: string): string => path.join(worktree, ...name.split('/'));
  if (there(at('.husky'))) return { found: 'husky', file: at(`.husky/${HOOK}`) };
  const lefthook = LEFTHOOK_FILES.find((name) => there(at(name)));
  if (lefthook !== undefined) return { found: 'lefthook', file: at(lefthook) };
  return there(at(PRE_COMMIT_CONFIG)) ? { found: 'pre_commit_config', file: at(PRE_COMMIT_CONFIG) } : undefined;
}

/** Write a new file that can be run. False: the name is taken, and nothing was touched. */
function create(file: string, text: string): boolean {
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, 'wx', 0o755);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  try {
    fs.writeFileSync(descriptor, text);
    // git runs only a hook that can be run, whatever the umask took.
    fs.fchmodSync(descriptor, 0o755);
  } catch (error) {
    // Half a script could stop every commit.
    fs.rmSync(file, { force: true });
    throw error;
  } finally {
    fs.closeSync(descriptor);
  }
  return true;
}

/** Bring Atlas's own script up to `text`. False: the file is not Atlas's script alone, and it stays as it is. */
function renew(file: string, text: string): boolean {
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (found === undefined || !found.isFile() || found.size > OWN_MAX_BYTES) return false;
  const now = fs.readFileSync(file, 'utf8');
  if (!OWN.some((pattern) => pattern.test(now))) return false;
  if (now === text) {
    if ((found.mode & 0o100) === 0) fs.chmodSync(file, 0o755);
    return true;
  }
  // Written beside it and moved over it, so that a commit never runs half a script.
  const beside = `${file}.${randomUUID()}`;
  create(beside, text);
  try {
    fs.renameSync(beside, file);
  } finally {
    fs.rmSync(beside, { force: true });
  }
  return true;
}

/** Null: git could not say where its hooks are. */
async function install(repo: Resolved, paths: HookPaths): Promise<GitHookData | null> {
  const hooks = await repo.tree.hooksPath(repo.worktree);
  if (hooks === null) return null;
  const file = path.join(hooks.dir, HOOK);
  const standing = (found: HookFound, at: string): GitHookData => ({ installed: false, path: at, found, line: hookEntryFor(found, paths) });

  const manager = managerOf(repo.worktree);
  if (manager !== undefined) return standing(manager.found, manager.file);
  // A hooks folder that is a link may serve other repositories as well.
  const linked = fs.lstatSync(path.join(repo.identity.commonDir, 'hooks'), { throwIfNoEntry: false })?.isSymbolicLink() === true;
  if (hooks.configured || linked) return standing('hooks_path', file);

  fs.mkdirSync(hooks.dir, { recursive: true });
  const text = hookScript(paths);
  return create(file, text) || renew(file, text) ? { installed: true, path: file, line: SHARED_LINE } : standing('pre_commit', file);
}

const absolute = z.string().refine((value) => path.isAbsolute(value) && !value.includes('\0'), 'must be an absolute path');
const ARGS = z.strictObject({ repo: z.string().min(1).optional(), cwd: z.string().min(1).optional(), node: absolute, entry: absolute });

const failed = (message: string, subject?: string): Envelope => failEnvelope(ERROR_SCHEMA, [diagnostic('git_hook_failed', 'error', message, subject)]);

/** Answer one `git_hook_install` request. */
export async function gitHookRequest(request: Request, context: RequestContext, deps: GitHookDeps): Promise<Envelope> {
  // An agent never installs a hook, whatever the request carries. Checked before the arguments are read.
  if (context.origin !== 'cli') return errorEnvelope('not_permitted', FORBIDDEN);
  const parsed = ARGS.safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const { repo: named, cwd, node, entry } = parsed.data;
  return deps.held(async () => {
    const repo = await deps.resolve({ repo: named, cwd });
    if (repo === null) return errorEnvelope('not_a_repo', NOT_A_REPO);
    try {
      const data = await install(repo, { node, entry });
      return data === null ? failed(NO_HOOKS_PATH) : okEnvelope<GitHookData>(GIT_HOOK_SCHEMA, data);
    } catch (error) {
      return failed(NOT_WRITTEN, (error as NodeJS.ErrnoException).code);
    }
  });
}
