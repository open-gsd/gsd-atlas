/**
 * The Source Tree fake: derived from the same data description the contract suite realises as a real
 * repository, so it cannot drift from git's behaviour without the shared contract failing. Production-safe:
 * it imports no test runner and no test-kit, and is exported from the index.
 *
 * Blob ids are real git ids (sha1 over `blob <length>\0` plus the bytes), so a snapshot from the fake
 * equals a snapshot of the realised repository. `ignored` entries are exact repo-relative paths, or
 * directory prefixes ending in `/`; like git's own ignore rules they apply to untracked files only.
 *
 * The index exclusions (quick task 261021-re7) are evaluated with the small rule set of `fake-rules.ts`: the built-in
 * defaults, and the `.atlasignore` files found in the world's own files, vetted exactly as the real tree vets them
 * (size, text, link mode, a directory of that name). Syntax outside the subset makes the world fail to build.
 */
import { createHash } from 'node:crypto';
import { diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { SOURCE_TREE_CODES, SourceTreeError } from './types.ts';
import { isListableName, resolveMaxEntries, trimDirectory } from './list-directory.ts';
import { ATLASIGNORE_FILE, ATLASIGNORE_MAX_BYTES } from './default-excludes.ts';
import { exclusionNotes, hasAtlasignoreDirectory, isAtlasignorePath, isMalformedRuleText } from './atlasignore.ts';
import { defaultsExclude, ignoredByRuleFiles, parseRuleFile } from './fake-rules.ts';
import type { RuleFile } from './fake-rules.ts';
import { DEFAULT_READ_TEXT_BYTES } from './read-text.ts';
import { filterSourceSet, SOURCE_PEEK_BYTES } from './source-set.ts';
import type { PathAttributes, PeekResult } from './source-set.ts';
import type {
  DirectoryListing,
  DirectoryStatus,
  HashPathsResult,
  HooksPath,
  ListDirectoryOptions,
  ListTreeResult,
  ReadManyResult,
  ReadTextResult,
  SnapshotResult,
  SourceSetOptions,
  SourceSetResult,
  SourceTree,
  SourceTreeIdentity,
  SourceTreeWorld,
  StagedListing,
  TreeEntry,
  WorktreeInfo,
} from './types.ts';
import { assertReadArguments, assertRepoRelative, assertRevision, batchPathReason, escapesWorktree, isObjectId, unhashableReason } from './validate.ts';

/** The one worktree the fake has when the world describes none, and the root of its fake git directory. */
const FAKE_WORKTREE = '/fake';

/** The modification time every directory of the fake has: its world never changes, so neither does a directory. */
const FAKE_DIRECTORY_MTIME_MS = 1;

const encoder = new TextEncoder();

/** The members a view for a look keeps as they are: the real tree starts no git for them. */
const NEEDS_NO_GIT: ReadonlySet<string> = new Set(['during', 'readText', 'listDirectory']);

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function blobId(content: string): string {
  const body = Buffer.from(content);
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
}

/** A stable stand-in for the one commit: sha1 over the sorted committed entries. */
function commitId(committed: Readonly<Record<string, string>>): string {
  const h = createHash('sha1').update('fake commit\n');
  for (const rel of Object.keys(committed).sort(compareCodeUnits)) h.update(`${rel}\0${blobId(committed[rel] ?? '')}\n`);
  return h.digest('hex');
}

export function createFakeSourceTree(world: Partial<SourceTreeWorld> = {}): SourceTree {
  const committed = world.committed ?? {};
  const working = world.working ?? {};
  const ignored = world.ignored ?? [];
  const attributes = world.attributes ?? {};
  const isIgnored = (rel: string): boolean => ignored.some((entry) => (entry.endsWith('/') ? rel.startsWith(entry) : rel === entry));

  const committedPaths = Object.keys(committed);
  // The history, oldest first. A world with one commit keeps the id it always had; later commits chain onto their parent.
  const history = world.commits ?? [committed];
  const modes = world.modes ?? {};
  const hasCommits = Object.keys(history[0] ?? {}).length > 0 || history.length > 1;
  const commitIds: string[] = [];
  history.forEach((files, i) => {
    const own = commitId(files);
    const parent = commitIds[i - 1];
    commitIds.push(parent === undefined ? own : createHash('sha1').update(`${parent}\n${own}`).digest('hex'));
  });
  const rootCommit = hasCommits ? (commitIds[0] ?? null) : null;
  /** Every commit: the history first, at its own indexes, then the side branches. `parent` is an index into this list. */
  const all = history.map((files, i) => ({ id: commitIds[i] ?? '', files, parent: i === 0 ? null : i - 1 }));
  const heads = new Map<string, number>([['main', history.length - 1]]);
  for (const [name, branch] of Object.entries(world.branches ?? {})) {
    let parent = branch.from;
    for (const files of branch.commits) {
      const above = parent === null ? name : (all[parent]?.id ?? '');
      all.push({ id: createHash('sha1').update(`${above}\n${commitId(files)}`).digest('hex'), files, parent });
      parent = all.length - 1;
    }
    if (parent !== null) heads.set(name, parent);
  }
  const allBlobs = new Set(all.flatMap((commit) => Object.values(commit.files).map((content) => blobId(content))));
  const staged = world.staged ?? {};
  const stagedContents = Object.values(staged).filter((content) => content !== null);
  const committedBlobs = new Set([...committedPaths.map((rel) => blobId(committed[rel] ?? '')), ...allBlobs, ...stagedContents.map(blobId)]);
  /** Every blob the object database would hold, by id: each commit's files and what is staged. */
  const contentOf = new Map([...all.flatMap((commit) => Object.values(commit.files)), ...stagedContents].map((content) => [blobId(content), content]));
  /** The index in `all` that `rev` names (`HEAD`, `HEAD~N`, a branch or a full commit id), or null. */
  const commitIndex = (rev: string): number | null => {
    if (!hasCommits) return null;
    const last = history.length - 1;
    if (rev === 'HEAD') return last;
    const back = /^HEAD~([0-9]+)$/.exec(rev);
    if (back !== null) {
      const at = last - Number(back[1]);
      return at >= 0 ? at : null;
    }
    const branch = heads.get(rev);
    if (branch !== undefined) return branch;
    const at = all.findIndex((commit) => commit.id === rev);
    return at === -1 ? null : at;
  };
  const isLast = (index: number): boolean => index === history.length - 1;
  const notFound = (commit: string): SourceTreeError =>
    new SourceTreeError(SOURCE_TREE_CODES.commitNotFound, `commit ${commit.slice(0, 64)} is not available in this repository`);
  const storeId = createHash('sha256').update(`${rootCommit ?? ''}\nfake`).digest('hex').slice(0, 16);

  /** The working-tree content of `rel`: a string, or null when the file is not on disk. */
  const onDisk = (rel: string): string | null => {
    const edit = Object.hasOwn(working, rel) ? working[rel] : undefined;
    const content = edit === undefined ? committed[rel] : edit;
    return content ?? null;
  };
  /** True when some file on disk lives below `rel/`, i.e. `rel` is a directory (the real tree sees it with lstat). */
  const isDirectory = (rel: string): boolean => {
    const prefix = `${rel}/`;
    return [...new Set([...committedPaths, ...Object.keys(working)])].some((p) => p.startsWith(prefix) && onDisk(p) !== null);
  };

  // The index exclusions. `listed` is what the real tree's first-stage listings name: every committed path, and every
  // untracked file that is not gitignored and not removed by a default. The vetting reads the world's `.atlasignore` files.
  const isUntrackedFile = (rel: string): boolean => !Object.hasOwn(committed, rel) && typeof working[rel] === 'string';
  const listed = [...committedPaths, ...Object.keys(working).filter((rel) => isUntrackedFile(rel) && !isIgnored(rel) && !defaultsExclude(rel, 'all'))];
  const atlas = ((): { readonly unusable: boolean; readonly files: readonly RuleFile[] } => {
    const found: Array<{ readonly rel: string; readonly text: string }> = [];
    for (const rel of listed) {
      if (hasAtlasignoreDirectory(rel)) return { unusable: true, files: [] };
      if (!isAtlasignorePath(rel)) continue;
      const mode = modes[rel];
      if (mode === 'symlink' || mode === 'gitlink') return { unusable: true, files: [] };
      const text = onDisk(rel);
      if (text !== null) found.push({ rel, text });
    }
    const bytes = found.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
    if (bytes > ATLASIGNORE_MAX_BYTES || found.some((file) => isMalformedRuleText(file.text))) return { unusable: true, files: [] };
    return {
      unusable: false,
      files: found.map(({ rel, text }) => parseRuleFile(text, rel === ATLASIGNORE_FILE ? '' : rel.slice(0, -(ATLASIGNORE_FILE.length + 1)))),
    };
  })();
  const atlasignoreHides = (rel: string): boolean => atlas.files.length > 0 && ignoredByRuleFiles(atlas.files, rel);

  const tree: SourceTree = {
    // The fake starts no process, so what is left of the rule is that nothing is answered once the look is over.
    during: ({ signal }) =>
      Object.fromEntries(
        Object.entries(tree).map(([name, method]) => [
          name,
          NEEDS_NO_GIT.has(name)
            ? method
            : (...args: unknown[]) =>
                signal.aborted
                  ? Promise.reject(new SourceTreeError('git_failed', 'the look at the working tree is over'))
                  : (method as (...given: unknown[]) => unknown)(...args),
        ]),
      ) as unknown as SourceTree,

    worktrees(): Promise<readonly WorktreeInfo[]> {
      return Promise.resolve(
        world.worktrees ?? [{ path: FAKE_WORKTREE, head: rootCommit, branch: 'main', detached: false, bare: false, locked: false, prunable: false }],
      );
    },

    readText(_worktree: string, relPath: string, options?: { readonly maxBytes?: number }): Promise<ReadTextResult> {
      if (escapesWorktree(relPath)) return Promise.resolve({ kind: 'escape' });
      const content = onDisk(relPath);
      if (content === null) return Promise.resolve({ kind: isDirectory(relPath) ? 'not_file' : 'missing' });
      if (Buffer.byteLength(content) > (options?.maxBytes ?? DEFAULT_READ_TEXT_BYTES)) return Promise.resolve({ kind: 'too_large' });
      return Promise.resolve({ kind: 'ok', text: content });
    },

    // async so that an invalid cap rejects, exactly as the real tree's listing does.
    async listDirectory(_worktree: string, dir: string, options?: ListDirectoryOptions): Promise<DirectoryListing> {
      const cap = resolveMaxEntries(options);
      const none = (status: DirectoryStatus): DirectoryListing => ({ status, names: [], mtimeMs: 0, truncated: false });
      if (escapesWorktree(dir)) return none('escape');
      const rel = trimDirectory(dir);
      if (rel === null) return none('escape');
      if (onDisk(rel) !== null) return none('not_directory');
      const prefix = `${rel}/`;
      let any = false;
      const names: string[] = [];
      for (const filePath of new Set([...committedPaths, ...Object.keys(working)])) {
        if (!filePath.startsWith(prefix) || onDisk(filePath) === null) continue;
        any = true;
        const rest = filePath.slice(prefix.length);
        if (!rest.includes('/') && isListableName(rest)) names.push(rest);
      }
      if (!any) return none('missing');
      if (options?.ifMtimeMs === FAKE_DIRECTORY_MTIME_MS) {
        return { status: 'ok', names: [], mtimeMs: FAKE_DIRECTORY_MTIME_MS, truncated: false, unchanged: true };
      }
      names.sort(compareCodeUnits);
      return { status: 'ok', names: names.slice(0, cap), mtimeMs: FAKE_DIRECTORY_MTIME_MS, truncated: names.length > cap };
    },

    hashPaths(_worktree: string, paths: readonly string[]): Promise<HashPathsResult> {
      const diagnostics: Diagnostic[] = [];
      const files = new Map<string, string>();
      // Vets exactly as the real tree does, in the same order: name rules, then what is on disk. Like the real
      // tree it hashes what it is asked to, so an ignored file that exists is hashed too.
      for (const rel of [...new Set(paths)].sort(compareCodeUnits)) {
        const reason = unhashableReason(rel);
        if (reason !== null) {
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.unhashablePath, 'warning', reason, rel));
          continue;
        }
        const content = onDisk(rel);
        if (content === null) {
          if (isDirectory(rel)) {
            diagnostics.push(diagnostic(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a directory is not hashed as a file', rel));
          } else {
            diagnostics.push(diagnostic(SOURCE_TREE_CODES.missingOnDisk, 'info', 'git lists this path but it is not on disk (deleted or sparse)', rel));
          }
          continue;
        }
        files.set(rel, blobId(content));
      }
      return Promise.resolve({ files, diagnostics });
    },

    pathAttributes(_worktree: string, paths: readonly string[]): Promise<ReadonlyMap<string, PathAttributes>> {
      // Vets exactly as hashPaths does (name rules, then what is on disk) and answers an entry for each path it
      // would ask git about, as the real tree's single check-attr run does.
      const found = new Map<string, PathAttributes>();
      for (const rel of [...new Set(paths)].sort(compareCodeUnits)) {
        if (unhashableReason(rel) !== null || onDisk(rel) === null) continue;
        found.set(rel, { generated: attributes[rel]?.generated === true, vendored: attributes[rel]?.vendored === true });
      }
      return Promise.resolve(found);
    },

    // async so that invalid arguments reject, exactly as the real tree's does.
    async unignoredPaths(_worktree: string, paths: readonly string[]): Promise<ReadonlySet<string>> {
      assertRepoRelative(paths);
      const found = new Set<string>();
      for (const rel of new Set(paths)) {
        // Tracked paths are listed whatever the ignore rules say (and whether or not the file is still on disk, as
        // `--cached` does), less what a tracked default or `.atlasignore` removes; untracked ones only when they exist
        // and no rule, default or `.atlasignore` removes them.
        if (Object.hasOwn(committed, rel)) {
          if (!defaultsExclude(rel, 'tracked') && !atlasignoreHides(rel)) found.add(rel);
          continue;
        }
        const edit = Object.hasOwn(working, rel) ? working[rel] : undefined;
        if (typeof edit === 'string' && !isIgnored(rel) && !defaultsExclude(rel, 'all') && !atlasignoreHides(rel)) found.add(rel);
      }
      return found;
    },

    sourceSet(_worktree: string, files: ReadonlyMap<string, string>, options: SourceSetOptions): Promise<SourceSetResult> {
      return filterSourceSet({
        files,
        options,
        checkAttr: (paths) =>
          Promise.resolve(
            new Map(paths.map((rel): [string, PathAttributes] => [
              rel,
              { generated: attributes[rel]?.generated === true, vendored: attributes[rel]?.vendored === true },
            ])),
          ),
        peek: (rel): Promise<PeekResult> => {
          const content = onDisk(rel);
          if (content === null) return Promise.resolve({ kind: isDirectory(rel) ? 'dir' : 'missing' });
          const bytes = Buffer.from(content);
          return Promise.resolve({ kind: 'ok', size: bytes.length, head: bytes.subarray(0, SOURCE_PEEK_BYTES) });
        },
      });
    },

    snapshot(): Promise<SnapshotResult> {
      const diagnostics: Diagnostic[] = [];
      const paths = new Set([...committedPaths, ...Object.keys(working)]);
      const files = new Map<string, string>();
      let byDefaults = 0;
      let byAtlasignore = 0;
      for (const rel of [...paths].sort(compareCodeUnits)) {
        const tracked = Object.hasOwn(committed, rel);
        const edit = Object.hasOwn(working, rel) ? working[rel] : undefined;
        const content = edit === undefined ? committed[rel] : edit;
        // Like the real tree, a tracked path is removed by a tracked default or by `.atlasignore` before anything looks at
        // the disk; an untracked file only when it exists, git does not ignore it, and a default or the file removes it.
        if (tracked) {
          if (defaultsExclude(rel, 'tracked')) {
            byDefaults += 1;
            continue;
          }
          if (atlasignoreHides(rel)) {
            byAtlasignore += 1;
            continue;
          }
        }
        if (content === null || content === undefined) {
          if (tracked) {
            diagnostics.push(diagnostic(SOURCE_TREE_CODES.missingOnDisk, 'info', 'git lists this path but it is not on disk (deleted or sparse)', rel));
          }
          continue;
        }
        if (!tracked) {
          if (isIgnored(rel)) continue;
          if (defaultsExclude(rel, 'all')) {
            byDefaults += 1;
            continue;
          }
          if (atlasignoreHides(rel)) {
            byAtlasignore += 1;
            continue;
          }
        }
        files.set(rel, blobId(content));
      }
      const excluded = { byDefaults, byAtlasignore };
      diagnostics.push(...exclusionNotes(excluded, atlas.unusable));
      return Promise.resolve({ files, diagnostics, excluded });
    },

    hasObject(hash: string): Promise<boolean> {
      return Promise.resolve(isObjectId(hash) && (committedBlobs.has(hash) || all.some((commit) => commit.id === hash)));
    },

    async hasObjects(hashes: readonly string[]): Promise<ReadonlySet<string>> {
      const held = new Set<string>();
      for (const hash of hashes) if (await tree.hasObject(hash)) held.add(hash);
      return held;
    },

    // async so that invalid arguments reject, exactly as the real tree's read does.
    async read(commit: string, relPath: string, options?: { readonly maxBytes?: number }): Promise<Uint8Array | null> {
      assertReadArguments(commit, relPath);
      const cap = options?.maxBytes ?? DEFAULT_READ_TEXT_BYTES;
      if (!Number.isSafeInteger(cap) || cap < 0) {
        throw new SourceTreeError('invalid_argument', `maxBytes must be a non-negative integer, got ${String(cap)}`);
      }
      const index = commitIndex(commit);
      const files = index === null ? undefined : all[index]?.files;
      if (files === undefined || !Object.hasOwn(files, relPath)) return null;
      const bytes = encoder.encode(files[relPath] ?? '');
      if (bytes.length > cap) {
        throw new SourceTreeError(SOURCE_TREE_CODES.sourceTooLarge, `the blob is over the ${String(cap)}-byte read cap`);
      }
      return bytes;
    },

    async resolveCommit(rev: string): Promise<string | null> {
      assertRevision(rev);
      const index = commitIndex(rev);
      return index === null ? null : (all[index]?.id ?? null);
    },

    // async so that invalid arguments reject, exactly as the real tree's does.
    async mergeBase(a: string, b: string): Promise<string | null> {
      if (!isObjectId(a) || !isObjectId(b)) throw new SourceTreeError('invalid_argument', 'a merge base is asked of two full commit ids');
      /** The commit and its ancestors, nearest first. */
      const line = (id: string): string[] => {
        const ids: string[] = [];
        let at: number | null = all.findIndex((commit) => commit.id === id);
        if (at === -1) throw new SourceTreeError('git_failed', 'git merge-base failed: not a commit of this repository');
        while (at !== null) {
          const commit: (typeof all)[number] | undefined = all[at];
          ids.push(commit?.id ?? '');
          at = commit?.parent ?? null;
        }
        return ids;
      };
      const ofA = new Set(line(a));
      return line(b).find((id) => ofA.has(id)) ?? null;
    },

    async listTree(commit: string): Promise<ListTreeResult> {
      assertReadArguments(commit, 'x');
      const index = commitIndex(commit);
      const files = index === null ? undefined : all[index]?.files;
      if (index === null || files === undefined) throw notFound(commit);
      const entries: TreeEntry[] = [];
      const diagnostics: Diagnostic[] = [];
      for (const rel of Object.keys(files).sort(compareCodeUnits)) {
        const mode = isLast(index) ? modes[rel] : undefined;
        if (mode === 'symlink') {
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.symlinkSkipped, 'info', 'a symbolic link is never followed', rel));
        } else if (mode === 'gitlink') {
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a submodule entry is not read as a file', rel));
        } else {
          entries.push({ path: rel, mode: mode === 'executable' ? '100755' : '100644', type: 'blob', oid: blobId(files[rel] ?? '') });
        }
      }
      return { entries, diagnostics };
    },

    async readMany(commit: string, paths: readonly string[], options?: { readonly maxBlobBytes?: number }): Promise<ReadManyResult> {
      assertReadArguments(commit, 'x');
      const cap = options?.maxBlobBytes ?? DEFAULT_READ_TEXT_BYTES;
      const blobs = new Map<string, Uint8Array | null>();
      const diagnostics: Diagnostic[] = [];
      const asked: string[] = [];
      for (const rel of new Set(paths)) {
        const reason = batchPathReason(rel);
        if (reason === null) {
          asked.push(rel);
        } else {
          blobs.set(rel, null);
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.unhashablePath, 'warning', reason, rel));
        }
      }
      if (asked.length === 0) return { blobs, diagnostics };
      const index = commitIndex(commit);
      const files = index === null ? undefined : all[index]?.files;
      if (index === null || files === undefined) throw notFound(commit);
      for (const rel of asked) {
        const mode = isLast(index) ? modes[rel] : undefined;
        if (!Object.hasOwn(files, rel) || mode === 'gitlink') {
          blobs.set(rel, null);
          continue;
        }
        const bytes = encoder.encode(files[rel] ?? '');
        if (bytes.length > cap) {
          blobs.set(rel, null);
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.sourceTooLarge, 'info', `the blob is ${String(bytes.length)} bytes, over the ${String(cap)}-byte cap`, rel));
        } else {
          blobs.set(rel, bytes);
        }
      }
      return { blobs, diagnostics };
    },

    listStaged(): Promise<StagedListing> {
      // The index is the last commit with `staged` on top; a fake has no unresolved merge and no second index.
      const index = new Map(Object.entries(history[history.length - 1] ?? {}));
      for (const [rel, content] of Object.entries(staged)) {
        if (content === null) index.delete(rel);
        else index.set(rel, content);
      }
      const entries: Array<[string, string]> = [];
      const diagnostics: Diagnostic[] = [];
      for (const rel of [...index.keys()].sort(compareCodeUnits)) {
        const mode = modes[rel];
        if (mode === 'symlink') {
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.symlinkSkipped, 'info', 'a symbolic link is never followed', rel));
        } else if (mode === 'gitlink') {
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a submodule entry is not read as a file', rel));
        } else {
          entries.push([rel, blobId(index.get(rel) ?? '')]);
        }
      }
      return Promise.resolve({ entries: new Map(entries), conflicted: [], diagnostics });
    },

    async readBlobs(ids: readonly string[], options?: { readonly maxBlobBytes?: number }): Promise<ReadManyResult> {
      for (const id of ids) {
        if (!isObjectId(id)) throw new SourceTreeError('invalid_argument', 'a blob id must be 40 or 64 lowercase hex characters');
      }
      const cap = options?.maxBlobBytes ?? DEFAULT_READ_TEXT_BYTES;
      const blobs = new Map<string, Uint8Array | null>();
      const diagnostics: Diagnostic[] = [];
      for (const id of new Set(ids)) {
        const content = contentOf.get(id);
        const bytes = content === undefined ? null : encoder.encode(content);
        if (bytes !== null && bytes.length > cap) {
          blobs.set(id, null);
          diagnostics.push(diagnostic(SOURCE_TREE_CODES.sourceTooLarge, 'info', `the blob is ${String(bytes.length)} bytes, over the ${String(cap)}-byte cap`, id));
        } else {
          blobs.set(id, bytes);
        }
      }
      return { blobs, diagnostics };
    },

    hooksPath(): Promise<HooksPath | null> {
      return Promise.resolve({ dir: `${FAKE_WORKTREE}/.git/hooks`, configured: false });
    },

    identity(): Promise<SourceTreeIdentity> {
      return Promise.resolve({ rootCommit, storeId, commonDir: `${FAKE_WORKTREE}/.git` });
    },
  };
  return tree;
}
