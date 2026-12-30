/**
 * When a symbol changed (HIST-01), against real git repositories and the shipped language modules. The index is stood in
 * for by a reading of the files of the working tree; the case with the real index is scripts/timeline-e2e.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { allowAll, createRealRunner } from '../../command-runner/index.ts';
import type { LocalSymbol } from '../../facts/index.ts';
import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createModuleHost } from '../../indexer/index.ts';
import { SourceTreeError, createSourceTree } from '../../source-tree/index.ts';
import { createTempGitRepo } from '../../test-kit/index.ts';
import type { TempGitRepo } from '../../test-kit/index.ts';
import { PAGE_COMMITS, whenChanged } from './timeline.ts';
import type { ChangeList, ChangeQuestion, Defined, HistoryDeps } from './timeline.ts';

/** No case may wait without an end. */
const BOUND = { timeout: 60_000 } as const;

const SHIPPED = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');

const setup = createRealRunner({ decide: allowAll });
const engine = createGrammarEngine();
after(() => engine.dispose());

type After = { after(fn: () => Promise<void> | void): void };

interface World {
  readonly repo: TempGitRepo;
  readonly deps: HistoryDeps;
}

async function world(t: After): Promise<World> {
  const repo = await createTempGitRepo({ runner: setup });
  const modules = createModuleHost({ engine, roots: { repoRoot: repo.dir, userDir: path.join(repo.dir, '..', 'user'), builtinDir: SHIPPED, npmRoots: [] } });
  t.after(async () => {
    await modules.dispose();
    repo.cleanup();
  });
  const parse: HistoryDeps['parse'] = async (file, text, blob) => {
    const outcome = await modules.extract(file, text, blob);
    return outcome.kind === 'facts' ? outcome.facts.symbols : undefined;
  };
  // What the index holds of the working tree: each definition with its place among those of one name and kind.
  const definitions: HistoryDeps['definitions'] = async (name, only) => {
    const found: Defined[] = [];
    const files = (fs.readdirSync(repo.dir, { recursive: true }) as string[]).filter((file) => /\.[jt]s$/.test(file) && !file.startsWith('.git')).sort();
    for (const file of files) {
      if (only !== undefined && file !== only) continue;
      const symbols = (await parse(file, fs.readFileSync(path.join(repo.dir, file), 'utf8'), '0'.repeat(40))) ?? [];
      const same = (one: LocalSymbol, other: LocalSymbol): boolean => (one.qualifiedName ?? one.name) === (other.qualifiedName ?? other.name) && one.kind === other.kind;
      for (const symbol of symbols) {
        const qualifiedName = symbol.qualifiedName ?? symbol.name;
        if (symbol.name !== name && qualifiedName !== name) continue;
        const group = symbols.filter((each) => same(each, symbol));
        found.push({ path: file, qualifiedName, kind: symbol.kind, place: group.indexOf(symbol), of: group.length });
      }
    }
    return found;
  };
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  return { repo, deps: { repository: 'store', tree, shallow: () => false, definitions, parse } };
}

/** Commits the files and gives the id of the commit. */
async function commit(repo: TempGitRepo, message: string, files: Readonly<Record<string, string>>): Promise<string> {
  for (const [file, content] of Object.entries(files)) repo.write(file, content);
  await repo.git(['add', '-A']);
  await repo.git(['commit', '--quiet', '--no-verify', '--author=Zelda Quill <zq@example.invalid>', '-m', message]);
  return (await repo.git(['rev-parse', 'HEAD'])).trim();
}

async function answered({ repo, deps }: World, question: Omit<ChangeQuestion, 'worktree'>) {
  const found = await whenChanged(deps, { worktree: repo.dir, ...question });
  assert.equal(found.refused, undefined, 'the cursor is not refused');
  return found as Exclude<typeof found, { readonly refused: 'bad_cursor' }>;
}

const symbol = (name: string, file?: string) => ({ refs: [{ symbol: name, ...(file === undefined ? {} : { path: file }) }] });

async function onlyList(where: World, question: Omit<ChangeQuestion, 'worktree'>): Promise<ChangeList> {
  const { lists, gaps } = await answered(where, question);
  assert.equal(lists.length, 1, `one list, got ${JSON.stringify({ lists: lists.map((list) => list.path), gaps })}`);
  return lists[0] as ChangeList;
}

const ids = (list: ChangeList): string[] => list.commits.map((found) => found.id);

/** A function of three lines whose result is `value`. */
const fn = (name: string, value: number): string => `export function ${name}(): number {\n  return ${String(value)};\n}\n`;
/** Two functions with lines between them, so that a change of one is no change of the other. */
const two = (first: number, second: number): string => `${fn('alpha', first)}\n\n\n\n${fn('beta', second)}`;

describe('the commits of a symbol', () => {
  it('the span is the one in the commit', BOUND, async (t) => {
    const where = await world(t);
    const added = await commit(where.repo, 'add both', { 'a.ts': two(1, 1) });
    const second = await commit(where.repo, 'change beta', { 'a.ts': two(1, 2) });
    await commit(where.repo, 'change alpha', { 'a.ts': two(2, 2) });
    const fourth = await commit(where.repo, 'change beta again', { 'a.ts': two(2, 3) });
    // Thirty lines above the function, not committed: the index now has it thirty lines further down.
    where.repo.write('a.ts', `${'// a line\n'.repeat(30)}${two(2, 3)}`);

    const list = await onlyList(where, symbol('beta'));
    assert.equal(list.path, 'a.ts');
    assert.equal(list.symbol, 'beta');
    assert.deepEqual(ids(list), [fourth, second, added]);
    assert.equal(list.total, 3);
    assert.equal(list.uncommitted, true);
    assert.deepEqual(list.gaps, ['uncommitted_changes']);
  });

  it('a definition that is only in the working tree has no commit', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { 'a.ts': fn('alpha', 1) });
    where.repo.write('a.ts', `${fn('alpha', 1)}${fn('fresh', 2)}`);
    where.repo.write('new.ts', fn('newer', 3));

    for (const name of ['fresh', 'newer']) {
      const list = await onlyList(where, symbol(name));
      assert.deepEqual(ids(list), [], name);
      assert.equal(list.total, 0, name);
      assert.equal(list.uncommitted, true, name);
      assert.ok(list.gaps.includes('symbol_not_committed'), `${name}: ${list.gaps.join(', ')}`);
    }
  });

  it('a renamed function gives the commits up to its new name', BOUND, async (t) => {
    const where = await world(t);
    const body = (name: string, value: number): string => `export function ${name}(input: number): number {\n  const doubled = input * 2;\n  const tripled = input * 3;\n  return doubled + tripled + ${String(value)};\n}\n`;
    await commit(where.repo, 'add', { 'a.ts': body('former', 1) });
    await commit(where.repo, 'change', { 'a.ts': body('former', 2) });
    const renamed = await commit(where.repo, 'rename', { 'a.ts': body('present', 2) });
    const last = await commit(where.repo, 'change again', { 'a.ts': body('present', 3) });

    const list = await onlyList(where, symbol('present'));
    assert.deepEqual(ids(list), [last, renamed]);
    assert.equal(list.total, 2);
    assert.deepEqual(list.gaps, ['name_new']);

    const file = await onlyList(where, { refs: [{ path: 'a.ts' }] });
    assert.equal(file.total, 4, 'the file keeps all its commits');
  });

  it('two functions of one name in two files are two lists, and a path keeps to one', BOUND, async (t) => {
    const where = await world(t);
    const both = await commit(where.repo, 'add both', { 'a.ts': fn('load', 1), 'b.ts': fn('load', 1) });
    const other = await commit(where.repo, 'change b', { 'b.ts': fn('load', 2) });

    const { lists } = await answered(where, symbol('load'));
    assert.deepEqual(
      lists.map((list) => [list.path, ids(list)]).sort(),
      [
        ['a.ts', [both]],
        ['b.ts', [other, both]],
      ],
    );
    const one = await onlyList(where, symbol('load', 'b.ts'));
    assert.equal(one.path, 'b.ts');
    assert.deepEqual(ids(one), [other, both]);
  });

  it('two definitions of one name in one file are told apart by their place', BOUND, async (t) => {
    const where = await world(t);
    const twice = (first: number, second: number): string => `function dup() {\n  return ${String(first)};\n}\n\n\n\nfunction dup() {\n  return ${String(second)};\n}\n`;
    const added = await commit(where.repo, 'add', { 'a.js': twice(1, 1) });
    const second = await commit(where.repo, 'change the second', { 'a.js': twice(1, 2) });

    const { lists } = await answered(where, symbol('dup'));
    assert.deepEqual(lists.map(ids), [[added], [second, added]]);
    assert.deepEqual(lists.map((list) => list.gaps), [[], []]);

    // A third one in the working tree: the places of the commit may not be those of the index.
    where.repo.write('a.js', `function dup() {\n  return 0;\n}\n${twice(1, 2)}`);
    const moved = await answered(where, symbol('dup'));
    // The third place is not in the commit: that list is empty, and no gap speaks of what it can be.
    for (const list of moved.lists) assert.equal(list.gaps.includes('symbol_place_unsure'), list.commits.length > 0, list.gaps.join(', '));
    assert.equal(moved.lists.filter((list) => list.commits.length === 0).length, 1);

    // git does not give the commit, so no list is there to be one of a different definition.
    const missing: HistoryDeps['tree'] = {
      ...where.deps.tree,
      worktrees: () => where.deps.tree.worktrees(),
      timeline: () => Promise.reject(new SourceTreeError('commit_not_found', 'gone')),
    };
    const gone = await answered({ ...where, deps: { ...where.deps, tree: missing } }, symbol('dup'));
    for (const list of gone.lists) assert.equal(list.gaps.includes('symbol_place_unsure'), false, list.gaps.join(', '));
  });

  it('a definition that the working tree took away is still found in the commit, by its path', BOUND, async (t) => {
    const where = await world(t);
    const added = await commit(where.repo, 'add', { 'a.ts': fn('gone', 1) });
    where.repo.write('a.ts', fn('other', 1));
    const list = await onlyList(where, symbol('gone', 'a.ts'));
    assert.deepEqual(ids(list), [added]);
    assert.deepEqual(list.gaps, ['uncommitted_changes']);
  });

  it('a name that nothing has is a gap, and no list', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { 'a.ts': fn('alpha', 1) });
    for (const question of [symbol('nobody'), symbol('nobody', 'a.ts')]) {
      const found = await answered(where, question);
      assert.deepEqual(found.lists, []);
      assert.deepEqual(found.gaps, [{ code: 'symbol_not_found', about: 'nobody' }]);
    }
  });

  it('gives the history of the file where git gives none of the lines', BOUND, async (t) => {
    const where = await world(t);
    const added = await commit(where.repo, 'add both', { 'a.ts': two(1, 1) });
    const other = await commit(where.repo, 'change alpha', { 'a.ts': two(2, 1) });
    const { tree } = where.deps;
    const without: HistoryDeps['tree'] = {
      ...tree,
      worktrees: () => tree.worktrees(),
      timeline: (worktree, question) => (question.span === undefined ? tree.timeline(worktree, question) : Promise.reject(new SourceTreeError('git_failed', 'no -L'))),
    };
    const list = await onlyList({ ...where, deps: { ...where.deps, tree: without } }, symbol('beta'));
    assert.deepEqual(ids(list), [other, added]);
    assert.deepEqual(list.gaps, ['symbol_history_unavailable']);
  });

  it('does not say that the list is the history of the file where git gives that neither', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { 'a.ts': two(1, 1) });
    const { tree } = where.deps;
    const without: HistoryDeps['tree'] = {
      ...tree,
      worktrees: () => tree.worktrees(),
      timeline: () => Promise.reject(new SourceTreeError('git_failed', 'no log')),
    };
    const list = await onlyList({ ...where, deps: { ...where.deps, tree: without } }, symbol('beta'));
    assert.deepEqual(ids(list), []);
    assert.deepEqual(list.gaps, ['history_unavailable']);

    // The same where Atlas can not read the definitions of the commit. Another store, as the first question kept them.
    const unread = await onlyList({ ...where, deps: { ...where.deps, repository: 'other', tree: without, parse: () => Promise.resolve(undefined) } }, symbol('beta'));
    assert.deepEqual([ids(unread), unread.gaps], [[], ['history_unavailable']]);
  });

  it('pages a symbol ten at a time', BOUND, async (t) => {
    const where = await world(t);
    const made: string[] = [];
    for (let n = 0; n < PAGE_COMMITS + 2; n += 1) made.unshift(await commit(where.repo, `change ${String(n)}`, { 'a.ts': fn('load', n), 'b.ts': fn('load', 0) }));

    const { lists } = await answered(where, symbol('load'));
    const long = lists.find((list) => list.path === 'a.ts') as ChangeList;
    assert.deepEqual(ids(long), made.slice(0, PAGE_COMMITS));
    const rest = await onlyList(where, { ...symbol('load'), cursor: long.after(long.commits.length) as string });
    assert.equal(rest.path, 'a.ts');
    assert.deepEqual(ids(rest), made.slice(PAGE_COMMITS));
    assert.equal(rest.after(rest.commits.length), undefined);
    // A cursor of this list is none of another question.
    const other = await whenChanged(where.deps, { worktree: where.repo.dir, ...symbol('load', 'a.ts'), cursor: long.after(PAGE_COMMITS) as string });
    assert.equal(other.refused, 'bad_cursor');
  });
});

describe('what a list does not have', () => {
  it('says that git did not give all commits, and that a clone is shallow', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { 'a.ts': fn('alpha', 1) });
    const { tree } = where.deps;
    const cut: HistoryDeps['tree'] = {
      ...tree,
      worktrees: () => tree.worktrees(),
      timeline: async (worktree, question) => ({ ...(await tree.timeline(worktree, question)), ended: false }),
    };
    const list = await onlyList({ ...where, deps: { ...where.deps, tree: cut, shallow: () => true } }, { refs: [{ path: 'a.ts' }] });
    assert.equal(list.total, null);
    assert.equal(list.ended, false);
    assert.deepEqual(list.gaps, ['history_cut', 'shallow_clone']);
  });

  it('pages a list that did not end and is shorter than the limit of git', BOUND, async (t) => {
    const where = await world(t);
    for (let n = 1; n <= PAGE_COMMITS + 2; n += 1) await commit(where.repo, `change ${String(n)}`, { 'a.ts': fn('alpha', n) });
    const { tree } = where.deps;
    const cut: HistoryDeps['tree'] = {
      ...tree,
      worktrees: () => tree.worktrees(),
      timeline: async (worktree, question) => ({ ...(await tree.timeline(worktree, question)), ended: false }),
    };
    const asked = { ...where, deps: { ...where.deps, tree: cut } };
    const first = await onlyList(asked, { refs: [{ path: 'a.ts' }] });
    const cursor = first.after(first.commits.length) as string;
    const second = await onlyList(asked, { refs: [{ path: 'a.ts' }], cursor });
    for (const page of [first, second]) assert.deepEqual([page.total, page.ended, page.gaps], [null, false, ['history_cut']]);
    assert.deepEqual([first.commits.length, second.commits.length], [PAGE_COMMITS, 2]);
    assert.equal(second.after(second.commits.length), undefined);
  });

  it('says that git gave no history', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { 'a.ts': fn('alpha', 1) });
    const { tree } = where.deps;
    for (const [code, gap] of [
      ['git_failed', 'history_unavailable'],
      ['commit_not_found', 'commit_missing'],
    ] as const) {
      const failing: HistoryDeps['tree'] = { ...tree, worktrees: () => tree.worktrees(), timeline: () => Promise.reject(new SourceTreeError(code, 'refused')) };
      const list = await onlyList({ ...where, deps: { ...where.deps, tree: failing } }, { refs: [{ path: 'a.ts' }] });
      assert.deepEqual(ids(list), []);
      assert.equal(list.total, null);
      assert.deepEqual(list.gaps, [gap]);
    }
  });
});
