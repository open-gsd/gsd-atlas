/**
 * One linter run through the CommandRunner (RULE-08): what is started, what each failure is called, and one real run in a
 * temporary project. Every file name, rule choice and source line here is invented.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createRealRunner, createRecordingRunner, ESLINT_WORKER_ID, eslintWorkerShape } from '../../command-runner/index.ts';
import type { CommandRunner, ScriptedResult } from '../../command-runner/index.ts';
import { LINTER_TIMEOUT_MS, runLinter } from './run.ts';
import { resolveLinterWorkerPath } from './worker-url.ts';

const WORKER = path.join(import.meta.dirname, 'worker.ts');
const SHAPES = [eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() })];
const REPO = path.join(import.meta.dirname, 'no-such-repo');
const RULES = [{ id: 'no-eval' }];
const FILES = [{ path: 'src/widget.ts', content: 'const marker_of_the_source = eval("1");\n' }];

const reply = (findings: { rule: string; line: number }[], file = 'src/widget.ts'): string =>
  `\n${JSON.stringify({ state: 'ok', files: [{ path: file, findings, parse_error: false }] })}\n`;

async function scripted(result: ScriptedResult): Promise<unknown> {
  const runner = createRecordingRunner({ builtinShapes: SHAPES, script: [result] });
  return await runLinter({ runner, repoDir: REPO, rules: RULES, files: FILES });
}

const scratch: string[] = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function project(config: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-linter-run-'));
  scratch.push(dir);
  // This repository's ESLint, handed out by a package of the project's own: a link out of the project is not loaded.
  const installed = path.join(dir, 'node_modules', 'eslint');
  mkdirSync(installed, { recursive: true });
  writeFileSync(path.join(installed, 'package.json'), '{ "name": "eslint", "version": "10.0.0", "main": "index.cjs" }\n');
  writeFileSync(path.join(installed, 'index.cjs'), `module.exports = require(${JSON.stringify(createRequire(import.meta.url).resolve('eslint'))});\n`);
  writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');
  writeFileSync(path.join(dir, 'eslint.config.js'), config);
  return dir;
}

describe('resolveLinterWorkerPath', () => {
  it('names the source file under source and the compiled file under dist', () => {
    assert.equal(resolveLinterWorkerPath(), WORKER);
    const compiled = pathToFileURL(path.join(import.meta.dirname, 'worker-url.js')).href;
    assert.equal(resolveLinterWorkerPath(compiled), path.join(import.meta.dirname, 'worker.js'));
  });
});

describe('runLinter', () => {
  it('starts the worker by its exact shape, with the request on standard input and no content elsewhere', async () => {
    const runner = createRecordingRunner({ builtinShapes: SHAPES, script: [{ stdout: reply([]) }] });
    await runLinter({ runner, repoDir: REPO, rules: RULES, files: FILES });
    assert.equal(runner.denials.length, 0);
    assert.deepEqual(runner.starts, [
      {
        executable: process.execPath,
        args: [WORKER],
        builtinId: ESLINT_WORKER_ID,
        env: { GSD_ATLAS_WORKER: '1' },
        cwd: REPO,
        stdin: JSON.stringify({ repoDir: REPO, rules: RULES, files: FILES }),
        timeoutMs: LINTER_TIMEOUT_MS,
      },
    ]);
    assert.equal(LINTER_TIMEOUT_MS, 120_000);
  });

  it('passes a time limit of the caller on', async () => {
    const runner = createRecordingRunner({ builtinShapes: SHAPES, script: [{ stdout: reply([]) }] });
    await runLinter({ runner, repoDir: REPO, rules: RULES, files: FILES, timeoutMs: 5 });
    assert.equal(runner.starts[0]?.timeoutMs, 5);
  });

  it('returns the findings of the requested rules and drops any other', async () => {
    const stdout = `noise${reply([
      { rule: 'no-eval', line: 1 },
      { rule: 'no-var', line: 1 },
    ])}`;
    assert.deepEqual(await scripted({ stdout }), {
      ok: true,
      files: [{ path: 'src/widget.ts', findings: [{ rule: 'no-eval', line: 1 }], parse_error: false }],
    });
  });

  it('keeps a reply when only the error output was cut short', async () => {
    const outcome = await scripted({ ok: true, truncated: true, stdout: reply([]) });
    assert.equal((outcome as { ok: boolean }).ok, true);
  });

  it('a run over its limit is a reason, not a finding', async () => {
    const outcome = await scripted({ timedOut: true, exitCode: null, signal: 'SIGKILL', stdout: reply([{ rule: 'no-eval', line: 1 }]) });
    assert.deepEqual(outcome, { ok: false, reason: 'linter_timeout' });
  });

  it('names every other failure and throws for none', async () => {
    const good = reply([{ rule: 'no-eval', line: 1 }]);
    const cases: Record<string, ScriptedResult> = {
      'a non-zero exit': { exitCode: 1, stdout: good, stderr: 'marker_of_the_source' },
      'output over the cap': { truncated: true, stdout: good },
      'no output': { stdout: '' },
      'output that is not JSON': { stdout: 'marker_of_the_source' },
      'JSON that is not the protocol': { stdout: '{"state":"fine"}' },
      'a path that was not asked': { stdout: reply([], 'src/other.ts') },
      'fewer files than were asked': { stdout: '{"state":"ok","files":[]}' },
      'the worker says config_error': { stdout: '{"state":"config_error"}' },
    };
    for (const [name, result] of Object.entries(cases)) {
      assert.deepEqual(await scripted(result), { ok: false, reason: 'linter_config_error' }, name);
    }
    assert.deepEqual(await scripted({ stdout: '{"state":"not_installed"}' }), { ok: false, reason: 'linter_not_installed' });
  });

  it('a runner that refuses or fails is a reason too', async () => {
    const refused = createRecordingRunner();
    const broken: CommandRunner = {
      run: () => Promise.reject(new Error('the runner failed')),
      stream: () => {
        throw new Error('not used');
      },
    };
    for (const runner of [refused, broken]) {
      assert.deepEqual(await runLinter({ runner, repoDir: REPO, rules: RULES, files: FILES }), { ok: false, reason: 'linter_config_error' });
    }
    assert.equal(refused.denials.length, 1);
  });

  it('no rules start no process', async () => {
    const runner = createRecordingRunner({ builtinShapes: SHAPES });
    assert.deepEqual(await runLinter({ runner, repoDir: REPO, rules: [], files: FILES }), {
      ok: true,
      files: [{ path: 'src/widget.ts', findings: [], parse_error: false }],
    });
    assert.deepEqual(await runLinter({ runner, repoDir: REPO, rules: RULES, files: [] }), { ok: true, files: [] });
    assert.equal(runner.starts.length + runner.denials.length, 0);
  });

  it('gets one finding back from the real worker in a temporary project', async () => {
    const repo = project('export default [{ rules: {} }];\n');
    const runner = createRealRunner({ builtinShapes: SHAPES });
    const outcome = await runLinter({ runner, repoDir: repo, rules: RULES, files: [{ path: 'src/widget.js', content: 'eval("1");\n' }] });
    assert.deepEqual(outcome, {
      ok: true,
      files: [{ path: 'src/widget.js', findings: [{ rule: 'no-eval', line: 1 }], parse_error: false }],
    });
  });

  it('a configuration that never ends is stopped at the limit', async () => {
    const repo = project('for (;;) {}\n');
    const runner = createRealRunner({ builtinShapes: SHAPES });
    const outcome = await runLinter({ runner, repoDir: repo, rules: RULES, files: FILES, timeoutMs: 1000 });
    assert.deepEqual(outcome, { ok: false, reason: 'linter_timeout' });
  });
});
