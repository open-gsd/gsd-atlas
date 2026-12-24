/**
 * The condition in front of the linter for a check an agent asked for (D-51; plan 05-31). ESLint's config files are code
 * that runs with the person's rights, and an agent may be able to edit files without running commands. So an `ask` runs
 * the linter only while every config file on the way from a checked file to the repository's root is the one of the last
 * commit: in HEAD, in the index and on the disk, byte for byte, the line ends aside. What can not be compared counts as
 * changed. The command line, the commit hook and CI are not held to this.
 *
 * What a committed config loads is not compared, and neither are the installed packages.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { LintPort } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';

/** The names ESLint looks for, in each folder; a test holds them against the installed ESLint. */
export const ESLINT_CONFIG_FILES = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'eslint.config.mts',
  'eslint.config.cts',
] as const;

/** The largest config file that is compared. A larger one counts as changed. */
const CONFIG_MAX_BYTES = 2 * 1024 * 1024;

/** `none`: a checked file has no config at all. `differs`: a config is not the committed one, or can not be compared. */
export type ConfigState = 'none' | 'committed' | 'differs';

export interface ConfigQuery {
  /** A tree of the worktree at `repoDir`. */
  readonly sourceTree: SourceTree;
  /** The canonical root of the worktree the linter runs in. */
  readonly repoDir: string;
  /** The files the linter would read, from the root, with `/`. */
  readonly files: readonly string[];
}

/** The folder of `file` and every folder above it, up to the root, which is `''`. */
function foldersOf(file: string): string[] {
  const parts = file.split('/').slice(0, -1);
  return parts.map((_, at) => parts.slice(0, parts.length - at).join('/')).concat('');
}

const within = (folder: string, name: string): string => (folder === '' ? name : `${folder}/${name}`);

/** What is on the disk under a config name. `other`: something that can not be compared byte for byte. */
async function onDisk(file: string): Promise<Buffer | 'absent' | 'other'> {
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > CONFIG_MAX_BYTES) return 'other';
    return await fs.promises.readFile(file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'absent' : 'other';
  }
}

/** The bytes with each CRLF as LF, one character for each byte. */
const lines = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1').replaceAll('\r\n', '\n');

/** What a commit or the index names: the blob of each file, and the paths that are no plain file. */
interface Listed {
  readonly files: ReadonlyMap<string, string>;
  readonly others: ReadonlySet<string>;
}

const subjects = (diagnostics: readonly { readonly subject?: string }[]): string[] =>
  diagnostics.flatMap(({ subject }) => (subject === undefined ? [] : [subject]));

async function committedFiles(tree: SourceTree, head: string | null): Promise<Listed> {
  if (head === null) return { files: new Map(), others: new Set() };
  const { entries, diagnostics } = await tree.listTree(head);
  return { files: new Map(entries.map(({ path: file, oid }) => [file, oid])), others: new Set(subjects(diagnostics)) };
}

async function stagedFiles(tree: SourceTree, repoDir: string): Promise<Listed> {
  const { entries, conflicted, diagnostics } = await tree.listStaged(repoDir);
  return { files: entries, others: new Set([...conflicted, ...subjects(diagnostics)]) };
}

async function compare({ sourceTree, repoDir, files }: ConfigQuery): Promise<ConfigState> {
  const head = await sourceTree.resolveCommit('HEAD');
  const [committed, staged] = await Promise.all([committedFiles(sourceTree, head), stagedFiles(sourceTree, repoDir)]);
  // By exact path, so that a file git ignores or does not track is seen.
  const paths = [...new Set(files.flatMap(foldersOf))].flatMap((folder) => ESLINT_CONFIG_FILES.map((name) => within(folder, name)));
  const disk = new Map(await Promise.all(paths.map(async (file) => [file, await onDisk(path.join(repoDir, file))] as const)));

  const present = (file: string): boolean =>
    [committed, staged].some((listed) => listed.files.has(file) || listed.others.has(file)) || disk.get(file) !== 'absent';
  const configured = (file: string): boolean => foldersOf(file).some((folder) => ESLINT_CONFIG_FILES.some((name) => present(within(folder, name))));
  // Looked at first: with no config at all the linter has nothing to run, whoever asks.
  if (!files.every(configured)) return 'none';
  if (head === null) return 'differs';

  const listedOtherwise = paths.some((file) => {
    const found = disk.get(file);
    if (found === 'other' || committed.others.has(file) || staged.others.has(file)) return true;
    const id = committed.files.get(file);
    return staged.files.get(file) !== id || (found === 'absent') !== (id === undefined);
  });
  if (listedOtherwise) return 'differs';

  const kept = paths.flatMap((file) => {
    const id = committed.files.get(file);
    return id === undefined ? [] : [{ file, id }];
  });
  const { blobs } = await sourceTree.readBlobs(
    kept.map(({ id }) => id),
    { maxBlobBytes: CONFIG_MAX_BYTES },
  );
  const equal = kept.every(({ file, id }) => {
    const blob = blobs.get(id);
    const found = disk.get(file);
    return blob !== undefined && blob !== null && typeof found === 'object' && lines(blob) === lines(found);
  });
  return equal ? 'committed' : 'differs';
}

/** Where the config files of `files` stand against the last commit. A comparison that fails says they differ. */
export async function eslintConfigState(query: ConfigQuery): Promise<ConfigState> {
  try {
    return await compare(query);
  } catch {
    return 'differs';
  }
}

export interface LinterDoor extends Omit<ConfigQuery, 'files'> {
  readonly askedThrough: 'ask' | 'command';
}

/**
 * `port` behind the condition. The comparison is made at each run, directly before it starts, so a caller that lets runs
 * wait for each other compares after its wait.
 */
export function guardLinterPort(port: LintPort, { askedThrough, sourceTree, repoDir }: LinterDoor): LintPort {
  return async (request) => {
    const state = await eslintConfigState({ sourceTree, repoDir, files: request.files.map((file) => file.path) });
    if (state === 'none') return { ok: false, reason: 'linter_config_error' };
    if (state === 'differs' && askedThrough === 'ask') return { ok: false, reason: 'linter_config_not_committed' };
    return port(request);
  };
}
