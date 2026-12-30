// The identity contract (./contract.ts) over each back-end of the Code Map, and the check of that contract for ids of a
// back-end. A second back-end gets one `defineIdentityContract` line with a subject of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

import { allowAll, createRealRunner } from '../../command-runner/index.ts';
import { openFactStore } from '../../fact-store/index.ts';
import type { Resolver } from '../../fact-store/index.ts';
import { createGovernor } from '../../governor/index.ts';
import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createIndexer } from '../../indexer/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../../test-kit/index.ts';
import { createAlphaBackEnd, createCodeMap } from '../index.ts';
import type { BackEnd, MapItem } from '../types.ts';
import { defineIdentityContract, foreignIdsIn } from './contract.ts';
import type { MakeIdentitySubject } from './contract.ts';

const MODULES_DIR = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');

/** A store without a precise resolver: the identities are those of the grammar tier. */
const noResolver: Resolver = async function* () {
  // resolves nothing
};

/** A real repository, its index built by the real Indexer with the shipped language modules, and the alpha over it. */
const makeAlpha: MakeIdentitySubject = async (files) => {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: files } });
  const tmp = makeTempDir();
  const clock = new FakeClock(1000);
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  const engine = createGrammarEngine();
  let builds = 0;
  /** A store of its own folder and an Indexer that has read nothing into it. */
  const openIndex = async () => {
    builds += 1;
    const store = await openFactStore(
      path.join(tmp.path, `store-${String(builds)}`),
      { resolver: noResolver, clock, gitHas: () => Promise.resolve(true) },
      { repo: 'toy', version: 'test' },
    );
    const indexer = createIndexer({
      tenant: 'test',
      tree,
      store,
      engine,
      roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: MODULES_DIR, npmRoots: [] },
      governor: createGovernor({ clock }),
      clock,
    });
    await indexer.build(repo.dir);
    return { store, indexer };
  };
  let index = await openIndex();
  const closeIndex = async (): Promise<void> => {
    await index.indexer.stop();
    await index.store.close();
  };

  return {
    backEnd: createAlphaBackEnd({
      reader: (worktree) => index.store.at(worktree),
      tree,
      state: () => Promise.resolve({ version: 'test', tiers: ['grammar'], stored: true, unread: [], unsure: false }),
    }),
    worktree: repo.dir,
    knows: { functionOverloads: 'each', methodOverloads: 'each' },
    write: (changed) => {
      for (const [name, text] of Object.entries(changed)) repo.write(name, text);
      return Promise.resolve();
    },
    move: (from, to) => {
      fs.mkdirSync(path.dirname(path.join(repo.dir, to)), { recursive: true });
      fs.renameSync(path.join(repo.dir, from), path.join(repo.dir, to));
      return Promise.resolve();
    },
    reindex: async (scope) => {
      if (scope !== 'full') {
        await index.indexer.build(repo.dir);
        return;
      }
      await closeIndex();
      index = await openIndex();
    },
    close: async () => {
      await closeIndex();
      await engine.dispose();
      tmp.cleanup();
      repo.cleanup();
    },
  };
};

defineIdentityContract('alpha', makeAlpha);

describe('the check of the contract for ids of a back-end', () => {
  const HASH = '0123456789abcdef'.repeat(2);
  const item: MapItem = {
    name: 'load',
    identity: { repo: 'toy', path: 'a.ts', qualifiedName: 'load', kind: 'function' },
    kind: 'function',
    path: 'a.ts',
    span: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 },
    tier: 'grammar',
    confidence: 'EXTRACTED',
    handle: `sym/a.ts/${'0123456789'.repeat(4)}/0`,
  };

  test('each form of an id of codegraph is found, in a nested field and inside a longer text', () => {
    for (const id of [`method:${HASH}`, `type_alias:${HASH}`, 'file:src/a.ts', 'route:src/server.ts:12:GET:/users/:id']) {
      const answer = { results: { items: [{ ...item, at: { note: `the node ${id} was asked` } }] } };
      assert.equal(foreignIdsIn(answer).length, 1, id);
    }
  });

  test('an id is found in the name of a field, and behind the encoding of a cursor', () => {
    assert.deepEqual(foreignIdsIn({ uses: { [`function:${HASH}`]: 1 } }), [`function:${HASH}`]);
    const cursor = `0123456789abcdef.${Buffer.from(JSON.stringify({ key: ['a.ts', `class:${HASH}`] })).toString('base64url')}`;
    assert.deepEqual(foreignIdsIn({ more: cursor }), [`class:${HASH}`]);
  });

  test("Atlas's own handles, names and addresses are no ids of a back-end", () => {
    const answer = { results: { items: [item] }, sdk: ['node:24.0.0', 'node:fs#readFileSync'], source: 'file:///usr/share/doc', kind: 'file' };
    assert.deepEqual(foreignIdsIn(answer), []);
  });

  test('a back-end that gives its own id as a handle is found in an answer of the Code Map', async (t) => {
    const worktree = makeTempDir();
    t.after(() => worktree.cleanup());
    const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [] };
    const own: BackEnd = {
      id: 'alpha',
      status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
      resolve: () => Promise.resolve({ ...read, targets: [], capped: false }),
      dependents: () => Promise.resolve({ ...read, uses: [], capped: false }),
      answer: () => Promise.resolve({ ...read, targets: [], items: [{ ...item, handle: `function:${HASH}` }], capped: false }),
    };
    const answer = await createCodeMap({ backEnds: { alpha: own } }).ask({ kind: 'definitions', target: { symbol: 'load' } }, { worktree: worktree.path });
    assert.deepEqual(foreignIdsIn(answer), [`function:${HASH}`]);
  });
});
