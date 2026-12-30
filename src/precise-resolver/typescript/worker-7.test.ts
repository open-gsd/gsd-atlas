/**
 * The TypeScript 7 side of the worker on its own (plan 06-24): the backend over an installed TypeScript 7.1, asked
 * directly. What both compilers answer alike is the contract in resolver.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { installTypeScript7, installTypeScript7Program, makeTempDir, realPath } from '../../test-kit/index.ts';
import type { Site, Target } from './protocol.ts';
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
  /** The ids of the snapshots the native program holds open for this backend. */
  snapshots(): number[];
  write(rel: string, text: string): void;
  remove(rel: string): void;
}

/**
 * The snapshots the started interfaces of the package in `dir` hold open. The package's own `API` is watched: it keeps
 * each snapshot it gave out until that snapshot is disposed. The test loads the same module the backend does.
 */
function watchSnapshots(dir: string): () => number[] {
  const load = createRequire(path.join(dir, 'package.json'));
  const { API } = load(load.resolve('typescript/sync')) as { API: { prototype: object } };
  const create = Object.getOwnPropertyDescriptor(API.prototype, 'createSnapshot');
  const read = create?.get;
  assert.ok(read !== undefined, 'the interface has no createSnapshot to watch');
  const started = new Set<{ readonly activeSnapshots: ReadonlyMap<number, unknown> }>();
  Object.defineProperty(API.prototype, 'createSnapshot', {
    configurable: true,
    get(this: { readonly activeSnapshots: ReadonlyMap<number, unknown> }): unknown {
      started.add(this);
      return read.call(this) as unknown;
    },
  });
  return () => [...started].flatMap((api) => [...api.activeSnapshots.keys()]);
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
  const dir = installTypeScript7(root);
  const snapshots = watchSnapshots(dir);
  const side = createSevenBackend(dir, root);
  assert.ok(side !== undefined, 'the installed TypeScript 7 must start');
  cleanups.push(() => tmp.cleanup(), () => side.close());
  return { root, side, snapshots, write, remove: (rel) => fs.rmSync(path.join(root, rel)) };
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

/** The site of the first `name(` in `text`, the file `file`: its row and its column in UTF-16 units. */
function siteIn(file: string, text: string, name: string): Site {
  const rows = text.replace(/^\uFEFF/, '').split('\n');
  const row = rows.findIndex((line) => line.includes(`${name}(`));
  assert.ok(row >= 0, `${name}( is in ${file}`);
  return { path: file, row, col: (rows[row] ?? '').indexOf(`${name}(`), name };
}

/** The targets of one site, as the side answers them. */
function targetsAt(side: CompilerBackend, site: Site, config = 'tsconfig.json'): Target[] {
  const out: Target[] = [];
  assert.equal(
    side.resolve(config, [site], (_site, targets) => out.push(...targets)),
    undefined,
  );
  return out;
}

const pathsAt = (side: CompilerBackend, site: Site, config?: string): string[] => targetsAt(side, site, config).map((target) => target.path);

const HELPER = 'export function helper(n: number): number {\n  return n;\n}\n';
const USE = "import { helper } from './helper.cjs';\nexport const used = helper(1);\n";

describe('TypeScript 7 updates', () => {
  const files = { 'tsconfig.json': TSCONFIG, 'src/helper.cts': HELPER, 'src/use.cts': USE };
  const call = siteIn('src/use.cts', USE, 'helper');

  it('an edit is seen by the next question', () => {
    const { side, write, snapshots } = project(files);
    assert.deepEqual(targetsAt(side, call).map((target) => [target.path, target.row]), [['src/helper.cts', 0]]);
    const cold = side.status().reads;
    assert.ok(cold !== undefined && cold >= 3, `the first question reads the project and its libraries: ${String(cold)}`);
    const [before] = snapshots();

    write('src/helper.cts', `// edited\n${HELPER}`);
    side.update(['src/helper.cts'], []);
    assert.deepEqual(snapshots(), [before], 'nothing is updated before a question needs it');
    assert.deepEqual(targetsAt(side, call).map((target) => [target.path, target.row]), [['src/helper.cts', 1]]);
    assert.equal(side.status().reads, 1, 'only the edited file is read again');
    assert.equal(snapshots().length, 1);
    assert.notEqual(snapshots()[0], before);
  });

  it('a path no program holds reads nothing', () => {
    const { side, write } = project(files);
    targetsAt(side, call);
    side.status();
    write('scripts/tool.cjs', 'module.exports = 1;\n');
    side.update(['scripts/tool.cjs'], []);
    assert.deepEqual(pathsAt(side, call), ['src/helper.cts']);
    assert.equal(side.status().reads, 0);
  });

  it('ten updates leave one snapshot open', () => {
    const { side, write, snapshots } = project(files);
    targetsAt(side, call);
    for (let edit = 1; edit <= 10; edit += 1) {
      write('src/helper.cts', `${'//\n'.repeat(edit)}${HELPER}`);
      side.update(['src/helper.cts'], []);
      assert.equal(targetsAt(side, call)[0]?.row, edit);
      assert.equal(snapshots().length, 1, `after ${String(edit)} updates`);
    }
  });

  it('after an edit of one file only the snapshot of its project is updated', () => {
    const { side, write, snapshots } = project({
      'a/tsconfig.json': TSCONFIG,
      'a/src/helper.cts': HELPER,
      'a/src/use.cts': USE,
      'b/tsconfig.json': TSCONFIG,
      'b/src/helper.cts': HELPER,
      'b/src/use.cts': USE,
    });
    const inA = siteIn('a/src/use.cts', USE, 'helper');
    const inB = siteIn('b/src/use.cts', USE, 'helper');
    targetsAt(side, inA, 'a/tsconfig.json');
    const [first] = snapshots();
    targetsAt(side, inB, 'b/tsconfig.json');
    const second = snapshots().find((id) => id !== first);
    side.status();

    write('a/src/helper.cts', `// edited\n${HELPER}`);
    side.update(['a/src/helper.cts'], []);
    assert.equal(targetsAt(side, inA, 'a/tsconfig.json')[0]?.row, 1);
    assert.equal(targetsAt(side, inB, 'b/tsconfig.json')[0]?.row, 0);
    assert.equal(side.status().reads, 1);
    assert.equal(snapshots().length, 2);
    assert.ok(snapshots().includes(second as number), 'the snapshot of b is the one it was');
    assert.ok(!snapshots().includes(first as number), 'the old snapshot of a is disposed');

    // The same for the project opened later: the one opened first hears nothing of an edit it has no part in.
    const [keptA] = snapshots().filter((id) => id !== second);
    write('b/src/helper.cts', `// edited\n${HELPER}`);
    side.update(['b/src/helper.cts'], []);
    assert.equal(targetsAt(side, inA, 'a/tsconfig.json')[0]?.row, 1);
    assert.equal(targetsAt(side, inB, 'b/tsconfig.json')[0]?.row, 1);
    assert.ok(snapshots().includes(keptA as number), 'the snapshot of a is the one it was');
    assert.equal(side.status().reads, 1);
  });

  it('a removed config is reported unreadable and its snapshot is disposed', () => {
    const { side, remove, snapshots } = project(files);
    targetsAt(side, call);
    remove('tsconfig.json');
    side.update(['tsconfig.json'], []);
    const failure = side.resolve('tsconfig.json', [call], () => assert.fail('nothing to answer'));
    assert.equal(failure?.code, 'config_unreadable');
    assert.deepEqual(snapshots(), []);
  });
});

describe('TypeScript 7 positions', () => {
  // An astral character, a letter with a combining mark and an emoji stand before the declaration and before each call.
  const lead = 'const s = "\u{1F600} e\u0301 \u{20BB7}"; ';
  const helper = `export function helper(n: number): number {\n  return n;\n}\n${lead}export function after(): void {}\n`;
  const use = `import { helper, after } from './helper.cjs';\n${lead}helper(1); after();\n`;

  for (const [label, mark, ending] of [
    ['LF line ends', '', '\n'],
    ['a byte-order mark', '\uFEFF', '\n'],
    ['CRLF line ends', '', '\r\n'],
    ['a byte-order mark and CRLF line ends', '\uFEFF', '\r\n'],
  ] as const) {
    it(`columns are UTF-16 with TypeScript 7 too: ${label}`, () => {
      const encode = (text: string): string => `${mark}${text.replaceAll('\n', ending)}`;
      const { side } = project({ 'tsconfig.json': TSCONFIG, 'src/helper.cts': encode(helper), 'src/use.cts': encode(use) });
      assert.deepEqual(
        targetsAt(side, siteIn('src/use.cts', use, 'helper')).map((target) => [target.row, target.col, target.startCol]),
        [[0, 'export function '.length, 0]],
      );
      assert.deepEqual(
        targetsAt(side, siteIn('src/use.cts', use, 'after')).map((target) => [target.row, target.col, target.startCol]),
        [[3, `${lead}export function `.length, lead.length]],
      );
    });
  }

  it('a site whose name is not at its position is skipped, never bound to what stands there', () => {
    const { side } = project({ 'tsconfig.json': TSCONFIG, 'src/helper.cts': helper, 'src/use.cts': use });
    const call = siteIn('src/use.cts', use, 'helper');
    assert.deepEqual(pathsAt(side, { ...call, col: call.col + 1 }), []);
    assert.deepEqual(pathsAt(side, { ...call, name: 'after' }), []);
  });
});
