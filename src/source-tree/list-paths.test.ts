import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRealRunner, allowAll } from '../command-runner/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import { createFakeSourceTree, createSourceTree } from './index.ts';
import type { SourceTree, SourceTreeWorld } from './index.ts';

const WORLD: SourceTreeWorld = {
  committed: { 'kept.ts': 'k\n', 'deleted.ts': 'd\n', '.atlasignore': 'out/\n' },
  working: { 'new.ts': 'n\n', 'hidden.log': 'h\n', 'out/x.ts': 'x\n', 'node_modules/p/x.ts': 'p\n', 'deleted.ts': null },
  ignored: ['hidden.log'],
};

/** Tracked and new names, without what is ignored or left out; a tracked file stays a name when it is gone. */
const NAMES = ['.atlasignore', 'deleted.ts', 'kept.ts', 'new.ts'];

const listed = async (tree: SourceTree, worktree: string): Promise<string[]> => [...(await tree.listPaths(worktree))].sort();

describe('listPaths', () => {
  it('gives the names that the index rules accept, in the fake', async () => {
    assert.deepEqual(await listed(createFakeSourceTree(WORLD), '/fake'), NAMES);
  });

  it('gives the same names over a real repository', async (t) => {
    const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: WORLD });
    t.after(() => repo.cleanup());
    const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
    assert.deepEqual(await listed(tree, repo.dir), NAMES);
  });
});
