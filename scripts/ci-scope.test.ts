import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { DOCS_TESTS, scopeOf } from './ci-scope.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'ci-scope.ts');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ci-scope-'));
after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const docsOnly = (...paths: string[]): boolean => scopeOf(paths).docsOnly;

test('an empty list is not documentation only', () => {
  assert.equal(docsOnly(), false);
});

test('documentation alone is documentation only', () => {
  assert.equal(docsOnly('docs/PRD.md', 'docs/adr/a.md', '.planning/STATE.md', 'README.md', 'GLOSSARY.md'), true);
});

test('one other file makes it code', () => {
  assert.equal(docsOnly('docs/PRD.md', 'src/query/query.ts', 'README.md'), false);
});

for (const file of ['okf/profile.md', 'CHANGELOG.md', 'skills/a/SKILL.md', 'src/query/README.md', 'docsfoo/x', 'docs', '.planning', '.github/workflows/ci.yml', 'readme.md']) {
  test(`${file} is not documentation`, () => {
    assert.equal(docsOnly(file), false);
    assert.equal(docsOnly('docs/PRD.md', file), false);
  });
}

// The command, in a real repository of its own.
const repo = path.join(temporary, 'repo');
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env: gitEnv }).trim();
const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const commit = (): string => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'c');
  return git('rev-parse', 'HEAD');
};
fs.mkdirSync(repo);
git('init', '-q');
write('src/a.ts', 'export const a = 1;\n'.repeat(20));
const start = commit();

let runs = 0;
function run(...args: string[]): { status: number | null; stdout: string; stderr: string; output: string } {
  const output = path.join(temporary, `output-${runs++}`);
  fs.writeFileSync(output, '');
  const r = spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8', env: { ...gitEnv, GITHUB_OUTPUT: output } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, output: fs.readFileSync(output, 'utf8') };
}
/** The result for the commits that `change` adds on a branch from the first commit. */
function changed(change: () => void): ReturnType<typeof run> {
  git('checkout', '-q', '--detach', start);
  change();
  return run('--base', start, '--head', commit());
}

test('the command writes docs_only=true for documentation', () => {
  const r = changed(() => write('docs/a.md', 'a\n'));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.output, 'docs_only=true\n');
});

test('the command writes docs_only=false for code', () => {
  const r = changed(() => write('src/b.ts', 'b\n'));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.output, 'docs_only=false\n');
});

test('a rename from src/ into docs/ counts with both paths', () => {
  const r = changed(() => {
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    git('mv', 'src/a.ts', 'docs/a.ts');
  });
  assert.equal(r.output, 'docs_only=false\n');
  assert.match(r.stdout, /src\/a\.ts/);
});

test('a file name with a line break is one name, and forges no line', () => {
  const r = changed(() => write('src/x\ndocs/y', 'y\n'));
  assert.equal(r.output, 'docs_only=false\n');
  assert.doesNotMatch(r.stdout, /^docs\/y/m);
});

test('the change is counted from the merge base', () => {
  git('checkout', '-q', '--detach', start);
  write('src/base-only.ts', 'x\n');
  const base = commit();
  git('checkout', '-q', '--detach', start);
  write('docs/b.md', 'b\n');
  assert.equal(run('--base', base, '--head', commit()).output, 'docs_only=true\n');
});

test('an unknown commit fails and writes nothing', () => {
  const r = run('--base', start, '--head', 'f'.repeat(40));
  assert.notEqual(r.status, 0);
  assert.equal(r.output, '');
});

test('anything but a full commit id is refused', () => {
  for (const id of ['HEAD', start.slice(0, 12), '--output=x', `${start}\n`, '']) {
    const r = run(`--base=${id}`, '--head', start);
    assert.notEqual(r.status, 0, JSON.stringify(id));
    assert.match(r.stderr, /full commit id/);
    assert.equal(r.output, '');
  }
  assert.notEqual(run().status, 0);
});

test('--print-tests prints the list, and every file of it exists', () => {
  assert.ok(DOCS_TESTS.length > 0);
  for (const file of DOCS_TESTS) assert.ok(fs.statSync(path.join(root, file)).isFile(), file);
  const r = run('--print-tests');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [...DOCS_TESTS]);
});

// The workflow, held to the design.
interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { name: string; needs?: string | string[]; if?: string; outputs?: Record<string, string>; steps: Step[] }
const workflow = parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8')) as { jobs: Record<string, Job> };
const job = (id: string): Job => {
  const found = workflow.jobs[id];
  assert.ok(found, `the ${id} job is missing`);
  return found;
};
const needs = (id: string): string[] => [job(id).needs ?? []].flat();
const gated = (): string[] => Object.keys(workflow.jobs).filter((id) => !['scope', 'docs', 'required'].includes(id));

test('ci.yml: every other job waits for scope, is skipped for documentation only, and is needed by required', () => {
  assert.ok(gated().length > 0);
  for (const id of gated()) {
    assert.deepEqual(needs(id), ['scope'], id);
    assert.match(job(id).if ?? '', /(^|&& )needs\.scope\.outputs\.docs_only != 'true'$/, id);
    assert.doesNotMatch(job(id).if ?? '', /\|\||always\(\)/, id);
  }
  assert.deepEqual([...needs('required')].sort(), Object.keys(workflow.jobs).filter((id) => id !== 'required').sort());
  assert.equal(job('required').if, 'always()');
});

test('ci.yml: the job names stay, and the new ones are as designed', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(workflow.jobs).map(([id, j]) => [id, j.name])), {
    scope: 'Change scope',
    static: 'Static checks',
    'atlas-check': 'Atlas check',
    test: 'Test (${{ matrix.os }}, Node ${{ matrix.node }})',
    grammar: 'Grammar rebuild (${{ matrix.os }})',
    docs: 'Documentation checks',
    required: 'Required checks',
  });
});

test('ci.yml: scope reads the commits of a pull request through the environment and installs nothing', () => {
  const scope = job('scope');
  assert.equal(scope.needs, undefined);
  assert.equal(scope.if, undefined);
  const checkout = scope.steps.find((s) => s.uses?.startsWith('actions/checkout@'));
  assert.deepEqual(checkout?.with, { 'fetch-depth': 0, 'persist-credentials': false });
  const runs = scope.steps.filter((s) => s.run !== undefined);
  assert.equal(runs.length, 1);
  const [step] = runs as [Step];
  assert.equal(step.if, "github.event_name == 'pull_request'");
  assert.equal(step.run?.trim(), 'node scripts/ci-scope.ts --base "$BASE_SHA" --head "$HEAD_SHA"');
  assert.deepEqual(step.env, { BASE_SHA: '${{ github.event.pull_request.base.sha }}', HEAD_SHA: '${{ github.event.pull_request.head.sha }}' });
  assert.equal(scope.outputs?.['docs_only'], `\${{ steps.${step.id}.outputs.docs_only }}`);
  for (const j of Object.values(workflow.jobs)) for (const s of j.steps) assert.doesNotMatch(s.run ?? '', /\$\{\{/);
});

/** Runs the shell of the step that `find` picks, as GitHub runs a bash step. */
function runStep(id: string, find: (s: Step) => boolean, env: Record<string, string>, cwd = root): ReturnType<typeof spawnSync> {
  const step = job(id).steps.find(find);
  assert.ok(step?.run, `${id} has no such step`);
  return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
}

test('ci.yml: docs runs the listed tests only when the change is documentation only, and fails on an empty list', () => {
  assert.deepEqual(needs('docs'), ['scope']);
  assert.equal(job('docs').if, "needs.scope.outputs.docs_only == 'true'");
  assert.ok(job('docs').steps.some((s) => s.run === 'npm ci --ignore-scripts'));
  const empty = path.join(temporary, 'empty');
  fs.mkdirSync(path.join(empty, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(empty, 'scripts', 'ci-scope.ts'), '');
  const r = runStep('docs', (s) => s.run?.includes('--print-tests') === true, {}, empty);
  assert.notEqual(r.status, 0);
  assert.match(String(r.stderr), /no documentation tests/);
});

const code = { SCOPE: 'success', DOCS_ONLY: 'false', STATIC: 'success', ATLAS_CHECK: 'success', TEST: 'success', GRAMMAR: 'success', DOCS: 'skipped' };
const docs = { ...code, DOCS_ONLY: 'true', STATIC: 'skipped', ATLAS_CHECK: 'skipped', TEST: 'skipped', GRAMMAR: 'skipped', DOCS: 'success' };
const table: [string, Record<string, string>, boolean][] = [
  ['code, all success', code, true],
  ['a push, with no scope output', { ...code, DOCS_ONLY: '', ATLAS_CHECK: 'skipped' }, true],
  ...['STATIC', 'TEST', 'GRAMMAR'].flatMap((name) =>
    ['skipped', 'failure', 'cancelled'].map((result): [string, Record<string, string>, boolean] => [`code, ${name} ${result}`, { ...code, [name]: result }, false]),
  ),
  ['documentation', docs, true],
  ['documentation, docs failure', { ...docs, DOCS: 'failure' }, false],
  ['documentation, docs skipped', { ...docs, DOCS: 'skipped' }, false],
  ['scope failure', { ...code, SCOPE: 'failure', DOCS_ONLY: '', STATIC: 'skipped', ATLAS_CHECK: 'skipped', TEST: 'skipped', GRAMMAR: 'skipped' }, false],
  ['scope failure, with success everywhere else', { ...code, SCOPE: 'failure' }, false],
  ['only the atlas check fails', { ...code, ATLAS_CHECK: 'failure' }, true],
];

test('ci.yml: required takes every result through the environment', () => {
  const [step] = job('required').steps as [Step];
  assert.deepEqual(step.env, {
    SCOPE: '${{ needs.scope.result }}',
    DOCS_ONLY: '${{ needs.scope.outputs.docs_only }}',
    STATIC: '${{ needs.static.result }}',
    ATLAS_CHECK: '${{ needs.atlas-check.result }}',
    TEST: '${{ needs.test.result }}',
    GRAMMAR: '${{ needs.grammar.result }}',
    DOCS: '${{ needs.docs.result }}',
  });
});

for (const [name, env, passes] of table) {
  test(`ci.yml: required ${passes ? 'passes' : 'fails'} for ${name}`, () => {
    const r = runStep('required', (s) => s.run !== undefined, env);
    assert.equal(r.status === 0, passes, String(r.stdout) + String(r.stderr));
    assert.match(String(r.stdout), new RegExp(`atlas-check=${env['ATLAS_CHECK']}`));
  });
}
