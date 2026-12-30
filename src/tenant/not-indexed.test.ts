/**
 * The look of a question for source files that the index does not hold, over a real repository: which files count, who
 * gets them and what the Indexer is told.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { okEnvelope } from '../facts/index.ts';
import type { Envelope, PendingFile } from '../facts/index.ts';
import { createIndexer } from '../indexer/index.ts';
import type { IndexerDeps } from '../indexer/index.ts';
import { buildOk, makeTenantWorld, request } from './harness.test.ts';
import type { ReadView, Tenant, TenantDeps } from './index.ts';

const builtin = path.resolve(import.meta.dirname, '..', '..', 'modules');
const source = (name: string): string => `export const ${name} = 1;\n`;
/** Over the cap that these cases give the Indexer. */
const LARGE = `${'// a long comment\n'.repeat(40)}export const large = 1;\n`;
const MAX_FILE_BYTES = 200;

const FILES: Readonly<Record<string, string>> = {
  'a.ts': source('a'),
  'gone.ts': source('gone'),
  'large.ts': LARGE,
  '.gitignore': 'ignored.ts\n',
  '.atlasignore': 'kept-out/\n',
  '.gitattributes': 'made.ts linguist-generated\n',
  'made.ts': source('made'),
};

async function built(t: TestContext, overrides: Partial<TenantDeps> = {}) {
  const world = await makeTenantWorld(t, FILES);
  const roots = { repoRoot: world.repo.dir, userDir: path.join(world.tmp.path, 'user'), builtinDir: builtin, npmRoots: [] };
  const given = { roots, indexer: { maxFileBytes: MAX_FILE_BYTES }, ...overrides };
  const leader = await world.open(given);
  await buildOk(leader, world.repo);
  const dir = world.repo.dir;
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  return { world, dir, leader, write, follower: () => world.open(given) };
}

/** What a question of `tenant` finds, and the files of the index as it read them. */
async function look(tenant: Tenant, dir: string, pending?: readonly PendingFile[]) {
  let found: { readonly added: readonly string[]; readonly held: readonly string[] } | undefined;
  const use = async (view: ReadView): Promise<Envelope> => {
    const { data: files } = await view.at(dir).files();
    assert.equal(typeof view.notIndexed, 'function', 'the tenant lends the look');
    const added = await view.notIndexed!(dir, files, new AbortController().signal);
    found = { added, held: [...files.keys()].sort() };
    return okEnvelope('gsd-atlas.probe/1', {}, []);
  };
  const turn = (work: () => Promise<Envelope>) => work();
  const asked = request('code_impact', { repo: dir });
  const reply = pending === undefined ? await tenant.withReader(asked, dir, turn, use) : await tenant.withPending(asked, dir, turn, pending, use);
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return found!;
}

/** Test-only ceiling on how long a state may take to come about on a busy machine. */
const CEILING_MS = 60_000;

async function until(label: string, check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + CEILING_MS;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
}

describe('the look for files that the index does not hold', () => {
  it('finds new source files, and no file that the Indexer leaves out', async (t) => {
    const { dir, leader, write, follower } = await built(t);
    const reads = await follower();
    for (const file of ['new.ts', 'ignored.ts', 'kept-out/x.ts', 'node_modules/p/x.ts', 'notes.md']) write(file, source('n'));
    write('large-new.ts', LARGE);
    write('binary.ts', 'a\0b');
    write('closed.ts', source('closed'));
    fs.chmodSync(path.join(dir, 'closed.ts'), 0o000);
    fs.rmSync(path.join(dir, 'gone.ts'));

    // A follower reads the same store and worktree. It has no Indexer, so nothing is handed over.
    const followed = await look(reads, dir);
    assert.deepEqual(followed.added, ['new.ts']);
    assert.deepEqual((await look(reads, dir)).added, ['new.ts']);

    assert.deepEqual((await look(leader, dir)).added, ['new.ts']);
    // The leader handed it to its Indexer, so a later question has it with no event of the watcher.
    await until('the new file in the index', async () => (await look(leader, dir)).held.includes('new.ts'));
    assert.deepEqual((await look(leader, dir)).added, []);
  });

  it('counts no file that was handed in, also one that the content takes away', async (t) => {
    const { dir, leader, write, follower } = await built(t);
    const reads = await follower();
    write('new.ts', source('n'));
    const asked = await look(reads, dir, [
      { path: 'a.ts', content: null },
      { path: 'new.ts', content: source('given') },
      { path: 'only-given.ts', content: source('g') },
    ]);
    assert.deepEqual(asked.added, []);
    assert.equal(asked.held.includes('a.ts'), false);
    assert.equal(asked.held.includes('only-given.ts'), true);
    assert.deepEqual((await look(leader, dir, [{ path: 'b.ts', content: source('b') }])).added, ['new.ts']);
  });

  it('counts no file that the Indexer left out, while it has the content that was tried', async (t) => {
    // The id that git gives the content of `broken.ts`.
    const text = source('broken');
    const hash = createHash('sha1').update(`blob ${String(Buffer.byteLength(text))}\0${text}`).digest('hex');
    const factory = (deps: IndexerDeps) => ({ ...createIndexer(deps), leftOut: () => new Map([['broken.ts', hash]]) });
    const { dir, leader, write } = await built(t, { indexerFactory: factory });
    write('broken.ts', text);
    write('new.ts', source('n'));
    assert.deepEqual((await look(leader, dir)).added, ['new.ts']);
    write('broken.ts', source('mended'));
    assert.deepEqual((await look(leader, dir)).added.includes('broken.ts'), true);
  });
});
