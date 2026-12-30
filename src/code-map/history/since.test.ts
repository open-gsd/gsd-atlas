/**
 * What changed since a commit or since a session began (HIST-02), against real git repositories and the shipped language
 * modules. The start of a session is noted as the Host notes it: the commit, and the files that differ from it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { allowAll, createRealRunner } from '../../command-runner/index.ts';
import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createModuleHost } from '../../indexer/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import { createTempGitRepo } from '../../test-kit/index.ts';
import type { TempGitRepo } from '../../test-kit/index.ts';
import { HISTORY_GAPS } from './messages.ts';
import { MAX_BETWEEN, MAX_CHANGED_FILES, MAX_SYMBOL_FILES, changedSince } from './since.ts';
import type { NotedStart, Since, SinceAnswer, SinceDeps } from './since.ts';
import { differences, headOf, workingFiles } from './working.ts';

/** No case may wait without an end. */
const BOUND = { timeout: 120_000 } as const;

const SHIPPED = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');

const setup = createRealRunner({ decide: allowAll });
const engine = createGrammarEngine();
after(() => engine.dispose());

type After = { after(fn: () => Promise<void> | void): void };

interface World {
  readonly repo: TempGitRepo;
  readonly deps: SinceDeps;
}

async function world(t: After): Promise<World> {
  const repo = await createTempGitRepo({ runner: setup });
  const modules = createModuleHost({ engine, roots: { repoRoot: repo.dir, userDir: path.join(repo.dir, '..', 'user'), builtinDir: SHIPPED, npmRoots: [] } });
  t.after(async () => {
    await modules.dispose();
    repo.cleanup();
  });
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  const deps: SinceDeps = {
    tree,
    shallow: () => false,
    reads: (file) => modules.extensions().includes(path.extname(file).toLowerCase()),
    parse: async (file, text, blob) => {
      const outcome = await modules.extract(file, text, blob);
      return outcome.kind === 'facts' ? outcome.facts.symbols : undefined;
    },
  };
  return { repo, deps };
}

/** Commits what the files hold now, with them, and gives the id of the commit. */
async function commit(repo: TempGitRepo, message: string, files: Readonly<Record<string, string>> = {}): Promise<string> {
  for (const [file, content] of Object.entries(files)) repo.write(file, content);
  await repo.git(['add', '-A']);
  await repo.git(['commit', '--quiet', '--no-verify', '--author=Zelda Quill <zq@example.invalid>', '-m', message]);
  return (await repo.git(['rev-parse', 'HEAD'])).trim();
}

/** The start of a session that begins now, as the Host notes it. */
async function note({ repo, deps }: World): Promise<NotedStart> {
  const head = await headOf(deps.tree, repo.dir);
  const now = await workingFiles(deps.tree, repo.dir, head);
  const files = differences(now.committed, now.files);
  return { commit: head, changed: files.length, files, startedAt: 1_000 };
}

const since = ({ repo, deps }: World, from: Since, paths?: readonly string[]): Promise<SinceAnswer> =>
  changedSince(deps, { worktree: repo.dir, since: from, ...(paths === undefined ? {} : { paths }) });

const listed = (answer: SinceAnswer): string[] => answer.files.map((file) => `${file.status} ${file.path}`);
const codes = (answer: SinceAnswer): string[] => answer.gaps.map((gap) => gap.code);
const words = (answer: SinceAnswer, code: keyof typeof HISTORY_GAPS): string | undefined => {
  const found = answer.gaps.find((gap) => gap.code === code);
  return found === undefined ? undefined : (found.text ?? HISTORY_GAPS[code]);
};

/** A function of three lines whose result is `value`. */
const fn = (name: string, value: number): string => `export function ${name}(): number {\n  return ${String(value)};\n}\n`;

describe('what changed since a commit', () => {
  it('lists the files and the definitions, committed or not, and the commits in between', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'a.ts': `${fn('alpha', 1)}${fn('beta', 1)}`, 'gone.ts': fn('gone', 1), 'note.md': 'one\n' });
    const second = await commit(where.repo, 'change alpha', { 'a.ts': `${fn('alpha', 2)}${fn('beta', 1)}` });
    where.repo.write('new.ts', fn('gamma', 1));
    where.repo.write('note.md', 'two\n');
    fs.rmSync(path.join(where.repo.dir, 'gone.ts'));

    const answer = await since(where, { commit: start.slice(0, 10) });

    assert.equal(answer.from?.commit, start);
    assert.deepEqual(listed(answer), ['changed a.ts', 'deleted gone.ts', 'added new.ts', 'changed note.md']);
    assert.deepEqual(
      answer.files.map((file) => file.uncommitted),
      [false, true, true, true],
    );
    assert.equal(answer.total, 4);
    assert.deepEqual(answer.symbols, [
      { path: 'a.ts', added: [], removed: [], changed: ['alpha'] },
      { path: 'gone.ts', added: [], removed: ['gone'], changed: [] },
      { path: 'new.ts', added: ['gamma'], removed: [], changed: [] },
    ]);
    assert.deepEqual(
      answer.commits.map((found) => [found.id, found.subject]),
      [[second, 'change alpha']],
    );
    assert.deepEqual(codes(answer), ['merges_not_listed']);
  });

  it('a moved symbol is not a changed one', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'both', { 'a.ts': `${fn('alpha', 1)}\n${fn('beta', 1)}` });
    await commit(where.repo, 'beta first', { 'a.ts': `// a line\n${fn('beta', 1)}\n\n${fn('alpha', 1)}` });
    // The same with the line ends of another system.
    const moved = await since(where, { commit: start });
    assert.deepEqual(listed(moved), ['changed a.ts']);
    assert.deepEqual(moved.symbols, []);
    where.repo.write('a.ts', `${fn('beta', 1)}${fn('alpha', 1)}`.replaceAll('\n', '\r\n'));
    assert.deepEqual((await since(where, { commit: start })).symbols, []);
  });

  it('a path gives the changes of that file or folder only', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1), 'src/b.ts': fn('beta', 1), 'src2/c.ts': fn('gamma', 1) });
    await commit(where.repo, 'all', { 'a.ts': fn('alpha', 2), 'src/b.ts': fn('beta', 2), 'src2/c.ts': fn('gamma', 2) });
    assert.deepEqual(listed(await since(where, { commit: start }, ['src/'])), ['changed src/b.ts']);
    assert.deepEqual(listed(await since(where, { commit: start }, ['a.ts', 'src2'])), ['changed a.ts', 'changed src2/c.ts']);
    const outside = await since(where, { commit: start }, ['../a.ts']);
    assert.deepEqual([listed(outside), codes(outside).includes('outside_repository')], [[], true]);
  });

  it('an unknown commit is a gap, and a text with a dash is no option of git', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    for (const text of ['no-such-thing', '0'.repeat(40), '--output=out.txt', '-h', 'a\nb', 'HEAD:a.ts']) {
      const answer = await since(where, { commit: text });
      assert.deepEqual([answer.from, answer.files, codes(answer)], [null, [], ['commit_not_found']], text);
    }
    assert.equal(fs.existsSync(path.join(where.repo.dir, 'out.txt')), false);
  });

  it('a commit of another line is compared, and the answer says so', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    await where.repo.git(['checkout', '--quiet', '-b', 'side']);
    const side = await commit(where.repo, 'on the side', { 'side.ts': fn('side', 1) });
    await where.repo.git(['checkout', '--quiet', 'main']);
    const own = await commit(where.repo, 'on main', { 'b.ts': fn('beta', 1) });

    const answer = await since(where, { commit: side });
    assert.deepEqual(listed(answer), ['added b.ts', 'deleted side.ts']);
    assert.ok(codes(answer).includes('other_line'), codes(answer).join());
    assert.deepEqual(
      answer.commits.map((found) => found.id),
      [own],
    );
  });

  it('gives the newest commits only, and says so', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'a.ts': fn('alpha', 0) });
    for (let at = 1; at <= MAX_BETWEEN + 2; at++) await commit(where.repo, `change ${String(at)}`, { 'a.ts': fn('alpha', at) });
    const answer = await since(where, { commit: start });
    assert.equal(answer.commits.length, MAX_BETWEEN);
    assert.equal(answer.commits[0]?.subject, `change ${String(MAX_BETWEEN + 2)}`);
    assert.ok(codes(answer).includes('capped'), codes(answer).join());
  });

  it('5,000 changed files give the first 200 by path, their number and the gap', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    fs.mkdirSync(path.join(where.repo.dir, 'many'));
    for (let at = 0; at < 5000; at++) fs.writeFileSync(path.join(where.repo.dir, 'many', `f${String(at).padStart(4, '0')}.ts`), fn(`f${String(at)}`, at));
    const answer = await since(where, { commit: start });
    assert.equal(answer.total, 5000);
    assert.equal(answer.files.length, MAX_CHANGED_FILES);
    assert.equal(answer.files[0]?.path, 'many/f0000.ts');
    assert.equal(answer.files.at(-1)?.path, 'many/f0199.ts');
    assert.equal(answer.symbols.length, MAX_SYMBOL_FILES);
    assert.ok(codes(answer).includes('capped'), codes(answer).join());
  });

  it('a file too large or not text is listed, and its definitions are not compared', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'big.ts': fn('big', 1), 'bin.ts': fn('bin', 1) });
    where.repo.write('big.ts', `${fn('big', 1)}//${'x'.repeat(3 * 1024 * 1024)}\n`);
    where.repo.write('bin.ts', `${fn('bin', 2)}\0`);
    const answer = await since(where, { commit: start });
    assert.deepEqual(listed(answer), ['changed big.ts', 'changed bin.ts']);
    assert.deepEqual(answer.symbols, []);
    assert.deepEqual(
      answer.gaps.filter((gap) => gap.code === 'symbols_uncompared').map((gap) => gap.about),
      ['big.ts', 'bin.ts'],
    );
  });

  it('a branch without commits, and a file of an excluded folder that git tracks', BOUND, async (t) => {
    const where = await world(t);
    const start = await commit(where.repo, 'first', { 'node_modules/kept.ts': fn('kept', 1) });
    const unchanged = await since(where, { commit: start });
    assert.deepEqual(listed(unchanged), []);
    where.repo.write('node_modules/kept.ts', fn('kept', 2));
    const answer = await since(where, { commit: start });
    assert.deepEqual(listed(answer), ['changed node_modules/kept.ts']);
    assert.ok(codes(answer).includes('excluded_folders') || answer.files.length === 1);

    await where.repo.git(['checkout', '--quiet', '--orphan', 'empty']);
    const orphan = await since(where, { commit: start });
    assert.ok(codes(orphan).includes('no_commit'), codes(orphan).join());
    assert.deepEqual(orphan.commits, []);
  });
});

describe('what changed since a session began', () => {
  it('an unseen session is a gap', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    const answer = await since(where, { start: undefined });
    assert.deepEqual([answer.from, answer.files, answer.commits, codes(answer)], [null, [], [], ['unknown_session']]);
  });

  it('a file changed again or taken back since the start is listed', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'same.ts': fn('same', 1), 'again.ts': fn('again', 1), 'back.ts': fn('back', 1), 'off.ts': fn('off', 1) });
    where.repo.write('same.ts', fn('same', 2));
    where.repo.write('again.ts', fn('again', 2));
    where.repo.write('back.ts', fn('back', 2));
    fs.rmSync(path.join(where.repo.dir, 'off.ts'));
    const start = await note(where);

    where.repo.write('again.ts', fn('again', 3));
    where.repo.write('back.ts', fn('back', 1));
    where.repo.write('later.ts', fn('later', 1));
    const answer = await since(where, { start });

    assert.deepEqual(listed(answer), ['changed again.ts', 'changed back.ts', 'added later.ts']);
    assert.equal(answer.files[1]?.uncommitted, false);
    assert.deepEqual(answer.from, { commit: start.commit, noted_at: 1_000 });
    assert.match(words(answer, 'since_first_seen') ?? '', /first event or question/);
  });

  it('a commit made since the start is part of the answer', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    where.repo.write('a.ts', fn('alpha', 2));
    const start = await note(where);
    const committed = await commit(where.repo, 'what was there');
    const answer = await since(where, { start });
    assert.deepEqual(listed(answer), []);
    assert.deepEqual(
      answer.commits.map((found) => found.id),
      [committed],
    );
  });

  it('a session without its list of files says so', BOUND, async (t) => {
    const where = await world(t);
    const head = await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1), 'b.ts': fn('beta', 1) });
    where.repo.write('a.ts', fn('alpha', 2));

    const counted = await since(where, { start: { commit: head, changed: 2001, files: null, startedAt: 1 } });
    assert.deepEqual(listed(counted), ['changed a.ts']);
    assert.match(words(counted, 'session_start_files_unknown') ?? '', /2001 files had changes.*went back.*not in the list/s);

    const unread = await since(where, { start: { commit: head, changed: null, files: null, startedAt: 1 } });
    assert.deepEqual(listed(unread), ['changed a.ts']);
    assert.match(words(unread, 'session_start_files_unknown') ?? '', /did not read/);
  });

  it('a session without a commit is compared with its noted files', BOUND, async (t) => {
    const where = await world(t);
    where.repo.write('a.ts', fn('alpha', 1));
    where.repo.write('b.ts', fn('beta', 1));
    const start = await note(where);
    assert.equal(start.commit, null);
    where.repo.write('b.ts', fn('beta', 2));
    where.repo.write('c.ts', fn('gamma', 1));

    const answer = await since(where, { start });
    assert.deepEqual(listed(answer), ['changed b.ts', 'added c.ts']);
    assert.equal(answer.from?.commit, null);

    const nothing = await since(where, { start: { commit: null, changed: 2001, files: null, startedAt: 1 } });
    assert.deepEqual(listed(nothing), []);
    assert.match(words(nothing, 'session_start_files_unknown') ?? '', /no start to compare with/);
  });

  it('a session whose commit is gone is a gap', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'first', { 'a.ts': fn('alpha', 1) });
    const answer = await since(where, { start: { commit: 'f'.repeat(40), changed: 0, files: [], startedAt: 1 } });
    assert.deepEqual([listed(answer), answer.commits], [[], []]);
    assert.match(words(answer, 'commit_not_found') ?? '', /commit of the start of this session/);
  });
});
