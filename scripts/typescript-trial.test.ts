/**
 * The trial of two TypeScript compilers (plan 06-26): how two sets of answers are sorted, and one trial on a fixture
 * repository with both installed compilers. Nothing here installs a package or asks the network.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { createTempGitRepo } from '../src/test-kit/index.ts';
import { compareAnswers, relationAnswers, runTrial } from './typescript-trial.ts';
import type { Answer, TrialCompiler } from './typescript-trial.ts';

const answer = (file: string, line: number, name: string, ...targets: string[]): Answer => ({ path: file, line, column: 0, name, targets });

const HEADINGS = ['Time', 'Memory', 'Differences', 'Failures', 'Size', 'Linting', 'What each choice changes'];

describe('typescript trial: the comparison', () => {
  it('answers are sorted into equal, one-sided and different', () => {
    const first = [answer('a.ts', 1, 'same', 'x', 'y'), answer('a.ts', 2, 'left', 'x'), answer('a.ts', 4, 'other', 'x')];
    const second = [answer('a.ts', 1, 'same', 'y', 'x'), answer('a.ts', 3, 'right', 'x'), answer('a.ts', 4, 'other', 'z')];

    const sorted = compareAnswers(first, second);

    assert.deepEqual(
      [sorted.equal.count, sorted.onlyFirst.count, sorted.onlySecond.count, sorted.different.count],
      [1, 1, 1, 1],
    );
    assert.deepEqual(sorted.onlyFirst.examples, [{ path: 'a.ts', line: 2, name: 'left', first: ['x'], second: [] }]);
    assert.deepEqual(sorted.onlySecond.examples, [{ path: 'a.ts', line: 3, name: 'right', first: [], second: ['x'] }]);
    assert.deepEqual(sorted.different.examples, [{ path: 'a.ts', line: 4, name: 'other', first: ['x'], second: ['z'] }]);
  });

  it('at most 20 examples of each are named, in the order of path and line', () => {
    const many = Array.from({ length: 30 }, (_, at) => answer(at < 15 ? 'b.ts' : 'a.ts', 30 - at, 'n', 'x'));

    const sorted = compareAnswers(many, []);

    assert.equal(sorted.onlyFirst.count, 30);
    assert.equal(sorted.onlyFirst.examples.length, 20);
    assert.deepEqual(
      sorted.onlyFirst.examples.slice(0, 2).map((each) => `${each.path}:${String(each.line)}`),
      ['a.ts:1', 'a.ts:2'],
    );
  });

  it('relations are sorted in the same way', () => {
    const at = (file: string, row: number, name: string) => ({ path: file, row, col: 0, name });
    const widget = at('w.ts', 0, 'Widget');
    const first = relationAnswers([
      { relation: 'extends', from: widget, to: at('base.ts', 0, 'Base') },
      { relation: 'implements', from: widget, to: at('base.ts', 4, 'Drawn') },
    ]);
    const second = relationAnswers([{ relation: 'extends', from: widget, to: at('base.ts', 9, 'Base') }]);

    const sorted = compareAnswers(first, second);

    assert.deepEqual([sorted.different.count, sorted.onlyFirst.count, sorted.equal.count, sorted.onlySecond.count], [1, 1, 0, 0]);
    assert.deepEqual(sorted.different.examples[0], {
      path: 'w.ts',
      line: 1,
      name: 'extends from Widget',
      first: ['base.ts:1:0 Base'],
      second: ['base.ts:10:0 Base'],
    });
  });
});

const TSCONFIG = JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext', strict: true, target: 'es2022' }, include: ['src'] });

const FIXTURE: Readonly<Record<string, string>> = {
  'tsconfig.json': TSCONFIG,
  'src/base.cts': [
    'export interface Drawn {',
    '  draw(): string;',
    '}',
    '',
    'export class Base {',
    '  greet(): string {',
    "    return 'hi';",
    '  }',
    '}',
    '',
    'export function compute(n: number): number {',
    '  return n + 1;',
    '}',
    '',
  ].join('\n'),
  'src/widget.cts': [
    "import { Base, compute } from './base.cjs';",
    "import type { Drawn } from './base.cjs';",
    '',
    'export class Widget extends Base implements Drawn {',
    '  draw(): string {',
    '    return this.greet() + String(compute(1));',
    '  }',
    '}',
    '',
    'export function show(): string {',
    '  return new Widget().draw();',
    '}',
    '',
  ].join('\n'),
};

const require = createRequire(import.meta.url);
const packageDirOf = (name: string, from: NodeJS.Require = require): string => path.dirname(from.resolve(`${name}/package.json`));

const SEVEN_DIR = packageDirOf('typescript-7');
const PROGRAM_DIR = packageDirOf(`@typescript/typescript-${process.platform}-${process.arch}`, createRequire(path.join(SEVEN_DIR, 'package.json')));
const SIX: TrialCompiler = { id: '6.0.3', version: '6.0.3', packageDir: null };
const SEVEN: TrialCompiler = { id: '7.1.2', version: '7.1.2', packageDir: SEVEN_DIR, programDir: PROGRAM_DIR };

async function fixtureRepository(t: TestContext, files = FIXTURE): Promise<{ repo: string; commit: string }> {
  const runner = createRealRunner({ decide: allowAll });
  const repo = await createTempGitRepo({ runner, world: { committed: files } });
  t.after(() => repo.cleanup());
  return { repo: repo.dir, commit: (await repo.git(['rev-parse', 'HEAD'])).trim() };
}

const headingsOf = (report: string): string[] => [...report.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? '');

describe('typescript trial: a fixture repository', () => {
  it('both compilers give the same answers and the report has every heading', async (t) => {
    const source = await fixtureRepository(t);

    const result = await runTrial({ ...source, runs: 1, compilers: [SIX, SEVEN] });

    assert.deepEqual(result.failures, []);
    assert.ok(result.sitesAsked > 0, 'no site was asked');
    assert.ok(result.sites.equal.count > 0, 'no site was answered');
    assert.deepEqual([result.sites.onlyFirst.count, result.sites.onlySecond.count, result.sites.different.count], [0, 0, 0]);
    assert.ok(result.relations.equal.count > 0, 'no relation was found');
    assert.deepEqual([result.relations.onlyFirst.count, result.relations.onlySecond.count, result.relations.different.count], [0, 0, 0]);
    assert.ok(result.edges.equal.count > 0, 'no edge was kept');
    assert.deepEqual(headingsOf(result.report), HEADINGS);
    assert.ok(result.report.includes(source.commit), 'the report names no commit');
    assert.equal(result.folder, null);
  });

  it('with every file, a file no config includes is asked too', async (t) => {
    // The JSDoc tag is the one difference known between the two: 7.1 reads it as a relation in a JavaScript file.
    const source = await fixtureRepository(t, {
      ...FIXTURE,
      'tools/painted.js': [
        "'use strict';",
        "const { Base } = require('../src/base.cjs');",
        '',
        "/** @implements {import('../src/base.cjs').Drawn} */",
        'class Painted {',
        '  draw() {',
        '    return new Base().greet();',
        '  }',
        '}',
        '',
        'module.exports = { Painted };',
        '',
      ].join('\n'),
    });

    const asItIs = await runTrial({ ...source, runs: 1, compilers: [SIX, SEVEN] });
    const every = await runTrial({ ...source, runs: 1, compilers: [SIX, SEVEN], everyFile: true });

    assert.ok(every.sitesAsked > asItIs.sitesAsked, `${String(every.sitesAsked)} is not more than ${String(asItIs.sitesAsked)}`);
    assert.deepEqual(every.failures, []);
    assert.equal(asItIs.relations.onlySecond.count, 0);
    assert.equal(every.relations.onlySecond.count, 1);
    assert.equal(every.differences.relations.onlySecond.examples[0]?.path, 'tools/painted.js');
    assert.match(every.report, /every-file\.json/);
  });

  it('a side that fails is counted in the report, not thrown', async (t) => {
    const source = await fixtureRepository(t);
    // The 7.x side without its native program: the worker answers with the bundled compiler, which is not that side.
    const withoutProgram: TrialCompiler = { id: '7.1.2', version: '7.1.2', packageDir: SEVEN_DIR };
    // The other side with a worker that may hold almost nothing: it ends for memory.
    const starved: TrialCompiler = { ...SIX, rssLimitMb: 1 };

    const result = await runTrial({ ...source, runs: 1, compilers: [starved, withoutProgram] });

    assert.deepEqual(
      [...new Set(result.failures.map((failure) => `${failure.side} ${failure.code}`))].sort(),
      ['6.0.3 memory_budget', '7.1.2 compiler_fallback'],
    );
    assert.equal(result.sites.equal.count, 0);
    assert.match(result.report, /^## Failures$/m);
    assert.match(result.report, /memory_budget/);
    assert.match(result.report, /compiler_fallback/);
  });
});
