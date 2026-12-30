/**
 * The shared Source Tree contract suite (D-10). Test code: only `source-tree.test.ts` imports it, as
 * `./contract.ts`, and `index.ts` never exports it. It runs against the fake and against the real
 * implementation on a realised temporary git repository, from one data description of the repository.
 *
 * The expectations are computed here from the world with an independent sha1 oracle, never by asking an
 * implementation what it would say.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import type { IndexDefaultExclude } from './default-excludes.ts';
import type { SourceTree, SourceTreeWorld } from './types.ts';

// Loaded dynamically so that, while the feature is missing, the cases that need the constant fail on their own
// instead of taking the whole shared suite down with an import error (the red phase of quick task 261021-re7).
const defaultsModule = await import('./default-excludes.ts').catch(() => null);
const DEFAULT_ENTRIES: readonly IndexDefaultExclude[] = defaultsModule?.INDEX_DEFAULT_EXCLUDES ?? [];
const ATLASIGNORE_CAP: number = defaultsModule?.ATLASIGNORE_MAX_BYTES ?? 64 * 1024;

export interface SourceTreeHarness {
  readonly tree: SourceTree;
  /** The directory to pass to `snapshot` (any string for the fake). */
  readonly worktree: string;
  cleanup(): void | Promise<void>;
}

/** Builds an implementation over the given repository description. */
export type MakeSourceTree = (world: SourceTreeWorld) => Promise<SourceTreeHarness>;

const blobId = (content: string): string => {
  const body = Buffer.from(content);
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
};

const byPath = ([a]: readonly [string, string], [b]: readonly [string, string]): number => (a < b ? -1 : a > b ? 1 : 0);

export const CONTRACT_WORLD: SourceTreeWorld = {
  committed: {
    'a.txt': 'alpha\n',
    'dir/b.ts': 'export const b = 1;\n',
    'sp ace.txt': 'space\n',
    'keep/deleted.txt': 'gone soon\n',
  },
  working: {
    'a.txt': 'alpha edited\n',
    'new.txt': 'brand new\n',
    'deep/er/c.txt': 'nested untracked\n',
    'keep/deleted.txt': null,
    'build/out.js': 'ignored output\n',
    'secret.log': 'ignored file\n',
  },
  ignored: ['build/', 'secret.log'],
};

/** Options every sourceSet case passes: two claimed extensions and a 10,000-byte cap. */
export const SOURCE_SET_OPTIONS = { extensions: ['.ts', '.cjs'], maxBytes: 10000 } as const;

/**
 * A world for the source-set cases: claimed and unclaimed extensions, linguist attributes (set and explicitly
 * unset), a binary, a Git LFS pointer, a file over the byte cap, a NUL byte only after the first 8 KB, a file
 * deleted after listing and an ignored secret that must never surface.
 */
export const SOURCE_SET_WORLD: SourceTreeWorld = {
  committed: {
    'src/a.ts': 'export const a = 1;\n',
    'src/Upper.TS': 'export const upper = 1;\n',
    'lib/b.cjs': 'module.exports = 1;\n',
    'README.md': '# readme\n',
    'notes.txt': 'notes\n',
    'gen/out.ts': 'export const generated = 1;\n',
    'gen/unset.ts': 'export const kept = 1;\n',
    'third_party/v.ts': 'export const vendored = 1;\n',
    'bin/blob.ts': 'MZ\0\0binary payload\n',
    'lfs/pointer.ts': `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 12345\n`,
    'big/huge.ts': `${'y'.repeat(20000)}\n`,
    // Not named `nul.ts`: NUL is a reserved device name on Windows, where git cannot add such a file (found by plan 02-26).
    'late/nulbyte.ts': `${'x'.repeat(9000)}\0\n`,
    'gone/deleted.ts': 'export const gone = 1;\n',
  },
  working: {
    'gone/deleted.ts': null,
    'config/secrets.ts': 'export const token = "never indexed";\n',
  },
  ignored: ['config/secrets.ts'],
  attributes: {
    'gen/out.ts': { generated: true },
    'gen/unset.ts': { generated: false },
    'third_party/v.ts': { vendored: true },
  },
};

/** A world for the readText cases: a BOM with CRLF endings, a file of exactly 100 bytes, a directory and non-ASCII names. */
export const READ_TEXT_WORLD: SourceTreeWorld = {
  committed: {
    'bom.txt': '﻿hello\r\nworld\r\n',
    'hundred.txt': 'z'.repeat(100),
    'dir/inner.txt': 'inner\n',
    'café dir/ü file.txt': 'unicode\n',
  },
  working: { 'untracked.txt': 'not committed\n' },
  ignored: [],
};

/**
 * A world for the listDirectory cases (plan 03-28): regular files in a directory, a subdirectory, a name that starts with a
 * dash, names that differ only in case so the code-unit order shows, and an untracked file.
 */
export const LIST_DIRECTORY_WORLD: SourceTreeWorld = {
  committed: {
    'docs/adr/0001-first.md': '# one\n',
    'docs/adr/2-second.md': '# two\n',
    'docs/adr/README.md': 'readme\n',
    'docs/adr/a-lower.md': 'lower\n',
    'docs/adr/-dash.md': 'dash\n',
    'docs/adr/sub/inner.md': 'inner\n',
    'notes.txt': 'notes\n',
  },
  working: { 'docs/adr/untracked.md': 'not committed\n' },
  ignored: [],
};

/** The first commit of {@link HISTORY_WORLD}: a CRLF file, a binary file with NUL, a deleted-later file. */
export const HISTORY_FIRST: Readonly<Record<string, string>> = {
  'a.ts': 'export const a = 1;\n',
  'old.ts': 'export const old = 1;\n',
  'dir/c.ts': 'export const c = 1;\n',
  'crlf.ts': 'one\r\ntwo\r\n',
  'bin/blob.dat': 'MZ\0\0binary payload\n',
  'big.ts': `${'y'.repeat(300)}\n`,
  'sp ace/é.ts': 'export const spaced = 1;\n',
};

/** The second (HEAD) commit: `a.ts` edited, `old.ts` deleted, a link, an executable and a submodule added. */
export const HISTORY_SECOND: Readonly<Record<string, string>> = {
  'a.ts': 'export const a = 2;\n',
  'dir/c.ts': 'export const c = 1;\n',
  'crlf.ts': 'one\r\ntwo\r\n',
  'bin/blob.dat': 'MZ\0\0binary payload\n',
  'big.ts': `${'y'.repeat(300)}\n`,
  'sp ace/é.ts': 'export const spaced = 1;\n',
  'link.ts': 'a.ts',
  'tool.sh': '#!/bin/sh\necho tool\n',
  'vendor/sub': '',
};

/**
 * A world with two commits whose working tree differs from both, for the history reads (STO-09): `listTree` and
 * `readMany` must follow the commit and never the working tree.
 */
export const HISTORY_WORLD: SourceTreeWorld = {
  committed: HISTORY_SECOND,
  working: { 'a.ts': 'export const a = "working tree edit";\n', 'untracked.ts': 'export const u = 1;\n' },
  ignored: [],
  commits: [HISTORY_FIRST, HISTORY_SECOND],
  modes: { 'link.ts': 'symlink', 'tool.sh': 'executable', 'vendor/sub': 'gitlink' },
};

/**
 * A world whose index differs from the commit and from the working tree, for the staged reads: a change with a BOM and
 * CRLF, a deletion, a rename and a name git would quote. The working tree holds other text for the changed file.
 */
export const STAGED_WORLD: SourceTreeWorld = {
  committed: {
    'kept.ts': 'export const kept = 1;\n',
    'changed.ts': 'export const before = 1;\n',
    'deleted.ts': 'export const deleted = 1;\n',
    'old-name.ts': 'export const renamed = 1;\n',
  },
  working: { 'changed.ts': 'export const workingTree = 1;\n', 'untracked.ts': 'export const u = 1;\n' },
  ignored: [],
  staged: {
    'changed.ts': '\uFEFFexport const staged = 1;\r\nexport const more = 2;\r\n',
    'deleted.ts': null,
    'old-name.ts': null,
    'dir/new-name.ts': 'export const renamed = 1;\n',
    'sp ace "quoted" é.ts': 'export const odd = 1;\n',
  },
};

/** The index of {@link STAGED_WORLD}, written out by hand and sorted by code unit. */
const STAGED_PATHS = ['changed.ts', 'dir/new-name.ts', 'kept.ts', 'sp ace "quoted" é.ts'];

/** The content the index of {@link STAGED_WORLD} holds for `rel`. */
const stagedContent = (rel: string): string => STAGED_WORLD.staged?.[rel] ?? STAGED_WORLD.committed[rel] ?? '';

/** A history where `main` and `topic` both got commits after they split, and a branch that shares no commit with them. */
export const BRANCH_WORLD: SourceTreeWorld = {
  committed: { 'a.ts': 'main 2\n' },
  working: {},
  ignored: [],
  commits: [{ 'a.ts': 'root\n' }, { 'a.ts': 'main 1\n' }, { 'a.ts': 'main 2\n' }],
  branches: {
    topic: { from: 1, commits: [{ 'a.ts': 'topic 1\n' }, { 'a.ts': 'topic 2\n' }] },
    unrelated: { from: null, commits: [{ 'b.ts': 'unrelated\n' }] },
  },
};

/**
 * A history for the timeline: a line changed, the file renamed with its content as it was, then a line added above. The
 * real harness commits these with the messages `initial`, `commit 2`, `commit 3` and `commit 4`, and the fake says the same.
 */
export const TIMELINE_WORLD: SourceTreeWorld = {
  committed: { 'new.ts': 'zero\none\nTWO\nthree\n', 'other.ts': 'other, edited\n' },
  working: {},
  ignored: [],
  commits: [
    { 'old.ts': 'one\ntwo\nthree\n', 'other.ts': 'other\n' },
    { 'old.ts': 'one\nTWO\nthree\n', 'other.ts': 'other\n' },
    { 'new.ts': 'one\nTWO\nthree\n', 'other.ts': 'other\n' },
    { 'new.ts': 'zero\none\nTWO\nthree\n', 'other.ts': 'other, edited\n' },
  ],
};

/** A file of ten lines, so that git finds a copy of it with one line changed. */
const TEMPLATE = Array.from({ length: 10 }, (_, n) => `template line ${String(n)}\n`).join('');
const FROM_TEMPLATE = TEMPLATE.replace('line 4', 'line four');

/** `b.ts` begins as a nearly equal copy of `a.ts`, which stays, `c.ts` as an equal one; then `b.ts` is moved. */
export const COPY_WORLD: SourceTreeWorld = {
  committed: { 'a.ts': TEMPLATE, 'c.ts': TEMPLATE, 'moved.ts': FROM_TEMPLATE },
  working: {},
  ignored: [],
  commits: [
    { 'a.ts': TEMPLATE },
    { 'a.ts': TEMPLATE, 'b.ts': FROM_TEMPLATE },
    { 'a.ts': TEMPLATE, 'b.ts': FROM_TEMPLATE, 'c.ts': TEMPLATE },
    { 'a.ts': TEMPLATE, 'c.ts': TEMPLATE, 'moved.ts': FROM_TEMPLATE },
  ],
};

/** The date every commit of a realised world has; a fake commit says it has the same. */
const COMMIT_INSTANT = Date.parse('2026-01-01T00:00:00Z');

/** The full ids of the named revisions, each of which must exist. */
async function idsOfRevisions(tree: SourceTree, revisions: readonly string[]): Promise<string[]> {
  const ids = await Promise.all(revisions.map((rev) => tree.resolveCommit(rev)));
  return ids.map((id, i) => {
    assert.ok(id !== null, revisions[i]);
    return id;
  });
}

/** What a snapshot of {@link CONTRACT_WORLD} must be, derived from the world alone. */
function expectedFiles(world: SourceTreeWorld): Array<[string, string]> {
  const isIgnored = (rel: string): boolean => world.ignored.some((e) => (e.endsWith('/') ? rel.startsWith(e) : rel === e));
  const out = new Map<string, string>();
  for (const [rel, content] of Object.entries(world.committed)) out.set(rel, content);
  for (const [rel, content] of Object.entries(world.working)) {
    if (content === null) out.delete(rel);
    else if (Object.hasOwn(world.committed, rel) || !isIgnored(rel)) out.set(rel, content);
  }
  return [...out].map(([rel, content]): [string, string] => [rel, blobId(content)]).sort(byPath);
}

// ---------------------------------------------------------------------------------------------------------------
// Index exclusions (quick task 261021-re7): the built-in defaults and the repo-level `.atlasignore`.
// ---------------------------------------------------------------------------------------------------------------

/** Paths built from one default entry: what it removes and what it must leave alone. */
export interface DefaultSamples {
  readonly entry: IndexDefaultExclude;
  /** Untracked paths the entry removes. */
  readonly untracked: readonly string[];
  /** Tracked paths under the entry: removed only when `entry.appliesToTracked`. */
  readonly tracked: readonly string[];
  /** Untracked paths the entry must keep (a look-alike name, a file named like the directory, a nested anchored path). */
  readonly keptUntracked: readonly string[];
  /** Tracked paths the entry must keep. */
  readonly keptTracked: readonly string[];
}

/**
 * Sample paths for one default entry, derived from its pattern only: `name/` (any depth, directories only), `a/b/`
 * (anchored at the root), `*.ext/` (a directory glob) and `*.ext` (a file glob).
 */
export function defaultSamples(entry: IndexDefaultExclude): DefaultSamples {
  const pattern = entry.pattern;
  if (pattern.endsWith('/')) {
    const name = pattern.slice(0, -1);
    const concrete = name.startsWith('*') ? `sample${name.slice(1)}` : name;
    const anchored = concrete.includes('/');
    return {
      entry,
      untracked: anchored ? [`${concrete}/u.ts`] : [`${concrete}/u.ts`, `pkg/${concrete}/u.ts`],
      tracked: anchored ? [`${concrete}/t.ts`] : [`${concrete}/t.ts`, `pkg/${concrete}/t.ts`],
      keptUntracked: anchored ? [`pkg/${concrete}/u.ts`] : [`${concrete}-not/u.ts`, `plain/${concrete}`],
      keptTracked: anchored ? [`pkg/${concrete}/t.ts`] : [`${concrete}-not/t.ts`],
    };
  }
  const suffix = pattern.slice(1);
  return {
    entry,
    untracked: [`u-sample${suffix}`, `pkg/u-sample${suffix}`],
    tracked: [`t-sample${suffix}`, `pkg/t-sample${suffix}`],
    keptUntracked: [`u-sample${suffix}.keep`],
    keptTracked: [`t-sample${suffix}.keep`],
  };
}

/** Every default as data: tracked and untracked samples of every entry, controls, and an untracked control file. */
function defaultsWorld(extraCommitted: Readonly<Record<string, string>> = {}): SourceTreeWorld {
  const committed: Record<string, string> = { 'keep.ts': 'export const keep = 1;\n', ...extraCommitted };
  const working: Record<string, string | null> = { 'docs/keep.md': '# kept\n' };
  for (const entry of DEFAULT_ENTRIES) {
    const s = defaultSamples(entry);
    for (const rel of [...s.tracked, ...s.keptTracked]) committed[rel] = `tracked ${rel}\n`;
    for (const rel of [...s.untracked, ...s.keptUntracked]) working[rel] = `untracked ${rel}\n`;
  }
  return { committed, working, ignored: [] };
}

/** What a snapshot of {@link defaultsWorld} must hold, from the entries alone (independent of any matcher). */
function defaultsExpectation(): { readonly visible: string[]; readonly removedUntracked: string[]; readonly removedTracked: string[] } {
  const visible = ['keep.ts', 'docs/keep.md'];
  const removedUntracked: string[] = [];
  const removedTracked: string[] = [];
  for (const entry of DEFAULT_ENTRIES) {
    const s = defaultSamples(entry);
    visible.push(...s.keptTracked, ...s.keptUntracked);
    removedUntracked.push(...s.untracked);
    if (entry.appliesToTracked) removedTracked.push(...s.tracked);
    else visible.push(...s.tracked);
  }
  return { visible: visible.sort(), removedUntracked, removedTracked };
}

const NOTE_CODES = ['index_excluded_by_defaults', 'index_excluded_by_atlasignore', 'atlasignore_unusable'];
const notesOf = (diagnostics: ReadonlyArray<{ code: string; subject?: string; severity: string; message: string }>) =>
  diagnostics.filter((d) => NOTE_CODES.includes(d.code));

/** `first` followed by a comment line so that the whole text is exactly `bytes` ASCII bytes. */
function paddedRules(first: string, bytes: number): string {
  const head = `${first}\n`;
  return `${head}${'#'.repeat(bytes - head.length - 1)}\n`;
}

/**
 * A world for the `.atlasignore` cases within the subset both implementations evaluate: a root file with a directory rule,
 * a glob, a negation, an anchored rule and a negated default; a nested file with a name rule, an anchored rule and a negation
 * that overrides the root; tracked and untracked files on both sides of every rule; a gitignored file and directory that a
 * negation must not re-include; a default directory; and a tracked directory the untracked-only `dist/` entry leaves alone.
 */
const ATLAS_WORLD: SourceTreeWorld = {
  committed: {
    '.atlasignore': [
      '# generated documentation and snapshots',
      'docs/generated/',
      '*.snap',
      '!keep.snap',
      '/root-only.txt',
      'scratch.tmp',
      '!node_modules/',
      '!dist/',
      '!secret.log',
      '!ignored-dir/',
      '',
    ].join('\n'),
    'sub/.atlasignore': 'local.txt\n/anchored-in-sub.txt\n!a.snap\n',
    'src/a.ts': 'export const a = 1;\n',
    'docs/guide.md': '# guide\n',
    'docs/generated/api.md': '# generated\n',
    'a.snap': 'snapshot\n',
    'keep.snap': 'kept snapshot\n',
    'root-only.txt': 'root only\n',
    'sub/root-only.txt': 'not at the root\n',
    'scratch.tmp': 'scratch\n',
    'sub/local.txt': 'local\n',
    'sub/deeper/local.txt': 'local deeper\n',
    'sub/anchored-in-sub.txt': 'anchored\n',
    'sub/other/anchored-in-sub.txt': 'not anchored here\n',
    'sub/a.snap': 're-included by the nested negation\n',
    'dist/built.js': 'tracked output\n',
  },
  working: {
    'docs/generated/new.md': 'untracked generated\n',
    'new.snap': 'untracked snapshot\n',
    'fresh.ts': 'export const fresh = 1;\n',
    'lib/root-only.txt': 'not at the root\n',
    'tmp/scratch.tmp': 'untracked scratch\n',
    'sub/deeper/new/local.txt': 'untracked local\n',
    'sub/new.snap': 'the nested negation names a.snap only\n',
    'node_modules/pkg/i.js': 'installed\n',
    'secret.log': 'gitignored\n',
    'ignored-dir/x.ts': 'gitignored directory\n',
  },
  ignored: ['secret.log', 'ignored-dir/'],
};

/** The snapshot keys of {@link ATLAS_WORLD}, written out by hand. */
const ATLAS_VISIBLE = [
  '.atlasignore',
  'dist/built.js',
  'docs/guide.md',
  'fresh.ts',
  'keep.snap',
  'lib/root-only.txt',
  'src/a.ts',
  'sub/.atlasignore',
  'sub/a.snap',
  'sub/other/anchored-in-sub.txt',
  'sub/root-only.txt',
];
const ATLAS_BY_ATLASIGNORE_TRACKED = [
  'a.snap',
  'docs/generated/api.md',
  'root-only.txt',
  'scratch.tmp',
  'sub/anchored-in-sub.txt',
  'sub/deeper/local.txt',
  'sub/local.txt',
];
const ATLAS_BY_ATLASIGNORE_UNTRACKED = [
  'docs/generated/new.md',
  'new.snap',
  'sub/deeper/new/local.txt',
  'sub/new.snap',
  'tmp/scratch.tmp',
];
const ATLAS_BY_DEFAULTS = ['node_modules/pkg/i.js'];
const ATLAS_NEVER = ['secret.log', 'ignored-dir/x.ts'];

/** A repository whose `.atlasignore` cannot be used, each in its own way; `hidden.txt` is what the rules would hide. */
const UNUSABLE_FILES = { 'visible.ts': 'export const v = 1;\n', 'hidden.txt': 'hidden\n' };
const UNUSABLE_WORLDS: ReadonlyArray<readonly [string, SourceTreeWorld]> = [
  [
    'larger than 64 KiB',
    { committed: { ...UNUSABLE_FILES, '.atlasignore': paddedRules('hidden.txt', ATLASIGNORE_CAP + 1) }, working: { 'untracked.txt': 'u\n' }, ignored: [] },
  ],
  [
    'holding a NUL byte',
    { committed: { ...UNUSABLE_FILES, '.atlasignore': 'hidden.txt\n\0\n' }, working: { 'untracked.txt': 'u\n' }, ignored: [] },
  ],
  [
    'two files that together exceed 64 KiB',
    {
      committed: {
        ...UNUSABLE_FILES,
        '.atlasignore': paddedRules('hidden.txt', 40000),
        'sub/.atlasignore': paddedRules('sub-hidden.txt', 40000),
        'sub/sub-hidden.txt': 'hidden in sub\n',
      },
      working: { 'untracked.txt': 'u\n' },
      ignored: [],
    },
  ],
  [
    'a directory named .atlasignore',
    {
      committed: { ...UNUSABLE_FILES, 'sub/.atlasignore': 'hidden.txt\n', 'sub/hidden.txt': 'hidden in sub\n' },
      working: { '.atlasignore/inner.txt': 'inside the directory\n', 'untracked.txt': 'u\n' },
      ignored: [],
    },
  ],
];

/** A repository where `.atlasignore` is a tracked link (a mode, so the real harness needs no link privileges). */
const LINK_WORLD: SourceTreeWorld = {
  committed: { 'a.txt': 'a\n', '.atlasignore': 'hidden.txt\n', 'hidden.txt': 'hidden\n' },
  working: {},
  ignored: [],
  commits: [{ 'a.txt': 'a\n' }, { 'a.txt': 'a\n', '.atlasignore': 'hidden.txt\n', 'hidden.txt': 'hidden\n' }],
  modes: { '.atlasignore': 'symlink' },
};

/** The attribute map of `paths` as the tree answers it (an entry for each regular file it asked about). */
async function attributesFor(tree: SourceTree, worktree: string, paths: readonly string[]): Promise<Map<string, { generated: boolean; vendored: boolean }>> {
  return new Map(await tree.pathAttributes(worktree, paths));
}

export function defineSourceTreeContract(label: string, make: MakeSourceTree): void {
  const withTree = (world: SourceTreeWorld, body: (h: SourceTreeHarness) => Promise<void>) => async (): Promise<void> => {
    const harness = await make(world);
    try {
      await body(harness);
    } finally {
      await harness.cleanup();
    }
  };

  describe(`SourceTree contract: ${label}`, () => {
    it(
      'snapshot keys are repo-relative POSIX paths and ids match the git blob oracle',
      withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
        const { files } = await tree.snapshot(worktree);
        assert.deepEqual([...files].sort(byPath), expectedFiles(CONTRACT_WORLD));
        for (const key of files.keys()) {
          assert.ok(!key.startsWith('./') && !key.startsWith('/'), `leading ./ or / in ${key}`);
          assert.ok(!key.includes('\\'), `backslash in ${key}`);
        }
      }),
    );

    it(
      'ignored files are absent, untracked non-ignored files are present, a deleted tracked file is absent and reported',
      withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
        const { files, diagnostics } = await tree.snapshot(worktree);
        assert.ok(!files.has('secret.log'));
        assert.ok(![...files.keys()].some((k) => k.startsWith('build/')));
        assert.ok(files.has('new.txt'));
        assert.ok(files.has('deep/er/c.txt'));
        assert.ok(!files.has('keep/deleted.txt'));
        assert.deepEqual(
          diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`),
          ['missing_on_disk:keep/deleted.txt'],
        );
      }),
    );

    it(
      'snapshot is deterministic',
      withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
        const first = await tree.snapshot(worktree);
        const second = await tree.snapshot(worktree);
        assert.deepEqual([...first.files], [...second.files]);
        assert.deepEqual(first.diagnostics, second.diagnostics);
      }),
    );

    it(
      'hasObject is true for each committed blob id and false for an unknown or malformed id',
      withTree(CONTRACT_WORLD, async ({ tree }) => {
        for (const content of Object.values(CONTRACT_WORLD.committed)) {
          assert.equal(await tree.hasObject(blobId(content)), true, content);
        }
        assert.equal(await tree.hasObject('1'.repeat(40)), false);
        assert.equal(await tree.hasObject('1'.repeat(64)), false);
        for (const bad of ['', '-h', '--help', 'abc', 'HEAD', 'ZZ'.repeat(20), 'a'.repeat(41)]) {
          assert.equal(await tree.hasObject(bad), false, JSON.stringify(bad));
        }
      }),
    );

    it(
      'hasObjects gives exactly the ids hasObject is true for, in one question',
      withTree(CONTRACT_WORLD, async ({ tree }) => {
        const held = Object.values(CONTRACT_WORLD.committed).map(blobId);
        const asked = ['1'.repeat(40), ...held, '-h', 'HEAD', `${'2'.repeat(40)}\nHEAD`, '1'.repeat(64)];
        assert.deepEqual([...(await tree.hasObjects(asked))].sort(), [...new Set(held)].sort());
        assert.deepEqual([...(await tree.hasObjects([]))], []);
        assert.deepEqual([...(await tree.hasObjects(['HEAD']))], []);
      }),
    );

    it(
      'read returns the committed bytes, null for a missing path, and rejects option-like or NUL arguments',
      withTree(CONTRACT_WORLD, async ({ tree }) => {
        const { rootCommit } = await tree.identity();
        assert.ok(rootCommit !== null);
        const bytes = await tree.read(rootCommit, 'dir/b.ts');
        assert.equal(new TextDecoder().decode(bytes ?? new Uint8Array()), 'export const b = 1;\n');
        // The committed content, not the working-tree edit.
        assert.equal(new TextDecoder().decode((await tree.read(rootCommit, 'a.txt')) ?? new Uint8Array()), 'alpha\n');
        assert.equal(await tree.read(rootCommit, 'no/such.txt'), null);
        assert.equal(await tree.read('f'.repeat(40), 'a.txt'), null);
        await assert.rejects(() => tree.read('--help', 'a.txt'), { code: 'invalid_argument' });
        await assert.rejects(() => tree.read('-x', 'a.txt'), { code: 'invalid_argument' });
        await assert.rejects(() => tree.read(rootCommit, 'a\0b'), { code: 'invalid_argument' });
        await assert.rejects(() => tree.read(rootCommit, 'a\nb'), { code: 'invalid_argument' });
      }),
    );

    it(
      'identity returns a 40 or 64 hex root commit and a stable 16 hex storeId',
      withTree(CONTRACT_WORLD, async ({ tree }) => {
        const first = await tree.identity();
        const second = await tree.identity();
        assert.match(first.rootCommit ?? '', /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
        assert.match(first.storeId, /^[0-9a-f]{16}$/);
        assert.deepEqual(first, second);
      }),
    );

    it(
      'an empty repository has an empty snapshot, no root commit and no objects',
      withTree({ committed: {}, working: {}, ignored: [] }, async ({ tree, worktree }) => {
        const snapshot = await tree.snapshot(worktree);
        assert.equal(snapshot.files.size, 0);
        assert.deepEqual(snapshot.diagnostics, []);
        const id = await tree.identity();
        assert.equal(id.rootCommit, null);
        assert.match(id.storeId, /^[0-9a-f]{16}$/);
        assert.equal(await tree.hasObject(blobId('alpha\n')), false);
      }),
    );

    it(
      'hashPaths returns the snapshot ids for a coalesced path list, once per path, and an empty map for an empty list',
      withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
        const expected = new Map(expectedFiles(CONTRACT_WORLD));
        const { files, diagnostics } = await tree.hashPaths(worktree, ['new.txt', 'a.txt', 'new.txt', 'dir/b.ts']);
        assert.deepEqual(
          [...files].sort(byPath),
          ['a.txt', 'dir/b.ts', 'new.txt'].map((rel): [string, string] => [rel, expected.get(rel) ?? '']),
        );
        assert.deepEqual(diagnostics, []);
        const snapshot = await tree.snapshot(worktree);
        for (const [rel, id] of files) assert.equal(snapshot.files.get(rel), id, rel);
        const none = await tree.hashPaths(worktree, []);
        assert.equal(none.files.size, 0);
        assert.deepEqual(none.diagnostics, []);
      }),
    );

    it(
      'hashPaths leaves out an absent path, a directory and an unhashable name with one coded diagnostic each and still hashes the rest',
      withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
        const { files, diagnostics } = await tree.hashPaths(worktree, [
          'a.txt',
          'keep/deleted.txt',
          'no/such.txt',
          'dir',
          'bad\nname.txt',
        ]);
        assert.deepEqual([...files.keys()], ['a.txt']);
        assert.deepEqual(diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`).sort(), [
          'gitlink_skipped:dir',
          'missing_on_disk:keep/deleted.txt',
          'missing_on_disk:no/such.txt',
          'unhashable_path:bad\nname.txt',
        ]);
      }),
    );

    describe('sourceSet', () => {
      const run = async (tree: SourceTree, worktree: string, extra: ReadonlyMap<string, string> = new Map()) => {
        const { files } = await tree.snapshot(worktree);
        return tree.sourceSet(worktree, new Map([...files, ...extra]), SOURCE_SET_OPTIONS);
      };
      const coded = (skipped: ReadonlyArray<{ code: string; subject?: string }>): string[] =>
        skipped.map((d) => `${d.code}:${d.subject ?? ''}`).sort();

      it(
        'keeps only claimed extensions (case-insensitive) and reports the rest as one aggregated extension_not_claimed count',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files, skipped } = await run(tree, worktree);
          for (const kept of ['src/a.ts', 'lib/b.cjs', 'src/Upper.TS']) assert.ok(files.has(kept), kept);
          for (const dropped of ['README.md', 'notes.txt']) assert.ok(!files.has(dropped), dropped);
          const info = skipped.filter((d) => d.code === 'extension_not_claimed');
          assert.equal(info.length, 1, 'one aggregated diagnostic, not one per file');
          assert.equal(info[0]?.severity, 'info');
          assert.match(info[0]?.message ?? '', /\b2\b/);
          assert.ok(!skipped.some((d) => d.subject === 'README.md' || d.subject === 'notes.txt'));
        }),
      );

      it(
        'drops linguist-generated and linguist-vendored files and keeps one whose linguist-generated is explicitly unset',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files, skipped } = await run(tree, worktree);
          assert.ok(!files.has('gen/out.ts'));
          assert.ok(!files.has('third_party/v.ts'));
          assert.ok(files.has('gen/unset.ts'));
          assert.ok(coded(skipped).includes('generated_skipped:gen/out.ts'));
          assert.ok(coded(skipped).includes('vendored_skipped:third_party/v.ts'));
          assert.ok(!coded(skipped).includes('generated_skipped:gen/unset.ts'));
        }),
      );

      it(
        'drops binary files (NUL in the first 8 KB), Git LFS pointers and oversize files, and keeps a NUL after the first 8 KB',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files, skipped } = await run(tree, worktree);
          for (const dropped of ['bin/blob.ts', 'lfs/pointer.ts', 'big/huge.ts']) assert.ok(!files.has(dropped), dropped);
          assert.ok(files.has('late/nulbyte.ts'), 'only the first 8 KB is inspected for NUL');
          assert.deepEqual(
            coded(skipped).filter((c) => /^(binary|lfs_pointer|source_too_large)/.test(c)),
            ['binary_skipped:bin/blob.ts', 'lfs_pointer_skipped:lfs/pointer.ts', 'source_too_large:big/huge.ts'],
          );
        }),
      );

      it(
        'returns the surviving ids sorted by path in code-unit order, identically on repeated calls, and never an ignored secret',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const first = await run(tree, worktree);
          const second = await run(tree, worktree);
          const expectedKeep = [
            'gen/unset.ts',
            'late/nulbyte.ts',
            'lib/b.cjs',
            'src/Upper.TS',
            'src/a.ts',
          ];
          const keys = [...first.files.keys()];
          assert.deepEqual(keys, [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
          assert.deepEqual(keys, expectedKeep);
          const oracle = new Map(expectedFiles(SOURCE_SET_WORLD));
          for (const [rel, id] of first.files) assert.equal(id, oracle.get(rel), rel);
          assert.deepEqual([...second.files], [...first.files]);
          assert.deepEqual(second.skipped, first.skipped);
          assert.ok(!first.files.has('config/secrets.ts'));
          assert.ok(!first.skipped.some((d) => d.subject === 'config/secrets.ts'));
        }),
      );

      it(
        'a path deleted after the snapshot gets missing_on_disk and the rest of the set is unaffected',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const base = await run(tree, worktree);
          const raced = await run(tree, worktree, new Map([['gone/deleted.ts', '0'.repeat(40)]]));
          assert.deepEqual([...raced.files], [...base.files]);
          assert.deepEqual(
            coded(raced.skipped).filter((c) => !coded(base.skipped).includes(c)),
            ['missing_on_disk:gone/deleted.ts'],
          );
        }),
      );

      it(
        'an empty extension list or an empty file map returns an empty result',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files } = await tree.snapshot(worktree);
          const noExt = await tree.sourceSet(worktree, files, { extensions: [], maxBytes: SOURCE_SET_OPTIONS.maxBytes });
          assert.equal(noExt.files.size, 0);
          assert.deepEqual(noExt.skipped, []);
          const noFiles = await tree.sourceSet(worktree, new Map(), SOURCE_SET_OPTIONS);
          assert.equal(noFiles.files.size, 0);
          assert.deepEqual(noFiles.skipped, []);
        }),
      );
    });

    describe('readText', () => {
      it(
        'returns the working-tree text of a regular file, including names with spaces and non-ASCII letters',
        withTree(READ_TEXT_WORLD, async ({ tree, worktree }) => {
          assert.deepEqual(await tree.readText(worktree, 'dir/inner.txt'), { kind: 'ok', text: 'inner\n' });
          assert.deepEqual(await tree.readText(worktree, 'untracked.txt'), { kind: 'ok', text: 'not committed\n' });
          assert.deepEqual(await tree.readText(worktree, 'café dir/ü file.txt'), { kind: 'ok', text: 'unicode\n' });
        }),
      );

      it(
        'preserves a leading BOM and CRLF line endings for the caller to deal with',
        withTree(READ_TEXT_WORLD, async ({ tree, worktree }) => {
          assert.deepEqual(await tree.readText(worktree, 'bom.txt'), { kind: 'ok', text: '\uFEFFhello\r\nworld\r\n' });
        }),
      );

      it(
        'answers missing for an absent path and not_file for a directory, without throwing',
        withTree(READ_TEXT_WORLD, async ({ tree, worktree }) => {
          assert.deepEqual(await tree.readText(worktree, 'no/such.txt'), { kind: 'missing' });
          assert.deepEqual(await tree.readText(worktree, 'dir'), { kind: 'not_file' });
          assert.deepEqual(await tree.readText(worktree, 'café dir'), { kind: 'not_file' });
        }),
      );

      it(
        'answers escape for an empty, parent-relative, absolute or NUL path (no throw)',
        withTree(READ_TEXT_WORLD, async ({ tree, worktree }) => {
          for (const bad of ['', '..', '../x', 'dir/../../x', '/etc/passwd', 'C:\\Windows\\win.ini', '\\\\server\\share\\x', 'a\0b']) {
            assert.deepEqual(await tree.readText(worktree, bad), { kind: 'escape' }, JSON.stringify(bad));
          }
        }),
      );

      it(
        'answers too_large over the byte cap and ok at exactly the cap',
        withTree(READ_TEXT_WORLD, async ({ tree, worktree }) => {
          assert.deepEqual(await tree.readText(worktree, 'hundred.txt', { maxBytes: 99 }), { kind: 'too_large' });
          assert.deepEqual(await tree.readText(worktree, 'hundred.txt', { maxBytes: 100 }), { kind: 'ok', text: 'z'.repeat(100) });
          assert.equal((await tree.readText(worktree, 'hundred.txt')).kind, 'ok');
        }),
      );
    });

    describe('history reads', () => {
      const FULL_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
      const text = (bytes: Uint8Array | null | undefined): string | null => (bytes === null || bytes === undefined ? null : Buffer.from(bytes).toString('utf8'));
      const idsOf = async (tree: SourceTree): Promise<{ head: string; first: string }> => {
        const head = await tree.resolveCommit('HEAD');
        const first = await tree.resolveCommit('HEAD~1');
        assert.ok(head !== null && first !== null);
        return { head, first };
      };

      it(
        'resolveCommit returns the full id of HEAD and of an earlier commit, null for an unknown revision',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { head, first } = await idsOf(tree);
          assert.match(head, FULL_ID);
          assert.match(first, FULL_ID);
          assert.notEqual(head, first);
          assert.equal(await tree.resolveCommit(first), first);
          assert.equal(await tree.resolveCommit('nosuchrev'), null);
          assert.equal(await tree.resolveCommit('f'.repeat(40)), null);
        }),
      );

      it(
        'resolveCommit rejects a revision git could read as an option and one holding NUL or a line break',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          for (const bad of ['--output=x', '-x', 'a\0b', 'a\nb', '']) {
            await assert.rejects(() => tree.resolveCommit(bad), { code: 'invalid_argument' }, JSON.stringify(bad));
          }
        }),
      );

      it(
        'listTree returns every blob of the commit with its mode, type and the git blob oid, sorted by path, from the commit and not the working tree',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          const { entries, diagnostics } = await tree.listTree(first);
          const expected = Object.entries(HISTORY_FIRST)
            .map(([rel, content]): [string, string] => [rel, blobId(content)])
            .sort(byPath);
          assert.deepEqual(
            entries.map((e): [string, string] => [e.path, e.oid]),
            expected,
          );
          assert.ok(entries.every((e) => e.type === 'blob' && e.mode === '100644'));
          assert.deepEqual(diagnostics, []);
          assert.ok(!entries.some((e) => e.path === 'untracked.ts'), 'the working tree is never listed');
          assert.equal(entries.find((e) => e.path === 'a.ts')?.oid, blobId(HISTORY_FIRST['a.ts'] ?? ''));
        }),
      );

      it(
        'listTree reports a symlink as symlink_skipped and a submodule as gitlink_skipped, keeps an executable as a blob, and does not list them as entries',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { head } = await idsOf(tree);
          const { entries, diagnostics } = await tree.listTree(head);
          assert.deepEqual(
            diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`).sort(),
            ['gitlink_skipped:vendor/sub', 'symlink_skipped:link.ts'],
          );
          assert.ok(!entries.some((e) => e.path === 'link.ts' || e.path === 'vendor/sub'));
          assert.equal(entries.find((e) => e.path === 'tool.sh')?.mode, '100755');
          assert.equal(entries.find((e) => e.path === 'a.ts')?.oid, blobId(HISTORY_SECOND['a.ts'] ?? ''));
          assert.ok(!entries.some((e) => e.path === 'old.ts'), 'a file deleted in this commit is absent');
          assert.deepEqual(entries.map((e) => e.path), entries.map((e) => e.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
        }),
      );

      it(
        'listTree of an unknown commit id throws commit_not_found',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          await assert.rejects(() => tree.listTree('f'.repeat(40)), { code: 'commit_not_found' });
          await assert.rejects(() => tree.listTree('-x'), { code: 'invalid_argument' });
        }),
      );

      it(
        'readMany returns the exact bytes of the commit, null for a missing path and for a file deleted later, never the working tree',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          const { blobs, diagnostics } = await tree.readMany(first, ['a.ts', 'old.ts', 'missing.ts']);
          assert.equal(text(blobs.get('a.ts')), HISTORY_FIRST['a.ts']);
          assert.equal(text(blobs.get('old.ts')), HISTORY_FIRST['old.ts']);
          assert.equal(blobs.get('missing.ts'), null);
          assert.equal(blobs.size, 3);
          assert.deepEqual(diagnostics, []);
          const { head } = await idsOf(tree);
          const later = await tree.readMany(head, ['a.ts', 'old.ts']);
          assert.equal(text(later.blobs.get('a.ts')), HISTORY_SECOND['a.ts']);
          assert.equal(later.blobs.get('old.ts'), null);
        }),
      );

      it(
        'readMany returns a binary blob with NUL and a CRLF blob byte for byte, and handles names with spaces and non-ASCII letters',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          const { blobs } = await tree.readMany(first, ['bin/blob.dat', 'crlf.ts', 'sp ace/é.ts']);
          assert.deepEqual(Buffer.from(blobs.get('bin/blob.dat') ?? new Uint8Array()), Buffer.from(HISTORY_FIRST['bin/blob.dat'] ?? ''));
          assert.ok(Buffer.from(blobs.get('bin/blob.dat') ?? new Uint8Array()).includes(0), 'the NUL survived');
          assert.deepEqual(Buffer.from(blobs.get('crlf.ts') ?? new Uint8Array()), Buffer.from('one\r\ntwo\r\n'));
          assert.equal(text(blobs.get('sp ace/é.ts')), HISTORY_FIRST['sp ace/é.ts']);
        }),
      );

      it(
        'readMany answers a blob over the size cap with null and source_too_large, and still reads the blobs after it',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          const { blobs, diagnostics } = await tree.readMany(first, ['big.ts', 'a.ts'], { maxBlobBytes: 100 });
          assert.equal(blobs.get('big.ts'), null);
          assert.equal(text(blobs.get('a.ts')), HISTORY_FIRST['a.ts']);
          assert.deepEqual(diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`), ['source_too_large:big.ts']);
          const exact = await tree.readMany(first, ['big.ts'], { maxBlobBytes: 301 });
          assert.equal(exact.blobs.get('big.ts')?.length, 301);
        }),
      );

      it(
        'read answers a blob over options.maxBytes with source_too_large, returns one exactly at the cap, and still answers null for a missing path',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          await assert.rejects(() => tree.read(first, 'big.ts', { maxBytes: 100 }), { code: 'source_too_large' });
          await assert.rejects(() => tree.read(first, 'big.ts', { maxBytes: 300 }), { code: 'source_too_large' });
          assert.equal((await tree.read(first, 'big.ts', { maxBytes: 301 }))?.length, 301);
          assert.equal(text(await tree.read(first, 'a.ts')), HISTORY_FIRST['a.ts']);
          assert.equal(await tree.read(first, 'missing.ts', { maxBytes: 10 }), null);
        }),
      );

      it(
        'readMany of an empty list is an empty map, of a duplicated path reads it once, and of a path with a newline is null with unhashable_path',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          const { first } = await idsOf(tree);
          const none = await tree.readMany(first, []);
          assert.equal(none.blobs.size, 0);
          assert.deepEqual(none.diagnostics, []);
          const dup = await tree.readMany(first, ['a.ts', 'a.ts']);
          assert.equal(dup.blobs.size, 1);
          const bad = await tree.readMany(first, ['bad\nname.ts', 'a.ts']);
          assert.equal(bad.blobs.get('bad\nname.ts'), null);
          assert.equal(text(bad.blobs.get('a.ts')), HISTORY_FIRST['a.ts']);
          assert.deepEqual(bad.diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`), ['unhashable_path:bad\nname.ts']);
        }),
      );

      it(
        'readMany of an unknown commit id throws commit_not_found, and of an option-like commit throws invalid_argument',
        withTree(HISTORY_WORLD, async ({ tree }) => {
          await assert.rejects(() => tree.readMany('f'.repeat(40), ['a.ts']), { code: 'commit_not_found' });
          await assert.rejects(() => tree.readMany('-x', ['a.ts']), { code: 'invalid_argument' });
        }),
      );

      it(
        'history reads leave a repository without commits answerable: resolveCommit is null',
        withTree({ committed: {}, working: {}, ignored: [] }, async ({ tree }) => {
          assert.equal(await tree.resolveCommit('HEAD'), null);
        }),
      );
    });

    describe('unignoredPaths', () => {
      const sorted = (set: ReadonlySet<string>): string[] => [...set].sort();

      it(
        'categories: tracked, edited, deleted-tracked and untracked paths are returned; ignored files, files in ignored directories, directories and missing paths are not',
        withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
          const asked = [
            'a.txt',
            'dir/b.ts',
            'sp ace.txt',
            'keep/deleted.txt',
            'new.txt',
            'deep/er/c.txt',
            'build/out.js',
            'secret.log',
            'dir',
            'deep',
            'build',
            'no/such.txt',
          ];
          const listed = await tree.unignoredPaths(worktree, asked);
          assert.deepEqual(sorted(listed), ['a.txt', 'deep/er/c.txt', 'dir/b.ts', 'keep/deleted.txt', 'new.txt', 'sp ace.txt']);
        }),
      );

      it(
        'an empty list is an empty set, a duplicate is asked once, the order does not matter and a name that was not asked for is never returned',
        withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
          assert.equal((await tree.unignoredPaths(worktree, [])).size, 0);
          assert.deepEqual(sorted(await tree.unignoredPaths(worktree, ['a.txt', 'a.txt', 'a.txt'])), ['a.txt']);
          const forward = await tree.unignoredPaths(worktree, ['a.txt', 'new.txt', 'secret.log']);
          const backward = await tree.unignoredPaths(worktree, ['secret.log', 'new.txt', 'a.txt']);
          assert.deepEqual(sorted(forward), sorted(backward));
          assert.deepEqual(sorted(forward), ['a.txt', 'new.txt']);
          assert.deepEqual(sorted(await tree.unignoredPaths(worktree, ['dir/b.ts'])), ['dir/b.ts']);
        }),
      );

      it(
        'refused paths: an absolute path, a parent segment, NUL and an empty name reject with invalid_argument, even beside good names',
        withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
          for (const bad of ['../outside.ts', '/abs/path.ts', 'a/../../b.ts', 'a\0b', '']) {
            await assert.rejects(() => tree.unignoredPaths(worktree, [bad]), { code: 'invalid_argument' }, JSON.stringify(bad));
            await assert.rejects(() => tree.unignoredPaths(worktree, ['a.txt', bad]), { code: 'invalid_argument' }, JSON.stringify(bad));
          }
        }),
      );
    });

    describe('built-in default exclusions (quick task 261021-re7, D-01)', () => {
      it('the constant is present and non-empty', () => {
        assert.ok(DEFAULT_ENTRIES.length > 0, 'src/source-tree/default-excludes.ts must export INDEX_DEFAULT_EXCLUDES');
      });

      it(
        'snapshot leaves out every untracked sample at any depth and the tracked samples of the applies-to-tracked entries, and keeps all controls',
        withTree(defaultsWorld(), async ({ tree, worktree }) => {
          assert.ok(DEFAULT_ENTRIES.length > 0);
          const expected = defaultsExpectation();
          const { files } = await tree.snapshot(worktree);
          assert.deepEqual([...files.keys()].sort(), expected.visible);
          for (const rel of [...expected.removedUntracked, ...expected.removedTracked]) assert.ok(!files.has(rel), rel);
          // Hashes are the working-tree content's blob ids.
          assert.equal(files.get('keep.ts'), blobId('export const keep = 1;\n'));
        }),
      );

      it(
        'unignoredPaths gives the same verdict as the snapshot on every sample and control',
        withTree(defaultsWorld(), async ({ tree, worktree }) => {
          assert.ok(DEFAULT_ENTRIES.length > 0);
          const expected = defaultsExpectation();
          const asked = [...expected.visible, ...expected.removedUntracked, ...expected.removedTracked];
          const listed = await tree.unignoredPaths(worktree, asked);
          assert.deepEqual([...listed].sort(), expected.visible);
        }),
      );

      it(
        'readText still reads an excluded path: the exclusions decide which files are indexed, not what can be read',
        withTree(defaultsWorld(), async ({ tree, worktree }) => {
          const entry = DEFAULT_ENTRIES[0];
          assert.ok(entry !== undefined);
          const sample = defaultSamples(entry).untracked[0] as string;
          const read = await tree.readText(worktree, sample);
          assert.deepEqual(read, { kind: 'ok', text: `untracked ${sample}\n` });
        }),
      );

      it(
        'snapshot counts the removed files in excluded.byDefaults and in one pathless info note, and no .atlasignore note',
        withTree(defaultsWorld(), async ({ tree, worktree }) => {
          assert.ok(DEFAULT_ENTRIES.length > 0);
          const expected = defaultsExpectation();
          const removed = expected.removedUntracked.length + expected.removedTracked.length;
          const result = await tree.snapshot(worktree);
          assert.deepEqual(result.excluded, { byDefaults: removed, byAtlasignore: 0 });
          const notes = notesOf(result.diagnostics);
          assert.equal(notes.length, 1);
          const [note] = notes;
          assert.equal(note?.code, 'index_excluded_by_defaults');
          assert.equal(note?.severity, 'info');
          assert.equal(note?.subject, undefined);
          assert.match(note?.message ?? '', new RegExp(`\\b${String(removed)} files\\b`));
          for (const rel of Object.keys({ ...defaultsWorld().committed, ...defaultsWorld().working })) {
            assert.ok(!(note?.message ?? '').includes(rel), `the note must not name ${rel}`);
          }
        }),
      );

      it(
        'a repository with nothing to exclude reports zero counts and no exclusion note',
        withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
          const result = await tree.snapshot(worktree);
          assert.deepEqual(result.excluded, { byDefaults: 0, byAtlasignore: 0 });
          assert.deepEqual(notesOf(result.diagnostics), []);
        }),
      );

      it(
        'a negation of every default in .atlasignore re-includes nothing, for untracked and tracked paths',
        withTree(
          defaultsWorld({ '.atlasignore': `${DEFAULT_ENTRIES.map((e) => `!${e.pattern}`).join('\n')}\n` }),
          async ({ tree, worktree }) => {
            assert.ok(DEFAULT_ENTRIES.length > 0);
            const expected = defaultsExpectation();
            const result = await tree.snapshot(worktree);
            assert.deepEqual([...result.files.keys()].sort(), [...expected.visible, '.atlasignore'].sort());
            assert.equal(result.excluded.byAtlasignore, 0);
            assert.equal(result.excluded.byDefaults, expected.removedUntracked.length + expected.removedTracked.length);
            assert.deepEqual(notesOf(result.diagnostics).map((d) => d.code), ['index_excluded_by_defaults']);
            const listed = await tree.unignoredPaths(worktree, [...expected.visible, ...expected.removedUntracked, ...expected.removedTracked]);
            assert.deepEqual([...listed].sort(), expected.visible);
          },
        ),
      );
    });

    describe('.atlasignore (quick task 261021-re7, D-02)', () => {
      it(
        'a root file and a nested file exclude tracked and untracked paths; a nested negation overrides the root; a negation re-includes within the file',
        withTree(ATLAS_WORLD, async ({ tree, worktree }) => {
          const { files } = await tree.snapshot(worktree);
          assert.deepEqual([...files.keys()].sort(), ATLAS_VISIBLE);
          for (const rel of [...ATLAS_BY_ATLASIGNORE_TRACKED, ...ATLAS_BY_ATLASIGNORE_UNTRACKED, ...ATLAS_BY_DEFAULTS, ...ATLAS_NEVER]) {
            assert.ok(!files.has(rel), rel);
          }
        }),
      );

      it(
        'counts the removed files by cause: .atlasignore and defaults, in two pathless info notes with fixed wording',
        withTree(ATLAS_WORLD, async ({ tree, worktree }) => {
          const result = await tree.snapshot(worktree);
          const byAtlasignore = ATLAS_BY_ATLASIGNORE_TRACKED.length + ATLAS_BY_ATLASIGNORE_UNTRACKED.length;
          assert.deepEqual(result.excluded, { byDefaults: ATLAS_BY_DEFAULTS.length, byAtlasignore });
          const notes = notesOf(result.diagnostics);
          assert.deepEqual(notes.map((d) => d.code), ['index_excluded_by_defaults', 'index_excluded_by_atlasignore']);
          for (const note of notes) {
            assert.equal(note.severity, 'info');
            assert.equal(note.subject, undefined);
            for (const rel of Object.keys({ ...ATLAS_WORLD.committed, ...ATLAS_WORLD.working })) {
              if (rel === '.atlasignore') continue;
              assert.ok(!note.message.includes(rel), `the note must not name ${rel}`);
            }
          }
          assert.match(notes[0]?.message ?? '', /\b1 file\b/);
          assert.match(notes[1]?.message ?? '', new RegExp(`\\b${String(byAtlasignore)} files\\b`));
        }),
      );

      it(
        'unignoredPaths gives the same verdicts as the snapshot',
        withTree(ATLAS_WORLD, async ({ tree, worktree }) => {
          const asked = [
            ...ATLAS_VISIBLE,
            ...ATLAS_BY_ATLASIGNORE_TRACKED,
            ...ATLAS_BY_ATLASIGNORE_UNTRACKED,
            ...ATLAS_BY_DEFAULTS,
            ...ATLAS_NEVER,
          ];
          const listed = await tree.unignoredPaths(worktree, asked);
          assert.deepEqual([...listed].sort(), ATLAS_VISIBLE);
        }),
      );

      it(
        '.atlasignore never adds a path: a negation does not re-include a gitignored file or directory, nor a default',
        withTree(ATLAS_WORLD, async ({ tree, worktree }) => {
          const { files } = await tree.snapshot(worktree);
          for (const rel of [...ATLAS_NEVER, ...ATLAS_BY_DEFAULTS]) assert.ok(!files.has(rel), rel);
          const git = new Set([...Object.keys(ATLAS_WORLD.committed), ...Object.keys(ATLAS_WORLD.working)]);
          for (const rel of files.keys()) assert.ok(git.has(rel), `${rel} is not in git's own list`);
          // The tracked file under the untracked-only `dist/` default stays: a negation or not, that entry never touches tracked files.
          const dist = DEFAULT_ENTRIES.find((e) => e.pattern === 'dist/');
          assert.equal(dist?.appliesToTracked, false);
          assert.ok(files.has('dist/built.js'));
        }),
      );

      it(
        'a repository without any .atlasignore reports no .atlasignore note',
        withTree(CONTRACT_WORLD, async ({ tree, worktree }) => {
          const { diagnostics, excluded } = await tree.snapshot(worktree);
          assert.equal(excluded.byAtlasignore, 0);
          assert.deepEqual(diagnostics.filter((d) => d.code === 'atlasignore_unusable'), []);
        }),
      );

      for (const [label, world] of UNUSABLE_WORLDS) {
        it(
          `a .atlasignore ${label} is not used: no rule applies, one fixed warning, the snapshot still succeeds`,
          withTree(world, async ({ tree, worktree }) => {
            const result = await tree.snapshot(worktree);
            const expected = [...new Set([...Object.keys(world.committed), ...Object.keys(world.working)])].sort();
            assert.deepEqual([...result.files.keys()].sort(), expected, 'every file of git\'s own list is indexed');
            const warnings = result.diagnostics.filter((d) => d.code === 'atlasignore_unusable');
            assert.equal(warnings.length, 1, 'exactly one warning');
            assert.equal(warnings[0]?.severity, 'warning');
            assert.equal(warnings[0]?.subject, undefined);
            assert.deepEqual(result.excluded, { byDefaults: 0, byAtlasignore: 0 });
            assert.deepEqual(result.diagnostics.filter((d) => d.code === 'index_excluded_by_atlasignore'), []);
            const listed = await tree.unignoredPaths(worktree, ['visible.ts', 'hidden.txt', 'untracked.txt']);
            assert.deepEqual([...listed].sort(), ['hidden.txt', 'untracked.txt', 'visible.ts']);
          }),
        );
      }

      it(
        'a tracked .atlasignore that is a link (by mode) is not used: one warning, nothing hidden',
        withTree(LINK_WORLD, async ({ tree, worktree }) => {
          const result = await tree.snapshot(worktree);
          assert.ok(result.files.has('hidden.txt'));
          assert.ok(result.files.has('a.txt'));
          assert.equal(result.diagnostics.filter((d) => d.code === 'atlasignore_unusable').length, 1);
          assert.deepEqual(result.excluded, { byDefaults: 0, byAtlasignore: 0 });
        }),
      );

      it(
        'a file of exactly 64 KiB is still used',
        withTree(
          { committed: { ...UNUSABLE_FILES, '.atlasignore': paddedRules('hidden.txt', ATLASIGNORE_CAP) }, working: { 'untracked.txt': 'u\n' }, ignored: [] },
          async ({ tree, worktree }) => {
            const result = await tree.snapshot(worktree);
            assert.ok(!result.files.has('hidden.txt'));
            assert.ok(result.files.has('visible.ts'));
            assert.deepEqual(result.diagnostics.filter((d) => d.code === 'atlasignore_unusable'), []);
            assert.deepEqual(result.excluded, { byDefaults: 0, byAtlasignore: 1 });
          },
        ),
      );
    });

    describe('pathAttributes', () => {
      it(
        'returns an entry for every vetted regular file it asked about (all-false entries included) and none for a missing path, a directory or an unhashable name',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const attributes = await tree.pathAttributes(worktree, [
            'src/a.ts',
            'gen/out.ts',
            'gen/unset.ts',
            'third_party/v.ts',
            'gone/deleted.ts',
            'gen',
            'no/such.ts',
            'bad\nname.ts',
            'gen/out.ts',
          ]);
          assert.deepEqual(
            [...attributes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            [
              ['gen/out.ts', { generated: true, vendored: false }],
              ['gen/unset.ts', { generated: false, vendored: false }],
              ['src/a.ts', { generated: false, vendored: false }],
              ['third_party/v.ts', { generated: false, vendored: true }],
            ],
          );
        }),
      );

      it(
        'an empty list, or a list with nothing on disk, is an empty map',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          assert.equal((await tree.pathAttributes(worktree, [])).size, 0);
          assert.equal((await tree.pathAttributes(worktree, ['gone/deleted.ts', 'no/such.ts'])).size, 0);
        }),
      );
    });

    describe('sourceSet with prefetched attributes', () => {
      const claimed = (extra: { readonly attributes: ReadonlyMap<string, { readonly generated: boolean; readonly vendored: boolean }> }) => ({
        ...SOURCE_SET_OPTIONS,
        ...extra,
      });

      it(
        'uses the given map instead of asking: a path the map marks generated is dropped although git says nothing about it',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files } = await tree.snapshot(worktree);
          const all = new Map(await attributesFor(tree, worktree, [...files.keys()]));
          all.set('src/a.ts', { generated: true, vendored: false });
          const { files: kept, skipped } = await tree.sourceSet(worktree, files, claimed({ attributes: all }));
          assert.ok(!kept.has('src/a.ts'));
          assert.ok(skipped.some((d) => d.code === 'generated_skipped' && d.subject === 'src/a.ts'));
          // The rest follows the same rules as without the map.
          const plain = await tree.sourceSet(worktree, files, SOURCE_SET_OPTIONS);
          assert.deepEqual([...kept.keys()], [...plain.files.keys()].filter((rel) => rel !== 'src/a.ts'));
        }),
      );

      it(
        'asks for a named path the map lacks, and gives the same result as without a map when the map is complete',
        withTree(SOURCE_SET_WORLD, async ({ tree, worktree }) => {
          const { files } = await tree.snapshot(worktree);
          const plain = await tree.sourceSet(worktree, files, SOURCE_SET_OPTIONS);
          const complete = await attributesFor(tree, worktree, [...files.keys()]);
          const withMap = await tree.sourceSet(worktree, files, claimed({ attributes: complete }));
          assert.deepEqual([...withMap.files], [...plain.files]);
          assert.deepEqual(withMap.skipped, plain.skipped);

          // A map that lacks gen/out.ts and third_party/v.ts: they are still asked for, and still dropped.
          const partial = new Map([...complete].filter(([rel]) => rel !== 'gen/out.ts' && rel !== 'third_party/v.ts'));
          const viaPartial = await tree.sourceSet(worktree, files, claimed({ attributes: partial }));
          assert.deepEqual([...viaPartial.files], [...plain.files]);
          assert.deepEqual(viaPartial.skipped, plain.skipped);
        }),
      );
    });

    describe('listDirectory', () => {
      const ADR_NAMES = ['0001-first.md', '2-second.md', 'README.md', 'a-lower.md', 'untracked.md'];

      it(
        'lists the regular files of a directory sorted by code unit, leaving out subdirectories and names that start with a dash, with a finite mtime',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          const listing = await tree.listDirectory(worktree, 'docs/adr');
          assert.equal(listing.status, 'ok');
          assert.deepEqual([...listing.names], ADR_NAMES);
          assert.equal(listing.truncated, false);
          assert.ok(Number.isFinite(listing.mtimeMs));
          assert.equal(listing.unchanged, undefined);
        }),
      );

      it(
        'a trailing slash names the same directory, and a directory that holds only a directory lists no names',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          assert.deepEqual([...(await tree.listDirectory(worktree, 'docs/adr/')).names], ADR_NAMES);
          const docs = await tree.listDirectory(worktree, 'docs');
          assert.equal(docs.status, 'ok');
          assert.deepEqual([...docs.names], []);
        }),
      );

      it(
        'a path that does not exist is missing, and a file is not_directory',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          const missing = await tree.listDirectory(worktree, 'docs/nothing');
          assert.equal(missing.status, 'missing');
          assert.deepEqual([...missing.names], []);
          assert.equal((await tree.listDirectory(worktree, 'docs/adr/README.md')).status, 'not_directory');
          assert.equal((await tree.listDirectory(worktree, 'notes.txt')).status, 'not_directory');
        }),
      );

      it(
        'a parent segment, an absolute path, a drive path, NUL and an empty path are escape, and nothing is listed',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          for (const bad of ['../x', 'docs/../../x', '/etc', '/', 'C:x', 'C:\\x', 'a\0b', '', '..']) {
            const listing = await tree.listDirectory(worktree, bad);
            assert.equal(listing.status, 'escape', JSON.stringify(bad));
            assert.deepEqual([...listing.names], [], JSON.stringify(bad));
            assert.equal(listing.truncated, false);
          }
        }),
      );

      it(
        'more names than maxEntries keep the first ones in order and set truncated',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          const cut = await tree.listDirectory(worktree, 'docs/adr', { maxEntries: 2 });
          assert.equal(cut.status, 'ok');
          assert.deepEqual([...cut.names], ['0001-first.md', '2-second.md']);
          assert.equal(cut.truncated, true);
          const exact = await tree.listDirectory(worktree, 'docs/adr', { maxEntries: ADR_NAMES.length });
          assert.deepEqual([...exact.names], ADR_NAMES);
          assert.equal(exact.truncated, false);
        }),
      );

      it(
        'asked with the mtime it last returned, it answers unchanged with no names; with another mtime it lists again',
        withTree(LIST_DIRECTORY_WORLD, async ({ tree, worktree }) => {
          const first = await tree.listDirectory(worktree, 'docs/adr');
          const same = await tree.listDirectory(worktree, 'docs/adr', { ifMtimeMs: first.mtimeMs });
          assert.equal(same.status, 'ok');
          assert.equal(same.unchanged, true);
          assert.deepEqual([...same.names], []);
          assert.equal(same.mtimeMs, first.mtimeMs);
          const other = await tree.listDirectory(worktree, 'docs/adr', { ifMtimeMs: first.mtimeMs - 1 });
          assert.equal(other.unchanged, undefined);
          assert.deepEqual([...other.names], ADR_NAMES);
          // A missing directory is missing whatever mtime was remembered.
          assert.equal((await tree.listDirectory(worktree, 'docs/nothing', { ifMtimeMs: first.mtimeMs })).status, 'missing');
        }),
      );
    });

    describe('worktrees', () => {
      it(
        'lists the main worktree of a one-worktree repository on its short branch name, attached, with its HEAD',
        withTree(CONTRACT_WORLD, async ({ tree }) => {
          const { rootCommit } = await tree.identity();
          const list = await tree.worktrees();
          assert.equal(list.length, 1);
          assert.deepEqual(
            { ...list[0], path: '' },
            { path: '', head: rootCommit, branch: 'main', detached: false, bare: false, locked: false, prunable: false },
          );
        }),
      );

      it(
        'lists a repository with no commits with no head',
        withTree({ committed: {}, working: {}, ignored: [] }, async ({ tree }) => {
          const list = await tree.worktrees();
          assert.equal(list.length, 1);
          assert.equal(list[0]?.head, null);
          assert.equal(list[0]?.branch, 'main');
        }),
      );

      it(
        'identity reports a stable commonDir',
        withTree(CONTRACT_WORLD, async ({ tree }) => {
          const first = await tree.identity();
          assert.ok(first.commonDir.length > 0);
          assert.equal((await tree.identity()).commonDir, first.commonDir);
        }),
      );
    });

    describe('mergeBase', () => {
      it(
        'on branches that both moved after they split, returns the commit they split from',
        withTree(BRANCH_WORLD, async ({ tree }) => {
          const [main = '', topic = '', split = ''] = await idsOfRevisions(tree, ['HEAD', 'topic', 'HEAD~1']);
          assert.equal(await tree.mergeBase(main, topic), split);
          assert.equal(await tree.mergeBase(topic, main), split);
          const { blobs } = await tree.readMany(topic, ['a.ts']);
          assert.equal(Buffer.from(blobs.get('a.ts') ?? new Uint8Array()).toString('utf8'), 'topic 2\n');
        }),
      );

      it(
        'of a commit and its ancestor is the ancestor, and of a commit and itself the commit',
        withTree(BRANCH_WORLD, async ({ tree }) => {
          const [head = '', root = '', topic = '', split = ''] = await idsOfRevisions(tree, ['HEAD', 'HEAD~2', 'topic', 'HEAD~1']);
          assert.equal(await tree.mergeBase(head, root), root);
          assert.equal(await tree.mergeBase(split, topic), split);
          assert.equal(await tree.mergeBase(head, head), head);
        }),
      );

      it(
        'of two unrelated histories is null',
        withTree(BRANCH_WORLD, async ({ tree }) => {
          const [head = '', unrelated = ''] = await idsOfRevisions(tree, ['HEAD', 'unrelated']);
          assert.equal(await tree.mergeBase(head, unrelated), null);
        }),
      );

      it(
        'takes two full commit ids: a name, an option or a short id is refused, and an unknown commit is git_failed',
        withTree(BRANCH_WORLD, async ({ tree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          for (const bad of ['', 'HEAD', 'topic', '--all', head.slice(0, 12), `${head}^`]) {
            await assert.rejects(() => tree.mergeBase(bad, head), { code: 'invalid_argument' }, JSON.stringify(bad));
            await assert.rejects(() => tree.mergeBase(head, bad), { code: 'invalid_argument' }, JSON.stringify(bad));
          }
          await assert.rejects(() => tree.mergeBase(head, '1'.repeat(40)), { code: 'git_failed' });
        }),
      );
    });

    describe('timeline', () => {
      const subjects = (found: { readonly commits: ReadonlyArray<{ readonly subject: string }> }): string[] => found.commits.map((one) => one.subject);

      it(
        'gives the commits of a file newest first, across a rename, with ids and dates, and says that the history ended',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const ids = await idsOfRevisions(tree, ['HEAD', 'HEAD~1', 'HEAD~2', 'HEAD~3']);
          const found = await tree.timeline(worktree, { commit: ids[0] ?? '', path: 'new.ts', limit: 10 });
          assert.deepEqual(subjects(found), ['commit 4', 'commit 3', 'commit 2', 'initial']);
          assert.deepEqual(found.commits.map((one) => one.id), ids);
          assert.deepEqual(found.commits.map((one) => Date.parse(one.date)), ids.map(() => COMMIT_INSTANT));
          assert.equal(found.ended, true);
        }),
      );

      it(
        'keeps to its limit, and `ended` says whether commits were left out',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          const question = { commit: head, path: 'new.ts' };
          const two = await tree.timeline(worktree, { ...question, limit: 2 });
          assert.deepEqual(subjects(two), ['commit 4', 'commit 3']);
          assert.equal(two.ended, false);
          assert.equal((await tree.timeline(worktree, { ...question, limit: 3 })).ended, false);
          assert.equal((await tree.timeline(worktree, { ...question, limit: 4 })).ended, true);
        }),
      );

      it(
        'follows a line range through a rename and through lines added above it',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          const range = async (start: number, end: number): Promise<string[]> =>
            subjects(await tree.timeline(worktree, { commit: head, path: 'new.ts', span: { start, end }, limit: 10 }));
          assert.deepEqual(await range(3, 3), ['commit 2', 'initial']);
          assert.deepEqual(await range(1, 1), ['commit 4']);
          assert.deepEqual(await range(4, 4), ['initial']);
          assert.deepEqual(await range(1, 100), ['commit 4', 'commit 2', 'initial']);
          // The limit counts the commits that touched the range, not the commits git looked at.
          const oldest = await tree.timeline(worktree, { commit: head, path: 'new.ts', span: { start: 4, end: 4 }, limit: 1 });
          assert.deepEqual([subjects(oldest), oldest.ended], [['initial'], true]);
          const cut = await tree.timeline(worktree, { commit: head, path: 'new.ts', span: { start: 1, end: 100 }, limit: 2 });
          assert.deepEqual([subjects(cut), cut.ended], [['commit 4', 'commit 2'], false]);
        }),
      );

      it(
        'gives the history of a deleted file, and no line range of a file that the commit does not have',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = '', first = ''] = await idsOfRevisions(tree, ['HEAD', 'HEAD~3']);
          assert.deepEqual(subjects(await tree.timeline(worktree, { commit: head, path: 'old.ts', limit: 10 })), ['commit 3', 'commit 2', 'initial']);
          const empty = { commits: [], ended: true };
          const span = { start: 1, end: 1 };
          assert.deepEqual(await tree.timeline(worktree, { commit: head, path: 'old.ts', span, limit: 10 }), empty);
          for (const [commit, rel] of [[head, 'never/was.ts'], [first, 'new.ts']] as const) {
            assert.deepEqual(await tree.timeline(worktree, { commit, path: rel, limit: 10 }), empty, rel);
            assert.deepEqual(await tree.timeline(worktree, { commit, path: rel, span, limit: 10 }), empty, rel);
          }
        }),
      );

      it(
        'ends at the commit that added a file as a copy, and follows a move',
        withTree(COPY_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          for (const [rel, expected] of [
            ['moved.ts', ['commit 4', 'commit 2']],
            ['c.ts', ['commit 3']],
            ['a.ts', ['initial']],
          ] as const) {
            const found = await tree.timeline(worktree, { commit: head, path: rel, limit: 10 });
            assert.deepEqual([subjects(found), found.ended], [expected, true], rel);
          }
        }),
      );

      it(
        'follows the parents of the commit it is asked at',
        withTree(BRANCH_WORLD, async ({ tree, worktree }) => {
          const [topic = ''] = await idsOfRevisions(tree, ['topic']);
          const found = await tree.timeline(worktree, { commit: topic, path: 'a.ts', limit: 10 });
          assert.deepEqual(subjects(found), ['topic 1', 'topic 0', 'commit 2', 'initial']);
        }),
      );

      it(
        'refuses what git could read as something else, a start beyond the file and a commit that is not there',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          const good = { commit: head, path: 'new.ts', limit: 10 };
          const bad = [
            { commit: 'HEAD' },
            { commit: head.slice(0, 12) },
            { commit: '--all' },
            { path: '' },
            { path: '../new.ts' },
            { path: '/etc/passwd' },
            { path: 'a\0b' },
            { limit: 0 },
            { limit: 1001 },
            { limit: 1.5 },
            { span: { start: 0, end: 1 } },
            { span: { start: 2, end: 1 } },
            { span: { start: 1, end: 1.5 } },
            { span: { start: 1, end: 1_000_000_000 } },
          ];
          for (const change of bad) {
            await assert.rejects(tree.timeline(worktree, { ...good, ...change }), { code: 'invalid_argument' }, JSON.stringify(change));
          }
          await assert.rejects(tree.timeline(worktree, { ...good, span: { start: 9, end: 9 } }), { code: 'git_failed' });
          const unknown = { ...good, commit: '1'.repeat(head.length) };
          await assert.rejects(tree.timeline(worktree, unknown), { code: 'commit_not_found' });
          await assert.rejects(tree.timeline(worktree, { ...unknown, span: { start: 1, end: 1 } }), { code: 'commit_not_found' });
        }),
      );
    });

    describe('walk', () => {
      const all = async (walk: ReturnType<SourceTree['walk']>) => {
        const found = [];
        for await (const one of walk) found.push(one);
        return found;
      };
      const added = (files: Readonly<Record<string, string>>) =>
        Object.entries(files)
          .sort(byPath)
          .map(([path, content]) => ({ path, status: 'A', before: null, after: blobId(content) }));

      it(
        'gives each commit newest first with the blobs of every file before and after, and no link or submodule',
        withTree(HISTORY_WORLD, async ({ tree, worktree }) => {
          const [head = '', first = ''] = await idsOfRevisions(tree, ['HEAD', 'HEAD~1']);
          const found = await all(tree.walk(worktree, { commit: head }));
          assert.deepEqual(found.map((one) => [one.id, one.subject, Date.parse(one.date)]), [
            [head, 'commit 2', COMMIT_INSTANT],
            [first, 'initial', COMMIT_INSTANT],
          ]);
          assert.deepEqual(found[0]?.files, [
            { path: 'a.ts', status: 'M', before: blobId('export const a = 1;\n'), after: blobId('export const a = 2;\n') },
            { path: 'old.ts', status: 'D', before: blobId('export const old = 1;\n'), after: null },
            { path: 'tool.sh', status: 'A', before: null, after: blobId(HISTORY_SECOND['tool.sh'] ?? '') },
          ]);
          assert.deepEqual(found[1]?.files, added(HISTORY_FIRST));
        }),
      );

      it(
        'shows a rename as one file added and one deleted, and keeps to its limit',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          const found = await all(tree.walk(worktree, { commit: head }));
          assert.deepEqual(found.map((one) => one.subject), ['commit 4', 'commit 3', 'commit 2', 'initial']);
          const moved = blobId('one\nTWO\nthree\n');
          assert.deepEqual(found[1]?.files, [
            { path: 'new.ts', status: 'A', before: null, after: moved },
            { path: 'old.ts', status: 'D', before: moved, after: null },
          ]);
          const two = await all(tree.walk(worktree, { commit: head, limit: 2 }));
          assert.deepEqual(two, found.slice(0, 2));
        }),
      );

      it(
        'follows the parents of the commit it starts at',
        withTree(BRANCH_WORLD, async ({ tree, worktree }) => {
          const [topic = ''] = await idsOfRevisions(tree, ['topic']);
          const found = await all(tree.walk(worktree, { commit: topic }));
          assert.deepEqual(found.map((one) => one.subject), ['topic 1', 'topic 0', 'commit 2', 'initial']);
        }),
      );

      it(
        'refuses what git could read as something else, a commit that is not there and a look that is over',
        withTree(TIMELINE_WORLD, async ({ tree, worktree }) => {
          const [head = ''] = await idsOfRevisions(tree, ['HEAD']);
          for (const question of [{ commit: 'HEAD' }, { commit: '--all' }, { commit: head, limit: 0 }, { commit: head, limit: 1.5 }, { commit: head, limit: 1_000_000 }]) {
            await assert.rejects(all(tree.walk(worktree, question)), { code: 'invalid_argument' }, JSON.stringify(question));
          }
          await assert.rejects(all(tree.walk(worktree, { commit: '1'.repeat(head.length) })), { code: 'commit_not_found' });
          const over = tree.during({ signal: AbortSignal.abort() });
          await assert.rejects(all(over.walk(worktree, { commit: head })), { code: 'git_failed' });
          await assert.rejects(over.timeline(worktree, { commit: head, path: 'new.ts', limit: 1 }), { code: 'git_failed' });
        }),
      );
    });

    describe('the staged content', () => {
      it(
        'lists what is staged, not what is in the working tree',
        withTree(STAGED_WORLD, async ({ tree, worktree }) => {
          const listing = await tree.listStaged(worktree);
          assert.deepEqual([...listing.entries], STAGED_PATHS.map((rel) => [rel, blobId(stagedContent(rel))]));
          assert.deepEqual(listing.conflicted, []);
          assert.deepEqual(listing.diagnostics, []);
          const changed = listing.entries.get('changed.ts') ?? '';
          const { blobs } = await tree.readBlobs([changed]);
          assert.deepEqual(Buffer.from(blobs.get(changed) ?? new Uint8Array()), Buffer.from(stagedContent('changed.ts')));
        }),
      );

      it(
        'a staged deletion is absent and a staged rename shows the new path only',
        withTree(STAGED_WORLD, async ({ tree, worktree }) => {
          const { entries } = await tree.listStaged(worktree);
          assert.equal(entries.has('deleted.ts'), false);
          assert.equal(entries.has('old-name.ts'), false);
          assert.equal(entries.get('dir/new-name.ts'), blobId('export const renamed = 1;\n'));
          assert.equal(entries.has('untracked.ts'), false);
        }),
      );

      it(
        'links and submodules of the index are left out with a diagnostic',
        withTree(HISTORY_WORLD, async ({ tree, worktree }) => {
          const { entries, diagnostics } = await tree.listStaged(worktree);
          assert.equal(entries.has('link.ts'), false);
          assert.equal(entries.has('vendor/sub'), false);
          assert.equal(entries.get('tool.sh'), blobId(HISTORY_SECOND['tool.sh'] ?? ''));
          assert.deepEqual(diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`), ['symlink_skipped:link.ts', 'gitlink_skipped:vendor/sub']);
        }),
      );

      it(
        'a repository with nothing in its index has an empty listing',
        withTree({ committed: {}, working: { 'untracked.ts': 'u\n' }, ignored: [] }, async ({ tree, worktree }) => {
          const listing = await tree.listStaged(worktree);
          assert.equal(listing.entries.size, 0);
          assert.deepEqual(listing.conflicted, []);
        }),
      );

      it(
        'reads blobs by id',
        withTree(STAGED_WORLD, async ({ tree }) => {
          const committed = blobId('export const before = 1;\n');
          const staged = blobId(stagedContent('changed.ts'));
          const unknown = '1'.repeat(40);
          const long = '2'.repeat(64);
          const { blobs, diagnostics } = await tree.readBlobs([committed, staged, unknown, long, committed]);
          assert.deepEqual([...blobs.keys()].sort(), [committed, staged, unknown, long].sort());
          assert.equal(Buffer.from(blobs.get(committed) ?? new Uint8Array()).toString('utf8'), 'export const before = 1;\n');
          assert.deepEqual(Buffer.from(blobs.get(staged) ?? new Uint8Array()), Buffer.from(stagedContent('changed.ts')));
          assert.equal(blobs.get(unknown), null);
          assert.equal(blobs.get(long), null);
          assert.deepEqual(diagnostics, []);
        }),
      );

      it(
        'a blob over the cap is null with source_too_large, and the others are still read',
        withTree(STAGED_WORLD, async ({ tree }) => {
          const small = blobId('export const before = 1;\n');
          const large = blobId(stagedContent('changed.ts'));
          const cap = Buffer.byteLength('export const before = 1;\n');
          const { blobs, diagnostics } = await tree.readBlobs([large, small], { maxBlobBytes: cap });
          assert.equal(blobs.get(large), null);
          assert.equal(blobs.get(small)?.length, cap);
          assert.deepEqual(diagnostics.map((d) => `${d.code}:${d.subject ?? ''}`), [`source_too_large:${large}`]);
        }),
      );

      it(
        'an empty list reads nothing, and an id that is not 40 or 64 hex characters is refused',
        withTree(STAGED_WORLD, async ({ tree }) => {
          assert.equal((await tree.readBlobs([])).blobs.size, 0);
          for (const bad of ['', '--batch', 'HEAD', 'HEAD:kept.ts', 'a'.repeat(39), 'A'.repeat(40), `${'a'.repeat(40)}\n`]) {
            await assert.rejects(() => tree.readBlobs(['1'.repeat(40), bad]), { code: 'invalid_argument' }, JSON.stringify(bad));
          }
        }),
      );
    });
  });
}
