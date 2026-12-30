/**
 * The TypeScript 7 side of the worker on its own (plan 06-24): the backend over an installed TypeScript 7.1, asked
 * directly. What both compilers answer alike is the contract in resolver.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { installTypeScript7, installTypeScript7Program, makeTempDir, realPath } from '../../test-kit/index.ts';
import type { FoundRelation } from './relations.ts';
import { createSevenBackend } from './worker-7.ts';
import type { CompilerBackend } from './worker.ts';

const TSCONFIG = JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext', strict: true, target: 'es2022' }, include: ['src'] }, null, 2);

const cleanups: Array<() => void> = [];
after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});

interface Project {
  readonly root: string;
  readonly side: CompilerBackend;
  write(rel: string, text: string): void;
  remove(rel: string): void;
}

/** A repository holding `files`, with TypeScript 7.1 installed, and the backend over it. */
function project(files: Readonly<Record<string, string>>): Project {
  const tmp = makeTempDir();
  const root = realPath(tmp.path);
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  installTypeScript7Program(root);
  const side = createSevenBackend(installTypeScript7(root), root);
  assert.ok(side !== undefined, 'the installed TypeScript 7 must start');
  cleanups.push(() => tmp.cleanup(), () => side.close());
  return { root, side, write, remove: (rel) => fs.rmSync(path.join(root, rel)) };
}

/** The relations of `files`, and what the side reported for the request. */
function relationsOf(side: CompilerBackend, files: readonly string[], config = 'tsconfig.json') {
  const found: FoundRelation[] = [];
  const result = side.relations(config, files, (relation) => found.push(relation));
  return { found, result };
}

describe('TypeScript 7 relations', () => {
  const merged = [
    ...Array.from({ length: 70 }, (_, index) => `export interface Store { m${String(index)}?(): void; }`),
    'export class Memory implements Store {}',
    '',
  ].join('\n');

  it('a merged interface is cut at 64 declarations', () => {
    const { side } = project({ 'tsconfig.json': TSCONFIG, 'src/store.cts': merged });
    const { found, result } = relationsOf(side, ['src/store.cts']);
    assert.deepEqual(result, { answered: 1 });
    assert.deepEqual(
      found.map((item) => [item.from.name, item.relation, item.to.row]),
      Array.from({ length: 64 }, (_, index) => ['Memory', 'implements', index]),
    );
  });

  it('only path, position, name and kind leave the worker, and a file the project does not hold adds nothing', () => {
    const source = 'export class A {}\nexport class B extends A {}\n';
    const { side } = project({ 'tsconfig.json': TSCONFIG, 'src/a.cts': source, 'src/empty.cts': 'export const none = 1;\n' });
    const { found, result } = relationsOf(side, ['src/empty.cts', 'src/a.cts', 'src/missing.cts']);
    assert.deepEqual(result, { answered: 1 });
    assert.deepStrictEqual(found, [
      {
        from: { path: 'src/a.cts', row: 1, col: 13, name: 'B', kind: 'ClassDeclaration', startRow: 1, startCol: 0, endRow: 1, endCol: 27 },
        to: { path: 'src/a.cts', row: 0, col: 13, name: 'A', kind: 'ClassDeclaration', startRow: 0, startCol: 0, endRow: 0, endCol: 17 },
        relation: 'extends',
      },
    ]);
  });
});
