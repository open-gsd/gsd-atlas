import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Static, line-oriented assertions over every workflow file. No YAML library is installed and none is added:
// the workflows are written in a plain block style that these checks rely on.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowDir = path.join(root, '.github', 'workflows');

const files = fs.readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f)).sort();

const TIMEOUT_LINE = /^ {4}timeout-minutes:\s*\d+\s*$/;

// Decision 2026-10-18 (Decision 2: Windows postponed past the initial alpha). No workflow runs on Windows: every matrix is
// Ubuntu and macOS only. windows-latest is re-added when .planning/todos/pending/windows-support-post-alpha.md is done.
const MATRIX_OS = /os:\s*\[\s*ubuntu-latest\s*,\s*macos-latest\s*\]/;

// The registered evaluation is retired (FOUND-01). No workflow runs one of these scripts, or an npm script that did, and no
// replacement gate is added until the team agrees what it tests.
const RETIRED_GATE_SCRIPTS = [
  'scripts/eval/verify-prereg.ts',
  'scripts/recall.ts',
  'scripts/corpus-gates.ts',
  'scripts/size-gate.ts',
  'scripts/freshness-gate.ts',
  'scripts/precise-gate.ts',
  'scripts/corpus-fetch.ts',
];
const RETIRED_NPM_SCRIPT = /\bnpm\s+run(?:-script)?\s+(?:--?[\w-]+\s+)*(?:recall(?::corpus)?|size-gate|gates:[\w:-]+)(?![\w:-])/;

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isBlank = (line: string): boolean => line.trim() === '' || line.trim().startsWith('#');

function readLines(file: string): string[] {
  // Normalise CRLF so a Windows checkout cannot change what the checks see.
  return fs.readFileSync(path.join(workflowDir, file), 'utf8').split(/\r?\n/);
}

/** Lines strictly nested under the key on line `start` (indent greater than the key's), blank lines skipped. */
function blockUnder(lines: string[], start: number): string[] {
  const base = indentOf(lines[start] ?? '');
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (isBlank(line)) continue;
    if (indentOf(line) <= base) break;
    out.push(line);
  }
  return out;
}

function topLevelKey(lines: string[], key: string): number {
  return lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
}

/** Job name to the lines nested under it, from the top-level `jobs:` mapping. */
function jobs(lines: string[]): Map<string, string[]> {
  const start = topLevelKey(lines, 'jobs');
  assert.ok(start >= 0, 'workflow has no jobs: key');
  const result = new Map<string, string[]>();
  const body = blockUnder(lines, start);
  let current: string | undefined;
  for (const line of body) {
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
    if (m) {
      current = m[1] as string;
      result.set(current, []);
    } else if (current !== undefined) {
      result.get(current)?.push(line);
    }
  }
  return result;
}

/** The lines of the step (list item) that contains line `i`. */
function stepAround(lines: string[], i: number): string[] {
  const keyIndent = indentOf((lines[i] ?? '').replace(/^(\s*)-\s+/, '$1  '));
  let start = i;
  while (start > 0) {
    const m = /^(\s*)-\s/.exec(lines[start] ?? '');
    if (m && (m[1] as string).length < keyIndent) break;
    start--;
  }
  let end = i + 1;
  while (end < lines.length) {
    const line = lines[end] ?? '';
    const m = /^(\s*)-\s/.exec(line);
    if (!isBlank(line) && ((m && (m[1] as string).length < keyIndent) || indentOf(line) < keyIndent)) break;
    end++;
  }
  return lines.slice(start, end);
}

const codeLines = (lines: string[]): { text: string; i: number }[] =>
  lines.map((text, i) => ({ text, i })).filter(({ text }) => !text.trim().startsWith('#'));

test('workflows: the glob finds ci.yml and skips nothing', () => {
  assert.ok(files.length >= 1, 'no workflow files found under .github/workflows');
  assert.ok(files.includes('ci.yml'), 'ci.yml is missing');
});

for (const file of files) {
  const lines = readLines(file);
  const text = lines.join('\n');

  test(`${file}: every uses: is pinned to a 40-hex commit SHA with a version comment`, () => {
    const uses = codeLines(lines).filter(({ text: t }) => /^\s*(?:-\s+)?uses:/.test(t));
    assert.ok(uses.length > 0, 'workflow uses no actions (unexpected)');
    for (const { text: t, i } of uses) {
      assert.match(
        t,
        /^\s*(?:-\s+)?uses:\s+[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+#\s+v\d+\.\d+\.\d+\s*$/,
        `line ${i + 1} is not owner/repo@<40 hex> # vX.Y.Z: ${t.trim()}`,
      );
    }
  });

  test(`${file}: top-level permissions grant only contents: read`, () => {
    const at = topLevelKey(lines, 'permissions');
    assert.ok(at >= 0, 'no top-level permissions: block');
    assert.deepEqual(blockUnder(lines, at).map((l) => l.trim()), ['contents: read']);
    assert.doesNotMatch(text, /write-all|read-all/);
  });

  test(`${file}: pull_request_target appears nowhere`, () => {
    assert.ok(!text.includes('pull_request_target'));
  });

  test(`${file}: every checkout step sets persist-credentials: false`, () => {
    const checkouts = codeLines(lines).filter(({ text: t }) => /uses:\s+actions\/checkout@/.test(t));
    for (const { i } of checkouts) {
      const step = stepAround(lines, i).join('\n');
      assert.match(step, /^\s*persist-credentials:\s*false\s*$/m, `checkout at line ${i + 1} persists credentials`);
    }
  });

  test(`${file}: every npm ci uses --ignore-scripts and no npm install exists`, () => {
    for (const { text: t, i } of codeLines(lines)) {
      if (/\bnpm\s+ci\b/.test(t)) assert.match(t, /--ignore-scripts/, `line ${i + 1}: npm ci without --ignore-scripts`);
      assert.doesNotMatch(t, /\bnpm\s+(?:install|i|add)\b/, `line ${i + 1}: npm install is not allowed, use npm ci`);
    }
  });

  test(`${file}: every matrix sets fail-fast: false`, () => {
    const strategies = lines.map((l, i) => ({ l, i })).filter(({ l }) => /^\s*strategy:\s*$/.test(l));
    const matrices = codeLines(lines).filter(({ text: t }) => /^\s*matrix:\s*$/.test(t));
    assert.equal(strategies.length, matrices.length, 'each strategy block must hold one matrix');
    for (const { i } of strategies) {
      assert.ok(blockUnder(lines, i).some((l) => /^\s*fail-fast:\s*false\s*$/.test(l)), `strategy at line ${i + 1} lacks fail-fast: false`);
    }
  });

  // A release run is never cancelled half way: a publish that stops after the registry accepted the tarball but before the
  // job ended would leave the maintainer guessing. release.yml queues instead (cancel-in-progress: false).
  test(`${file}: concurrency ${file === 'release.yml' ? 'queues release runs' : 'cancels superseded runs'}`, () => {
    const at = topLevelKey(lines, 'concurrency');
    assert.ok(at >= 0, 'no top-level concurrency: block');
    const wanted = file === 'release.yml' ? 'false' : 'true';
    assert.ok(blockUnder(lines, at).some((l) => new RegExp(`^\\s*cancel-in-progress:\\s*${wanted}\\s*$`).test(l)));
  });

  test(`${file}: defaults.run.shell is bash`, () => {
    const at = topLevelKey(lines, 'defaults');
    assert.ok(at >= 0, 'no top-level defaults: block');
    const block = blockUnder(lines, at).map((l) => l.trim());
    assert.ok(block.includes('run:'), 'defaults has no run:');
    assert.ok(block.includes('shell: bash'), 'defaults.run.shell is not bash');
  });

  test(`${file}: every job sets timeout-minutes`, () => {
    for (const [name, body] of jobs(lines)) {
      assert.ok(body.some((l) => TIMEOUT_LINE.test(l)), `job ${name} has no timeout-minutes`);
    }
  });
}

test('no workflow runs a retired gate', () => {
  let checked = 0;
  for (const file of files) {
    for (const { text, i } of runBlocks(readLines(file))) {
      checked++;
      for (const script of RETIRED_GATE_SCRIPTS) assert.ok(!text.includes(script), `${file} line ${i + 1} runs the retired ${script}`);
      assert.doesNotMatch(text, RETIRED_NPM_SCRIPT, `${file} line ${i + 1} runs a retired npm script`);
    }
  }
  assert.ok(checked > 0, 'no run: line was found in any workflow');
});

test('no workflow fetches a corpus', () => {
  for (const file of files) {
    for (const { text, i } of codeLines(readLines(file))) {
      assert.doesNotMatch(text, /--corpus\b|corpus-fetch/, `${file} line ${i + 1} fetches an evaluation corpus: ${text.trim()}`);
    }
  }
});

test('ci.yml jobs are exactly atlas-check, docs, grammar, required, scope, static, test', () => {
  assert.deepEqual([...jobs(readLines('ci.yml')).keys()].sort(), ['atlas-check', 'docs', 'grammar', 'required', 'scope', 'static', 'test']);
});

// D-42: the repository judges its own pull requests, with the command every CI system can use (D-10).
const ATLAS_CHECK = 'atlas-check';
const ATLAS_COMMAND = 'node dist/bin/gsd-atlas.js check --base "$BASE_SHA"';

test('ci.yml: the atlas check runs on pull requests, reads only and holds no job back', () => {
  const lines = readLines('ci.yml');
  const all = jobs(lines);
  const body = all.get(ATLAS_CHECK);
  assert.ok(body !== undefined, `the ${ATLAS_CHECK} job is missing`);
  const text = body.join('\n');

  assert.match(text, /^ {4}if:\s*github\.event_name == 'pull_request' && needs\.scope\.outputs\.docs_only != 'true'\s*$/m, 'it runs for pull requests that change code');
  assert.match(text, /^ {4}runs-on:\s*ubuntu-latest\s*$/m);
  assert.match(text, /node-version:\s*"24\.16\.0"/);
  assert.match(text, /^ {10}fetch-depth:\s*0\s*$/m, 'the base commit is in the checkout');

  const runs = runBlocks(body);
  assert.deepEqual(runs.map((run) => run.text), ['npm ci --ignore-scripts', 'npm run build', ATLAS_COMMAND]);
  const step = textOf(stepAround(body, (runs.at(-1) as { i: number }).i));
  assert.match(step, /^ {10}BASE_SHA:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}\s*$/m, 'the base commit comes through the environment');
  assert.equal([...text.matchAll(/github\.event\./g)].length, 1, 'nothing else of the pull request reaches the job');

  // The exit code of the check is the result of the job: 4 and 5 fail it.
  assert.doesNotMatch(text, /continue-on-error|--commit-hook/);
  // It has the workflow's read permission and nothing more, and stores no credentials (checked for every checkout above).
  assert.doesNotMatch(text, /permissions:|secrets\.|GITHUB_TOKEN|github\.token/);
  // It uses no action that the static job does not already use, at the same pin.
  const actions = (job: readonly string[]): string[] => job.filter((l) => /^\s*(?:-\s+)?uses:/.test(l)).map((l) => l.trim());
  const known = actions(all.get('static') ?? []);
  for (const action of actions(body)) assert.ok(known.includes(action), `a new action or pin: ${action}`);

  // No job waits for it, so it can not hold another one back. `required` waits to print its result, and does not judge it
  // (ci-scope.test.ts runs that step).
  for (const [name, other] of all) {
    if (name === 'required') continue;
    const needs = other.findIndex((l) => /^ {4}needs:/.test(l));
    if (needs < 0) continue;
    assert.ok(![other[needs] ?? '', ...blockUnder(other, needs)].join('\n').includes(ATLAS_CHECK), `job ${name} needs ${ATLAS_CHECK}`);
  }
  const at = lines.indexOf(`  ${ATLAS_CHECK}:`);
  let first = at;
  while ((lines[first - 1] ?? '').trim().startsWith('#')) first--;
  assert.match(lines.slice(first, at).join(' '), /not a required check until the team decides/, 'the comment on the job says what it is');
});

test('ci.yml: triggers are pull_request, push on main and ci/**, and workflow_dispatch', () => {
  const text = readLines('ci.yml').join('\n');
  assert.match(text, /^on:\s*$/m);
  assert.match(text, /^ {2}pull_request:/m);
  assert.match(text, /^ {2}workflow_dispatch:/m);
  assert.match(text, /branches:\s*\[\s*main\s*,\s*"ci\/\*\*"\s*\]/);
});

test('ci.yml: runner labels and Node versions cover Ubuntu and macOS and Node 24.16.0 and 26', () => {
  const lines = readLines('ci.yml');
  const text = lines.join('\n');
  for (const label of ['ubuntu-latest', 'macos-latest']) assert.ok(text.includes(label), label + ' missing');
  const j = jobs(lines);
  assert.match((j.get('static') ?? []).join('\n'), /runs-on:\s*ubuntu-latest/);
  assert.match((j.get('static') ?? []).join('\n'), /node-version:\s*"24\.16\.0"/);
  assert.match((j.get('test') ?? []).join('\n'), MATRIX_OS);
  assert.match((j.get('test') ?? []).join('\n'), /node:\s*\[\s*"24\.16\.0"\s*,\s*"26"\s*\]/);
  assert.match((j.get('grammar') ?? []).join('\n'), MATRIX_OS);
  assert.match((j.get('grammar') ?? []).join('\n'), /node-version:\s*"24\.16\.0"/);
});

test('ci.yml: static job runs lint, typecheck and schema:check once; test job runs build, test, grammar:budget', () => {
  const j = jobs(readLines('ci.yml'));
  const staticJob = (j.get('static') ?? []).join('\n');
  for (const cmd of ['npm run lint', 'npm run typecheck', 'npm run schema:check']) assert.ok(staticJob.includes(cmd), cmd + ' missing from static');
  const testJob = (j.get('test') ?? []).join('\n');
  for (const cmd of ['npm run build', 'npm test', 'npm run grammar:budget', 'node --version', 'npm --version']) assert.ok(testJob.includes(cmd), cmd + ' missing from test');
  for (const cmd of ['npm run lint', 'npm run typecheck', 'npm run schema:check']) assert.ok(!testJob.includes(cmd), cmd + ' must run only in static');
});

test('ci.yml: the static job runs its checks in order, then the release dry run', () => {
  const commands = runBlocks(jobs(readLines('ci.yml')).get('static') ?? []).map(({ text }) => text);
  assert.deepEqual(commands.slice(0, -1), ['npm ci --ignore-scripts', 'npm run lint', 'npm run typecheck', 'npm run schema:check', 'npm run build']);
  assert.match(commands.at(-1) ?? '', /npm publish --dry-run/, 'the release dry run is the last step');
});

// D-08: the team kept both grammar checks, which are not part of the retired evaluation.
test('grammar budget step as the team chose', () => {
  const commands = runBlocks(jobs(readLines('ci.yml')).get('test') ?? []).map(({ text }) => text);
  assert.ok(commands.includes('npm run grammar:budget'), 'the test job no longer runs the grammar budget');
});

test('ci.yml: only the grammar job caches the tree-sitter toolchain and fetches wasi-sdk (D-07)', () => {
  const j = jobs(readLines('ci.yml'));
  const grammar = (j.get('grammar') ?? []).join('\n');
  assert.match(grammar, /uses:\s+actions\/cache@/);
  assert.ok(grammar.includes('${{ runner.os }}-wasi34-binaryen132'));
  assert.ok(grammar.includes('~/.cache/tree-sitter'));
  assert.ok(grammar.includes('~\\AppData\\Local\\tree-sitter'));
  assert.ok(grammar.includes('node scripts/ensure-tree-sitter.ts'));
  assert.ok(grammar.includes('npm run grammar:verify'));
  for (const name of ['static', 'test']) {
    const body = (j.get(name) ?? []).join('\n');
    assert.ok(!body.includes('actions/cache@'), `${name} must not use actions/cache`);
    assert.ok(!body.includes('wasi') && !body.includes('ensure-tree-sitter'), `${name} must not touch the wasi toolchain`);
  }
});

// GUIDE-16: the hook round trip is measured and reported, not used as a gate (PRD 13: no new gate until the team agrees
// what it tests). The step may fail without failing the job, and it takes no argument that could judge a number.
const ROUND_TRIP = 'scripts/hook-roundtrip.ts';

test('the hook round trip step is a report, never a gate', () => {
  const test_ = jobs(readLines('ci.yml')).get('test') ?? [];
  const runs = runBlocks(test_).filter(({ text }) => text.includes(ROUND_TRIP));
  assert.equal(runs.length, 1, 'the test job runs the round trip report once');
  const [report] = runs as [{ text: string; i: number }];
  assert.match(report.text, /^node scripts\/hook-roundtrip\.ts(?: --samples \d+)?$/, 'no argument but a sample count');
  const step = textOf(stepAround(test_, report.i));
  assert.match(step, /^\s*continue-on-error:\s*true\s*$/m, 'the step may fail without failing the job');
  assert.ok(
    runBlocks(test_).some(({ text, i }) => text === 'npm test' && i < report.i),
    'it runs after npm test',
  );
  // Nowhere else: not in another job or workflow, where nothing would make it optional.
  for (const file of files) {
    const mentions = codeLines(readLines(file)).filter(({ text }) => text.includes('hook-roundtrip'));
    assert.equal(mentions.length, file === 'ci.yml' ? 1 : 0, `${file} mentions the round trip`);
  }
  // And it is the only step any workflow makes optional.
  const optional = files.flatMap((file) => codeLines(readLines(file)).filter(({ text }) => /continue-on-error:/.test(text)));
  assert.equal(optional.length, 1, 'one optional step');
});

test('ci.yml: uses no secrets', () => {
  assert.doesNotMatch(readLines('ci.yml').join('\n'), /secrets\./);
});

// Its only job was the strict gates.
test('nightly.yml is gone', () => {
  assert.ok(!files.includes('nightly.yml'), 'nightly.yml is back');
});

test('ci.yml: the grammar job prints each module rebuild hash before it judges them, so a new platform entry comes from evidence', () => {
  const grammar = (jobs(readLines('ci.yml')).get('grammar') ?? []).join('\n');
  const report = grammar.indexOf('node scripts/grammar-build.ts --report');
  const verify = grammar.indexOf('npm run grammar:verify');
  assert.ok(report >= 0, 'the grammar job does not print the rebuild hashes');
  assert.ok(report < verify, 'the hashes are printed before grammar:verify runs');
});

// The opt-in spawn trace (plan 02-46, .planning/debug/windows-freshness.md) was a hosted-Windows diagnostic. It left the
// workflows with the Windows legs, and these tests pin that no workflow loads the preload or mentions the trace.
const TRACE_NEEDLES = /trace-spawns|trace-summary|freshness-trace|GSD_ATLAS_TRACE_FILE|--import\b/;

/** A step as text, without the comment lines that sit between steps and so land in the slice of the one before. */
const textOf = (step: string[]): string => step.filter((line) => !line.trim().startsWith('#')).join('\n');

/** The distinct steps of `lines` (by their first line) that mention the trace. */
function traceSteps(lines: string[]): string[][] {
  const seen = new Set<number>();
  const steps: string[][] = [];
  for (const { text, i } of codeLines(lines)) {
    if (!TRACE_NEEDLES.test(text)) continue;
    // `stepAround` of a nested line (an `env:` entry) stops at the next sibling key, so take the step from its first line.
    const first = lines.indexOf(stepAround(lines, i)[0] as string);
    if (seen.has(first)) continue;
    seen.add(first);
    steps.push(stepAround(lines, first));
  }
  return steps;
}

test('workflows: no workflow loads the spawn-trace preload', () => {
  for (const file of files) assert.deepEqual(traceSteps(readLines(file)), [], `${file} must not mention the trace`);
});

test('workflows: no step is Windows-only, and every matrix job names the Windows decision in a comment', () => {
  for (const file of files) {
    const lines = readLines(file);
    for (const { text, i } of codeLines(lines)) {
      assert.doesNotMatch(text, /windows/i, `${file} line ${i + 1} mentions Windows outside a comment: ${text.trim()}`);
    }
  }
  for (const [file, name] of MATRIX_JOBS) {
    const text = readLines(file).join('\n');
    assert.match(text, /Decision 2026-10-18, Decision 2\) and is not run here/, `${file}: ${name}: the comment naming the decision is missing`);
    assert.ok(text.includes('windows-support-post-alpha.md'), `${file}: the comment names where the Windows work is tracked`);
  }
});

// Decision 2026-10-18 (Decision 2: Windows postponed past the initial alpha). No workflow runs a Windows leg, so every
// matrix job runs on Ubuntu and macOS, both blocking: there is no job-level `continue-on-error` at all.
const jobLevelContinueOnError = (body: string[]): string[] => body.filter((l) => /^ {4}continue-on-error:/.test(l));
const MATRIX_JOBS: [string, string][] = [
  ['ci.yml', 'test'],
  ['ci.yml', 'grammar'],
];

for (const [file, name] of MATRIX_JOBS) {
  test(`${file}: the ${name} job runs on Ubuntu and macOS only and both are blocking`, () => {
    const body = jobs(readLines(file)).get(name) ?? [];
    assert.match(body.join('\n'), MATRIX_OS, 'the matrix is Ubuntu and macOS');
    assert.deepEqual(jobLevelContinueOnError(body), [], `job ${name} has no job-level continue-on-error`);
  });
}

test('ci.yml: the static job and every step of the blocking legs are not made optional', () => {
  const lines = readLines('ci.yml');
  assert.deepEqual(jobLevelContinueOnError(jobs(lines).get('static') ?? []), [], 'static is blocking on its one OS');
  for (const file of files) {
    // No job-level `continue-on-error: true`, which would also exempt Ubuntu and macOS.
    for (const body of jobs(readLines(file)).values()) {
      for (const line of jobLevelContinueOnError(body)) assert.doesNotMatch(line, /:\s*true\s*$/, `${file}: ${line.trim()} exempts every OS`);
    }
  }
});

test('ci.yml: the test job keeps its 30 minute limit for Ubuntu and macOS', () => {
  const body = jobs(readLines('ci.yml')).get('test') ?? [];
  const line = body.find((l) => /^ {4}timeout-minutes:/.test(l)) ?? '';
  assert.match(line, /^ {4}timeout-minutes:\s*30\s*$/, `the test job timeout is a plain 30: ${line.trim()}`);
});

// ---------------------------------------------------------------- the release workflow (quick task 261018-npm-release-pipeline)
//
// release.yml publishes @opengsd/gsd-atlas to npm from GitHub Actions only. It is started by hand, defaults to a dry run,
// refuses a real release unless the ref is main and the repository is public, and grants the OIDC token (id-token: write)
// to the publish job alone. The invariants below are the ones a later edit could silently weaken.

const RELEASE = 'release.yml';
const releaseLines = (): string[] => readLines(RELEASE);
const releaseJob = (name: string): string => (jobs(releaseLines()).get(name) ?? []).join('\n');

/** The text of every `run:` value (inline or block) of a workflow, with the line the key is on. */
function runBlocks(lines: string[]): { text: string; i: number }[] {
  const out: { text: string; i: number }[] = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)(-\s+)?run:\s*(.*)$/.exec(line);
    if (!m) return;
    const keyIndent = (m[1] as string).length + (m[2] === undefined ? 0 : 2);
    const body = [m[3] as string];
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j] ?? '';
      if (!isBlank(next) && indentOf(next) <= keyIndent) break;
      if (!next.trim().startsWith('#')) body.push(next);
    }
    out.push({ text: body.join('\n'), i });
  });
  return out;
}

/** The text of the step named `name` in a job (undefined when absent), comment lines left out. */
const releaseStep = (job: string, name: string): string | undefined => {
  const body = job.split('\n');
  const at = body.findIndex((l) => new RegExp(`^\\s+-\\s+name:\\s*${name.replace(/[()]/g, '\\$&')}\\s*$`).test(l));
  return at < 0 ? undefined : textOf(stepAround(body, at));
};

test('release.yml: it exists and is the only workflow that publishes', () => {
  assert.ok(files.includes(RELEASE), 'release.yml is missing');
  for (const file of files) {
    const text = readLines(file).join('\n');
    if (file !== RELEASE) assert.doesNotMatch(text.replace(/npm publish --dry-run[^\n]*/g, ''), /npm publish|id-token|NPM_TOKEN/, `${file} must not publish or take the OIDC token`);
  }
});

test('release.yml: workflow_dispatch only, with channel (alpha, next, latest; default alpha), dry_run (boolean; default true) and auth (oidc or token; default oidc)', () => {
  const lines = releaseLines();
  const text = lines.join('\n');
  const on = blockUnder(lines, topLevelKey(lines, 'on')).filter((l) => /^ {2}\S/.test(l));
  assert.deepEqual(on.map((l) => l.trim()), ['workflow_dispatch:'], 'release.yml is started by hand and by nothing else');
  const input = (name: string): string[] => {
    const at = lines.findIndex((l) => new RegExp(`^ {6}${name}:\\s*$`).test(l));
    assert.ok(at >= 0, `input ${name} is missing`);
    return blockUnder(lines, at).map((l) => l.trim());
  };
  const channel = input('channel');
  assert.ok(channel.includes('type: choice'));
  assert.ok(channel.includes('default: alpha'));
  assert.deepEqual(channel.filter((l) => l.startsWith('- ')), ['- alpha', '- next', '- latest']);
  const dryRun = input('dry_run');
  assert.ok(dryRun.includes('type: boolean'));
  assert.ok(dryRun.includes('default: true'), 'a release run is a dry run unless the maintainer unticks dry_run');
  const auth = input('auth');
  assert.ok(auth.includes('type: choice') && auth.includes('default: oidc'));
  assert.deepEqual(auth.filter((l) => l.startsWith('- ')), ['- oidc', '- token']);
  assert.doesNotMatch(text, /^ {2}(?:push|pull_request|schedule|release|workflow_call):/m);
});

test('release.yml: jobs are verify and publish; publish needs verify', () => {
  const j = jobs(releaseLines());
  assert.deepEqual([...j.keys()], ['verify', 'publish']);
  assert.match(releaseJob('publish'), /^ {4}needs:\s*verify\s*$/m);
  for (const name of ['verify', 'publish']) assert.match(releaseJob(name), /^ {4}runs-on:\s*ubuntu-latest\s*$/m);
});

test('release.yml: id-token: write is granted to the publish job only; every other scope stays contents: read', () => {
  const text = releaseLines().join('\n');
  assert.equal([...text.matchAll(/id-token:/g)].length, 1, 'id-token appears exactly once');
  assert.doesNotMatch(releaseJob('verify'), /permissions:|id-token/, 'the verify job takes the top-level contents: read and nothing more');
  const publish = releaseJob('publish').split('\n');
  const at = publish.findIndex((l) => /^ {4}permissions:\s*$/.test(l));
  assert.ok(at >= 0, 'the publish job has its own permissions block');
  assert.deepEqual(blockUnder(publish, at).map((l) => l.trim()), ['contents: read', 'id-token: write']);
  assert.doesNotMatch(text, /contents:\s*write|packages:\s*write|actions:\s*write/);
});

test('release.yml: no step is optional (no continue-on-error, no || true) and every job has a timeout', () => {
  const text = releaseLines().join('\n');
  assert.doesNotMatch(text, /continue-on-error/);
  assert.doesNotMatch(text, /\|\|\s*true/);
  for (const [name, body] of jobs(releaseLines())) assert.ok(body.some((l) => TIMEOUT_LINE.test(l)), `job ${name} has no timeout-minutes`);
});

test('release.yml: Node is pinned to 24.16.0 like ci.yml, with no package cache in a release build', () => {
  for (const name of ['verify', 'publish']) {
    const job = releaseJob(name);
    assert.match(job, /node-version:\s*"24\.16\.0"/, `${name}: Node 24.16.0`);
    assert.match(job, /package-manager-cache:\s*false/, `${name}: no cache in a release build`);
    assert.doesNotMatch(job, /^\s+cache:/m);
  }
});

test('release.yml verify job order without pre-registration', () => {
  const verify = releaseJob('verify');
  const order = [
    'npm ci --ignore-scripts',
    'node scripts/release-check.ts --tool-versions',
    'npm run typecheck',
    'npm run lint',
    'npm run build',
    'npm run schema:check',
    'npm test',
    'node scripts/release-check.ts --channel "$CHANNEL"',
    'npm pack --ignore-scripts',
    'actions/upload-artifact@',
  ];
  let from = 0;
  for (const needle of order) {
    const at = verify.indexOf(needle, from);
    assert.ok(at >= from, `${needle} is missing from the verify job or out of order`);
    from = at + needle.length;
  }
  assert.doesNotMatch(verify, /\bnpm\s+publish\b/, 'the verify job never publishes');
  assert.doesNotMatch(verify, /Pre-registration|verify-prereg/, 'the retired pre-registration step is back');
});

test('release.yml: a real release is refused unless the ref is main and the repository is public, in both jobs and before anything else', () => {
  for (const name of ['verify', 'publish']) {
    const job = releaseJob(name);
    const guard = releaseStep(job, 'Refuse a real release unless the ref is main and the repository is public');
    assert.ok(guard !== undefined, `${name}: the guard step is missing`);
    assert.match(guard, /^\s+if:\s*\$\{\{\s*!inputs\.dry_run\s*\}\}\s*$/m, `${name}: the guard runs for real releases`);
    assert.match(guard, /refs\/heads\/main/);
    assert.match(guard, /\.private/);
    assert.match(guard, /exit 1/);
    assert.doesNotMatch(guard, /continue-on-error/);
    // The guard is the first step that does anything: before npm ci in verify and before the publish steps.
    const first = job.indexOf('Refuse a real release');
    for (const later of ['npm ci', 'npm publish', 'actions/download-artifact@', 'actions/setup-node@']) {
      const at = job.indexOf(later);
      if (at >= 0) assert.ok(first < at, `${name}: the guard comes before ${later}`);
    }
  }
});

test('release.yml: the publish job uses the npm-publish environment and publishes with provenance, public access and the channel as the tag', () => {
  const publish = releaseJob('publish');
  assert.match(publish, /^ {4}environment:\s*npm-publish\s*$/m);
  const publishCommands = publish.split('\n').filter((l) => /\bnpm publish\b/.test(l) && !l.trim().startsWith('#'));
  assert.equal(publishCommands.length, 4, 'two steps (oidc, token), each with a dry-run and a real command');
  for (const command of publishCommands) {
    assert.match(command, /--provenance/);
    assert.match(command, /--access public/);
    assert.match(command, /--tag "\$CHANNEL"/, 'the dist-tag is the channel input, never a literal');
    assert.doesNotMatch(command, /--tag latest|--tag=latest/);
  }
  assert.equal(publishCommands.filter((l) => /--dry-run/.test(l)).length, 2, 'half of them are the dry-run form');
  // The dry-run form is chosen by one test on DRY_RUN and the real form is its else branch.
  assert.match(publish, /if \[ "\$DRY_RUN" = "true" \]; then/);
  assert.match(publish, /actions\/download-artifact@/, 'the tarball that was checked is the tarball that is published');
});

test('release.yml: the OIDC step takes no token and the token step is the only user of NPM_TOKEN', () => {
  const publish = releaseJob('publish');
  const oidc = releaseStep(publish, 'Publish with trusted publishing (OIDC)');
  const token = releaseStep(publish, 'Publish with an npm token (fallback)');
  assert.ok(oidc !== undefined && token !== undefined, 'both publish steps exist');
  assert.match(oidc, /^\s+if:\s*\$\{\{\s*inputs\.auth == 'oidc'\s*\}\}\s*$/m);
  assert.match(token, /^\s+if:\s*\$\{\{\s*inputs\.auth == 'token'\s*\}\}\s*$/m);
  assert.doesNotMatch(oidc, /NODE_AUTH_TOKEN|secrets\./);
  assert.match(token, /^\s+NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}\s*$/m);
  const secretsUsed = [...releaseLines().join('\n').matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
  assert.deepEqual(secretsUsed, ['NPM_TOKEN'], 'NPM_TOKEN is the only secret and it appears once');
});

test('release.yml: workflow inputs reach shell code through env, never by interpolation into a run block', () => {
  const blocks = runBlocks(releaseLines());
  assert.ok(blocks.length > 5, 'the run blocks were found');
  for (const { text, i } of blocks) {
    assert.ok(!text.includes('${{'), `line ${i + 1}: an expression inside a run block`);
  }
});

test('release.yml: it checks the toolchain that trusted publishing needs, in both jobs', () => {
  assert.match(releaseJob('publish'), /node scripts\/release-check\.ts --tool-versions/);
  assert.match(releaseJob('verify'), /node scripts\/release-check\.ts --tool-versions/);
});

test('ci.yml: the static job rehearses the release on every pull request (release-check and npm publish --dry-run)', () => {
  const staticJob = (jobs(readLines('ci.yml')).get('static') ?? []).join('\n');
  const build = staticJob.indexOf('npm run build');
  const check = staticJob.indexOf('node scripts/release-check.ts --channel auto');
  const rehearsal = staticJob.indexOf('npm publish --dry-run --ignore-scripts --tag');
  assert.ok(build >= 0 && check > build, 'release-check runs after the build, on the channel the version names');
  assert.ok(rehearsal > check, 'npm publish --dry-run follows release-check');
  assert.doesNotMatch(staticJob, /npm publish(?![^\n]*--dry-run)/, 'ci.yml never publishes for real');
  assert.doesNotMatch(readLines('ci.yml').join('\n'), /id-token|NPM_TOKEN/);
});

// The workflow that a how-to page gives readers to copy. It runs a pull request's own code, so it has to stay safe.
test('the workflow example of the check page runs a pull request with no more than a read token', () => {
  const page = fs.readFileSync(path.join(root, 'docs', 'how-to', 'check-commits-and-pull-requests.md'), 'utf8').split(/\r?\n/);
  const examples: string[][] = [];
  let open: string[] | undefined;
  for (const line of page) {
    if (open === undefined) {
      if (line.trim() === '```yaml') examples.push((open = []));
    } else if (line.trim() === '```') open = undefined;
    else open.push(line);
  }
  assert.equal(examples.length, 2, 'the workflow and the step that replaces its last one');
  const [workflow = []] = examples;
  const text = workflow.join('\n');
  assert.match(text, /^on:\n {2}pull_request:\n\npermissions:\n {2}contents: read\n\njobs:\n/m, 'one trigger and one read permission');
  assert.equal(text.match(/^\s*permissions:/gm)?.length, 1, 'no job widens the permissions');
  assert.match(text, /persist-credentials: false/);
  const all = examples.map((lines) => lines.join('\n')).join('\n');
  assert.doesNotMatch(all, /pull_request_target|secrets\./);
  const uses = all.split('\n').filter((line) => /^\s*(?:- )?uses:/.test(line));
  assert.ok(uses.length > 0 && uses.every((line) => /@[0-9a-f]{40} # v\d/.test(line)), 'every action is pinned to a commit');
  const commands = runBlocks(workflow).map((run) => run.text);
  assert.ok(
    commands.some((run) => /^npm install -g --ignore-scripts @opengsd\/gsd-atlas@\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?$/.test(run)),
    'gsd-atlas is installed from npm at one exact version, without install scripts',
  );
  assert.equal(all.match(/@opengsd\/gsd-atlas/g)?.length, 1, 'no second install of gsd-atlas');
  assert.equal(commands.at(-1), 'gsd-atlas check --base "$BASE_SHA"', 'the installed command runs the check');
  for (const lines of examples) {
    for (const { text: run } of runBlocks(lines)) assert.ok(!run.includes('${{'), `an expression inside a run block: ${run}`);
    assert.match(lines.join('\n'), /env:\n\s+BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n[\s\S]*gsd-atlas check --base "\$BASE_SHA"/);
  }
});
