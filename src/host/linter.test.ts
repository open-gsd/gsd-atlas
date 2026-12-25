/**
 * The project's linter as the port of the full lane (RULE-08, D-47; plan 05-28): the switch that turns it off, a project
 * without a linter, a run of a stand-in and of this repository's ESLint, and that a Host's own runner starts the worker
 * by its exact shape only. Every name and source line here is invented.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { createRealRunner, createRecordingRunner, ESLINT_WORKER_ID, eslintWorkerShape } from '../command-runner/index.ts';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import { emptyRuleSet, judge, readRuleConcept, resolveLinterWorkerPath } from '../rulebook/index.ts';
import type { ActiveRule, Judgement, LintPort } from '../rulebook/index.ts';
import { createTenant } from '../tenant/index.ts';
import type { TenantDeps } from '../tenant/index.ts';
import { makeWorld } from './harness.test.ts';
import { createHost } from './host.ts';
import { createLinterPort, LINTER_PROVIDER } from './linter.ts';
import type { HostRulebook } from './rulebook.ts';

const SHAPES = [eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() })];
const RUNNER = createRealRunner({ builtinShapes: SHAPES });
const EVAL = 'export const run = (text) => eval(text);\n';

/** Just enough of ESLint for the worker: it reports `no-eval` on every line that calls `eval`. */
const STAND_IN = `
const path = require('node:path');
class ESLint {
  constructor(options) { this.cwd = options.cwd; }
  async findConfigFile() { return path.join(this.cwd, 'eslint.config.js'); }
  async calculateConfigForFile() { return { rules: {} }; }
  async lintText(code) {
    return [{ messages: code.split('\\n').flatMap((text, at) => (text.includes('eval(') ? [{ ruleId: 'no-eval', line: at + 1 }] : [])) }];
  }
}
module.exports = { ESLint };
`;

const scratch: string[] = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** A project folder with a flat configuration, and the `eslint` asked for in its `node_modules`. */
function project(eslint: 'real' | 'stand-in' | 'none'): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-linter-port-'));
  scratch.push(dir);
  writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');
  writeFileSync(path.join(dir, 'eslint.config.js'), 'export default [{ rules: {} }];\n');
  if (eslint === 'none') return dir;
  mkdirSync(path.join(dir, 'node_modules'));
  const installed = path.join(dir, 'node_modules', 'eslint');
  mkdirSync(installed);
  writeFileSync(path.join(installed, 'package.json'), '{ "name": "eslint", "version": "10.0.0", "main": "index.cjs" }\n');
  // The real one is handed out by a package of the project's own: a link out of the project would not be loaded.
  const real = createRequire(import.meta.url).resolve('eslint');
  writeFileSync(path.join(installed, 'index.cjs'), eslint === 'real' ? `module.exports = require(${JSON.stringify(real)});\n` : STAND_IN);
  return dir;
}

function required(): ActiveRule {
  const text = [
    '---',
    'type: Governed Rule',
    'title: No eval',
    'x-atlas-check: {kind: required_lint_rule, linter_rule: no-eval}',
    'x-atlas-approved-way: {text: Call the parser of src/parse.}',
    'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}',
    'verified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}',
    '---',
    'Why the rule is there.',
    '',
  ].join('\n');
  const read = readRuleConcept('no-eval', text);
  assert.ok(read.ok, JSON.stringify(read));
  return { id: 'no-eval', scope: 'repository', concept: { ...read.value, path: 'okf/atlas/rules/no-eval.md' }, enforced: true };
}

/** The judgement of the full lane over one added file that calls `eval`. */
const judged = (lint: LintPort): Promise<Judgement> =>
  judge(
    {
      lane: 'full',
      enforcing: true,
      changes: [{ path: 'src/run.js', before: null, after: EVAL }],
      platform: 'node',
      engines: null,
      rules: { ...emptyRuleSet(), rules: [required()] },
      today: '2026-12-23',
    },
    { facts: undefined, analyser: { analyse: () => Promise.reject(new Error('no file is parsed for a linter rule')) }, lint },
  );

const reasons = (found: Judgement): string[] => found.unchecked.filter(({ rule_id }) => rule_id === 'repo/no-eval').map(({ reason }) => reason);

/** T-05-63: the judgement of an edit takes nothing that a linter port could come in through. */
type Lints<T> = T extends unknown ? ('lint' extends keyof T ? true : never) : never;
const HOOK_TAKES_NO_LINTER: [Lints<Parameters<HostRulebook['judgeEvent']>[number]>] extends [never] ? true : false = true;

describe('createLinterPort', () => {
  it('the setting turns it off', async () => {
    assert.equal(LINTER_PROVIDER, 'typescript-eslint');
    const runner = createRecordingRunner({ builtinShapes: SHAPES });
    const found = await judged(createLinterPort({ runner, disabled: [LINTER_PROVIDER], repoDir: project('stand-in') }));
    assert.deepEqual(reasons(found), ['linter_disabled']);
    assert.deepEqual(found.breaks, []);
    assert.deepEqual(runner.starts, []);
  });

  it('a missing linter is a reason', async () => {
    const found = await judged(createLinterPort({ runner: RUNNER, disabled: [], repoDir: project('none') }));
    assert.deepEqual(reasons(found), ['linter_not_installed']);
    assert.deepEqual(found.breaks, []);
  });

  for (const eslint of ['stand-in', 'real'] as const) {
    it(`what the ${eslint} ESLint of the project reports breaks the rule`, async () => {
      // Another provider that is turned off leaves the linter on.
      const found = await judged(createLinterPort({ runner: RUNNER, disabled: ['typescript'], repoDir: project(eslint) }));
      assert.deepEqual(
        found.breaks.map(({ rule, key }) => [rule.id, key]),
        [['repo/no-eval', 'eslint:no-eval']],
        JSON.stringify(found.unchecked),
      );
      assert.ok(found.checked.includes('repo/no-eval'));
    });
  }
});

describe('the linter worker of a Host', () => {
  it("a Host's own runner starts it by its exact shape and nothing beside it", async (t) => {
    const world = await makeWorld(t);
    const { runner: _given, ...options } = world.options;
    const seen: TenantDeps[] = [];
    const host = createHost({
      ...options,
      tenantFactory: (deps) => {
        seen.push(deps);
        return createTenant(deps);
      },
    });
    try {
      const built = await host.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: world.repo.dir } });
      assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
      const runner = seen[0]?.commands?.runner;
      assert.ok(runner !== undefined);
      const repoDir = project('none');
      const worker = {
        executable: process.execPath,
        args: [resolveLinterWorkerPath()],
        builtinId: ESLINT_WORKER_ID,
        env: { GSD_ATLAS_WORKER: '1' },
        cwd: repoDir,
        stdin: JSON.stringify({ repoDir, rules: [{ id: 'no-eval' }], files: [] }),
      };
      const started = await runner.run(worker, { repo: repoDir });
      assert.equal(started.denied, undefined, JSON.stringify(started.denied));
      assert.equal(started.ok, true);
      const other = await runner.run({ ...worker, args: [...worker.args, '--extra'] }, { repo: repoDir });
      assert.equal(other.denied?.code, 'command_denied');
    } finally {
      await host.close();
    }
  });

  it('the judgement of an edit can be given no linter', () => {
    assert.ok(HOOK_TAKES_NO_LINTER);
  });
});
