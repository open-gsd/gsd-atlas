/**
 * The check of a diff (RULE-06, RULE-08, GUIDE-13; D-02, D-11, D-40, D-50, D-51; plan 05-31), on real temporary git
 * repositories: what is compared with what, the three results a check can have, the linter rules, and older breaks. The
 * Node API data, the rules, the ESLint stand-in and every source line are invented.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner, createRecordingRunner, eslintWorkerShape } from '../command-runner/index.ts';
import type { CommandRunner, RecordingRunner } from '../command-runner/index.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import { verdictSchema } from '../guide/index.ts';
import { confirmProfile, createRepositoryWriter, previewConfirm, resolveLinterWorkerPath } from '../rulebook/index.ts';
import { parseNodeApi } from '../sdk/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { runCheck } from './check.ts';
import type { CheckDeps, CheckInput, CheckResult } from './check.ts';
import { createFactsKeeper } from './facts.ts';
import { createHost } from './host.ts';
import type { HostOptions, HostOrigin } from './types.ts';
import { LINTER_PROVIDER } from './linter.ts';
import { createProfileReader } from './profile-reading.ts';
import { projectFs } from './profile.ts';
import { resolveRepository } from './route.ts';
import type { Resolved } from './route.ts';
import { composeRulebook } from './rulebook.ts';
import { createRuleSets } from './rules.ts';

const BUILTIN = path.resolve(import.meta.dirname, '..', '..', 'modules');
const engine = createGrammarEngine();
after(() => engine.dispose());

const SHAPES = [eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() })];
const setup = createRealRunner({ decide: allowAll });

const DOCUMENT = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [
        { type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1, meta: { added: ['v24.0.0'] } },
        { type: 'method', name: 'polish', textRaw: '`widgets.polish()`', stability: 2 },
      ],
    },
  ],
};

const PACKAGE = '{ "name": "widgets-app", "type": "module", "engines": { "node": ">=24.0.0" } }\n';
const PLAIN = "export const farewell = 'bye';\n";
/** One use of an experimental function of the invented module. */
const BROKEN = "import { frobnicate } from 'node:widgets';\nexport const a = frobnicate();\n";
/** The same break in a file of its own, so that it is no copy of the file that holds `BROKEN`. */
const alsoBroken = (name: string): string => `${BROKEN}export const ${name} = 1;\n`;
const EVAL = 'export const run = (text) => eval(text);\n';
const CONFIG = 'export default [{ rules: {} }];\n';

/** Just enough of ESLint for the worker: it reports `no-eval` on every line that calls `eval`. */
const STAND_IN = `
const fs = require('node:fs');
const path = require('node:path');
class ESLint {
  constructor(options) { this.cwd = options.cwd; }
  async findConfigFile(file) {
    for (let dir = path.dirname(file); dir.startsWith(this.cwd); dir = path.dirname(dir)) {
      const found = path.join(dir, 'eslint.config.js');
      if (fs.existsSync(found)) return found;
    }
    return undefined;
  }
  async calculateConfigForFile() { return { rules: {} }; }
  async lintText(code) {
    return [{ messages: code.split('\\n').flatMap((text, at) => (text.includes('eval(') ? [{ ruleId: 'no-eval', line: at + 1 }] : [])) }];
  }
}
module.exports = { ESLint };
`;

const APPROVAL = 'generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\nverified:\n  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\n';

const rule = (title: string, check: string, approval = APPROVAL): string =>
  `---\ntype: Governed Rule\ntitle: ${title}\nx-atlas-check: ${check}\nx-atlas-approved-way: { text: Use the team module. }\n${approval}---\n`;

const NO_LOGGER = rule('Use the team logger', '{ kind: banned_import, specifier: invented-logger }');
const NO_CLOCK = rule('Use the team clock', '{ kind: banned_import, specifier: invented-clock }');
const NO_EVAL = rule('No eval', '{ kind: required_lint_rule, linter_rule: no-eval }');
const LOGS = "import log from 'invented-logger';\nexport const run = () => log();\n";
const CLOCKS = "import now from 'invented-clock';\nexport const at = () => now();\n";

/** The files of a repository whose linter rule the check can run: a committed config, a rule and an ignored stand-in. */
const LINTED: Readonly<Record<string, string>> = {
  '.gitignore': 'node_modules/\n',
  'eslint.config.js': CONFIG,
  'okf/atlas/rules/no-eval.md': NO_EVAL,
};

interface World {
  readonly repo: TempGitRepo;
  readonly resolved: Resolved;
  readonly deps: CheckDeps;
  /** The starts of the linter worker. */
  readonly linter: RecordingRunner;
  check(input?: Partial<CheckInput>): Promise<CheckResult>;
  /** Put the invented module's facts into the catalog. */
  facts(): Promise<void>;
  /** Confirm the proposed profile as a person at the command line would, and commit it. */
  confirm(): Promise<void>;
  stage(files: Readonly<Record<string, string>>): Promise<void>;
}

interface Options {
  readonly shared?: Readonly<Record<string, string>>;
  readonly disabled?: readonly string[];
  readonly runner?: (real: CommandRunner) => CommandRunner;
  readonly tree?: (real: SourceTree) => SourceTree;
  readonly maxFiles?: number;
}

/** A folder outside every repository, with the given files. */
function folder(t: TestContext, files: Readonly<Record<string, string>>): string {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const dir = path.join(tmp.path, 'team-rules');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

async function world(t: TestContext, committed: Readonly<Record<string, string>>, options: Options = {}): Promise<World> {
  const repo = await createTempGitRepo({ runner: setup, world: { committed } });
  const tmp = makeTempDir();
  const userDir = path.join(tmp.path, 'user');
  const catalog = catalogFile(path.join(tmp.path, 'cache'));
  if (committed['eslint.config.js'] !== undefined) {
    repo.write('node_modules/eslint/package.json', '{ "name": "eslint", "version": "10.0.0", "main": "index.cjs" }\n');
    repo.write('node_modules/eslint/index.cjs', STAND_IN);
  }
  const real = createRealRunner({ builtinShapes: SHAPES });
  const linter = createRecordingRunner({ builtinShapes: SHAPES, delegate: options.runner?.(real) ?? real });
  const makeTree = (repoDir: string): SourceTree => {
    const made = createSourceTree({ runner: createRealRunner(), repoDir, envOverlay: repo.envOverlay });
    return options.tree?.(made) ?? made;
  };
  const sharedDir = options.shared === undefined ? undefined : folder(t, options.shared);
  const ruleSets = createRuleSets({ catalog: { file: catalog }, sharedDir, configIgnored: false, clock: systemClock });
  const facts = createFactsKeeper({ catalog: { file: catalog }, clock: systemClock, disabled: false, background: false });
  const rulebook = composeRulebook({
    engine,
    roots: { repoRoot: repo.dir, userDir, builtinDir: BUILTIN, npmRoots: [] },
    catalogFile: catalog,
    ruleSets,
    typesOf: (at) => facts.typesOf(at),
  });
  t.after(async () => {
    await rulebook.close();
    await facts.close();
    await ruleSets.close();
    tmp.cleanup();
    repo.cleanup();
  });
  const resolved = await resolveRepository({ repo: repo.dir }, repo.dir, makeTree);
  assert.ok(resolved !== null);
  const deps: CheckDeps = {
    rulebook,
    ruleSets,
    facts,
    readingOf: createProfileReader().read,
    makeTree,
    runner: () => linter,
    disabled: options.disabled ?? [],
    ...(options.maxFiles === undefined ? {} : { maxFiles: options.maxFiles }),
  };
  return {
    repo,
    resolved,
    deps,
    linter,
    check: (input = {}) => runCheck({ repo: resolved, mode: { worktree: true }, askedThrough: 'command', ...input }, deps),
    async facts() {
      const parsed = parseNodeApi(DOCUMENT, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-12-23T00:00:00.000Z' });
      assert.ok(!('error' in parsed), JSON.stringify(parsed));
      const opened = await openCatalog({ file: catalog });
      opened.replaceSdk(parsed.sdk, parsed.symbols);
      opened.close();
    },
    async confirm() {
      const project = { fs: projectFs(resolved), root: '', edits: {} };
      const preview = await previewConfirm(project);
      assert.ok(preview.ok, JSON.stringify(preview));
      const written = await confirmProfile({
        ...project,
        writer: createRepositoryWriter(repo.dir),
        previewSha256: preview.sha256,
        humanId: 'reviewer',
        origin: 'cli',
        clock: systemClock,
        version: '0.0.0-test',
      });
      assert.ok(written.ok, JSON.stringify(written));
      await repo.commitAll('confirm the profile');
    },
    async stage(files) {
      for (const [name, text] of Object.entries(files)) repo.write(name, text);
      await repo.git(['add', '--', ...Object.keys(files)]);
    },
  };
}

/** A project with a confirmed profile and facts, so that the Node rules can block. */
async function confirmed(t: TestContext, committed: Readonly<Record<string, string>> = {}, options: Options = {}): Promise<World> {
  const made = await world(t, { 'package.json': PACKAGE, 'src/a.js': PLAIN, ...committed }, options);
  await made.facts();
  await made.confirm();
  return made;
}

/** Every break of the verdict, as path and key. */
function breaksOf({ verdict }: CheckResult): (readonly [string | undefined, string])[] {
  if (verdict.kind === 'proceed') return [];
  return [verdict, ...(verdict.more_breaks ?? [])].map(({ path: file, rule: broken }) => [file, broken.id] as const);
}

const reasonsFor = ({ unchecked }: CheckResult, id: string): string[] => unchecked.filter(({ rule_id }) => rule_id === id).map(({ reason }) => reason);
const contextOf = ({ verdict }: CheckResult): string => (verdict.kind === 'proceed' ? (verdict.context ?? '') : '');

test('a change of documentation alone has no rule that applies', async (t) => {
  const made = await world(t, { 'README.md': '# demo\n' });
  made.repo.write('README.md', '# demo, changed\n');
  const found = await made.check();
  assert.equal(found.outcome, 'no_rule_applies');
  assert.equal(found.checked, 0);
  assert.deepEqual(found.unchecked, []);
  assert.deepEqual(found.failures, []);
  assert.equal(found.compared.files, 1);
  assert.equal(found.verdict.kind, 'proceed');
  assert.ok(found.verdict.kind === 'proceed' && found.verdict.degraded?.includes('no_rules'));
  assert.match(contextOf(found), /No Atlas rule applies/);

  // A rules folder that is not there is a failure to name, and nothing is left unchecked by it for documentation.
  const missing = await made.check({ rulesDir: path.join(made.repo.dir, 'no-such-folder') });
  assert.equal(missing.outcome, 'no_rule_applies');
  assert.deepEqual(missing.unchecked, []);
  assert.deepEqual(missing.failures, [{ source: 'shared', reason: 'folder_missing' }]);
});

test('rules that apply and cannot be checked are another result', async (t) => {
  const made = await world(t, { 'README.md': '# demo\n', 'src/a.js': PLAIN, 'package.json': PACKAGE });
  await made.confirm();
  made.repo.write('src/a.js', BROKEN);
  made.repo.write('README.md', '# demo, changed\n');
  const without = await made.check();
  assert.equal(without.outcome, 'nothing_checked');
  assert.equal(without.checked, 0);
  assert.ok(reasonsFor(without, 'atlas/experimental-api').includes('sdk_facts_missing'), JSON.stringify(without.unchecked));

  await made.facts();
  const withFacts = await made.check();
  assert.equal(withFacts.outcome, 'checked', JSON.stringify(withFacts.unchecked));
  assert.ok(withFacts.checked > 0);
  assert.deepEqual(breaksOf(withFacts), [['src/a.js', 'atlas/experimental-api']]);
});

test('a check enforces a rule in a file it names and leaves out a rule for another platform', async (t) => {
  const made = await confirmed(t, {
    'okf/atlas/rules/logger.md': rule('Use the team logger', '{ kind: banned_import, specifier: invented-logger, folders: [src/legacy.ts] }'),
    'okf/atlas/rules/clock.md': rule('Use the team clock', '{ kind: banned_import, specifier: invented-clock }', `x-atlas-platforms: [ios]\n${APPROVAL}`),
  });
  await made.facts();
  await made.stage({ 'src/legacy.ts': LOGS, 'src/clock.js': CLOCKS });
  const result = await made.check();
  assert.deepEqual(breaksOf(result), [['src/legacy.ts', 'repo/logger']], JSON.stringify(result.verdict));
  assert.ok(!JSON.stringify(result.verdict).includes('repo/clock'));
});

test('a rename brings no new break', async (t) => {
  const made = await confirmed(t, { 'src/old.js': BROKEN });
  await made.repo.git(['mv', 'src/old.js', 'src/new.js']);
  const moved = await made.check({ mode: { staged: true } });
  assert.equal(moved.verdict.kind, 'proceed', JSON.stringify(moved.verdict));
  assert.equal(moved.older.count, 1);
  assert.equal(moved.compared.files, 2);

  await made.stage({ 'src/b.js': alsoBroken('b'), 'src/c.js': alsoBroken('c') });
  const added = await made.check({ mode: { staged: true } });
  assert.deepEqual(breaksOf(added), [
    ['src/b.js', 'atlas/experimental-api'],
    ['src/c.js', 'atlas/experimental-api'],
  ]);
});

test('a staged break is found although the working tree is clean', async (t) => {
  const made = await confirmed(t);
  await made.stage({ 'src/a.js': BROKEN });
  made.repo.write('src/a.js', PLAIN);
  const staged = await made.check({ mode: { staged: true } });
  assert.deepEqual(breaksOf(staged), [['src/a.js', 'atlas/experimental-api']]);
  assert.equal(staged.compared.base, (await made.repo.git(['rev-parse', 'HEAD'])).trim());
  const worktree = await made.check();
  assert.equal(worktree.verdict.kind, 'proceed');
  assert.equal(worktree.compared.files, 0);

  // Another index is read when one is named, as a commit of some files names its own.
  const index = path.join(made.repo.dir, '.git', 'other-index');
  fs.copyFileSync(path.join(made.repo.dir, '.git', 'index'), index);
  await made.repo.git(['reset', '--quiet']);
  assert.deepEqual(breaksOf(await made.check({ mode: { staged: true } })), []);
  assert.deepEqual(breaksOf(await made.check({ mode: { staged: true, indexFile: index } })), [['src/a.js', 'atlas/experimental-api']]);
});

test('a conflicted file is named as not checked', async (t) => {
  const made = await confirmed(t);
  await made.repo.git(['switch', '--quiet', '-c', 'other']);
  made.repo.write('src/a.js', "export const farewell = 'ciao';\n");
  await made.repo.commitAll('theirs');
  await made.repo.git(['switch', '--quiet', 'main']);
  made.repo.write('src/a.js', "export const farewell = 'adieu';\n");
  await made.repo.commitAll('ours');
  await assert.rejects(made.repo.git(['merge', 'other']));
  for (const mode of [{ staged: true } as const, { worktree: true } as const]) {
    const found = await made.check({ mode });
    assert.deepEqual(found.not_read?.files, [{ path: 'src/a.js', why: 'merge_conflict' }], JSON.stringify(mode));
    assert.ok(reasonsFor(found, 'atlas/experimental-api').includes('parse_failed'), JSON.stringify(found.unchecked));
    assert.notEqual(found.outcome, 'no_rule_applies');
    assert.match(contextOf(found), /src\/a\.js/);
  }
});

test('a committed profile that can not be read leaves a check with nothing judged, and an edit is let through', async (t) => {
  let fails = false;
  const profile = 'okf/atlas/environment-profile.md';
  const made = await confirmed(
    t,
    { 'okf/atlas/rules/logger.md': NO_LOGGER },
    {
      // As git does when it fails or runs out of time, for the one read of the committed profile.
      tree: (real) => ({
        ...real,
        readMany: (commit, paths, options) => (fails && paths.length === 1 && paths[0] === profile ? Promise.reject(new Error('invented')) : real.readMany(commit, paths, options)),
      }),
    },
  );
  const base = (await made.repo.git(['rev-parse', 'HEAD'])).trim();
  // An edit of the profile waits for a person, so the committed one is the one in force.
  made.repo.write(profile, fs.readFileSync(path.join(made.repo.dir, profile), 'utf8').replace('node: 24.0.0', 'node: 99.0.0'));
  await made.stage({ 'src/a.js': LOGS });
  assert.deepEqual(breaksOf(await made.check({ mode: { staged: true } })), [['src/a.js', 'repo/logger']]);

  fails = true;
  for (const mode of [{ staged: true } as const, { base, worktree: true } as const]) {
    // A reader that kept nothing of HEAD, as a host that has just started.
    const found = await runCheck({ repo: made.resolved, mode, askedThrough: 'command' }, { ...made.deps, readingOf: createProfileReader().read });
    assert.equal(found.outcome, 'nothing_checked', JSON.stringify([mode, found]));
    assert.deepEqual([found.enforcing, found.checked, found.verdict.kind], [true, 0, 'proceed']);
    assert.ok(reasonsFor(found, 'repo/logger').includes('rule_unreadable'), JSON.stringify(found.unchecked));
  }

  const reading = await createProfileReader().read(made.resolved);
  const edit = await made.deps.rulebook.judgeChanges(made.resolved, [{ path: 'src/b.js', before: null, after: LOGS }], reading, 'fast');
  assert.deepEqual([edit.breaks, edit.checked], [[], []]);
  assert.ok(edit.unchecked.some((each) => each.rule_id === 'repo/logger' && each.reason === 'rule_unreadable'), JSON.stringify(edit.unchecked));
});

test('a profile whose reading fails leaves a commit check with nothing judged, not advised only', async (t) => {
  const made = await confirmed(t, { 'okf/atlas/rules/logger.md': NO_LOGGER });
  await made.stage({ 'src/a.js': LOGS });
  const found = await runCheck({ repo: made.resolved, mode: { staged: true }, askedThrough: 'command' }, { ...made.deps, readingOf: () => Promise.resolve(null) });
  assert.deepEqual([found.outcome, found.enforcing, found.checked], ['nothing_checked', true, 0]);
  assert.ok(reasonsFor(found, 'repo/logger').includes('rule_unreadable'), JSON.stringify(found.unchecked));
});

test('a branch is compared with its merge base, and the working tree on request', async (t) => {
  const made = await confirmed(t);
  const fork = (await made.repo.git(['rev-parse', 'HEAD'])).trim();
  await made.repo.git(['switch', '--quiet', '-c', 'feature']);
  made.repo.write('src/b.js', BROKEN);
  await made.repo.commitAll('a break on the branch');
  await made.repo.git(['switch', '--quiet', 'main']);
  made.repo.write('src/main-only.js', BROKEN);
  await made.repo.commitAll('a break on main');
  await made.repo.git(['switch', '--quiet', 'feature']);

  const branch = await made.check({ mode: { base: 'main' } });
  assert.deepEqual(breaksOf(branch), [['src/b.js', 'atlas/experimental-api']]);
  assert.equal(branch.compared.base, fork);
  assert.equal(branch.compared.no_common_commit, undefined);

  made.repo.write('src/c.js', BROKEN);
  assert.deepEqual(breaksOf(await made.check({ mode: { base: 'main' } })), [['src/b.js', 'atlas/experimental-api']]);
  assert.deepEqual(breaksOf(await made.check({ mode: { base: 'main', worktree: true } })), [
    ['src/b.js', 'atlas/experimental-api'],
    ['src/c.js', 'atlas/experimental-api'],
  ]);
  await assert.rejects(made.check({ mode: { base: 'no-such-commit' } }), { code: 'invalid_args' });
  const output = path.join(made.repo.dir, 'written');
  await assert.rejects(made.check({ mode: { base: `--output=${output}` } }), { code: 'invalid_args' });
  assert.equal(fs.existsSync(output), false);

  await made.repo.git(['switch', '--quiet', '--orphan', 'unrelated']);
  await made.repo.git(['commit', '--quiet', '--allow-empty', '-m', 'alone']);
  const alone = await made.check({ mode: { base: 'main' } });
  assert.equal(alone.compared.no_common_commit, true);
  assert.equal(alone.compared.base, (await made.repo.git(['rev-parse', 'main'])).trim());
});

test('a commit named from HEAD is the one of the checked worktree', async (t) => {
  const made = await confirmed(t);
  const where = path.join(made.repo.dir, '..', 'linked');
  await made.repo.git(['worktree', 'add', '--quiet', '-b', 'side', where]);
  fs.writeFileSync(path.join(where, 'src', 'b.js'), BROKEN);
  await made.repo.git(['-C', where, 'add', '--', 'src/b.js']);
  await made.repo.git(['-C', where, 'commit', '--quiet', '-m', 'side']);
  const resolved = await resolveRepository({ repo: where }, where, made.deps.makeTree);
  assert.ok(resolved !== null);
  const found = await made.check({ repo: resolved, mode: { base: 'HEAD~1' } });
  assert.deepEqual(breaksOf(found), [['src/b.js', 'atlas/experimental-api']]);
});

test('before the first commit everything staged is new', async (t) => {
  const made = await world(t, {});
  made.repo.write('okf/atlas/rules/logger.md', NO_LOGGER);
  await made.stage({ 'src/a.js': LOGS });
  const found = await made.check({ mode: { staged: true } });
  assert.equal(found.compared.base, null);
  assert.equal(found.compared.files, 1);
  assert.equal(found.older.count, 0);
  assert.equal(found.outcome, 'checked', JSON.stringify(found.unchecked));
});

test('an empty diff says so', async (t) => {
  const made = await confirmed(t);
  for (const mode of [{ staged: true } as const, { worktree: true } as const, { base: 'HEAD' } as const]) {
    const found = await made.check({ mode });
    assert.equal(found.outcome, 'no_rule_applies', JSON.stringify(mode));
    assert.equal(found.compared.files, 0);
    assert.equal(found.verdict.kind, 'proceed');
    assert.match(contextOf(found), /No file changed/);
  }
});

test('the rules in force are those of the approved versions, with the base commit as the committed side', async (t) => {
  const made = await confirmed(t, { 'okf/atlas/rules/logger.md': NO_LOGGER });
  await made.repo.git(['switch', '--quiet', '-c', 'feature']);
  // The branch takes the approval away and breaks the rule.
  made.repo.write('okf/atlas/rules/logger.md', rule('Use the team logger', '{ kind: banned_import, specifier: invented-logger }', ''));
  made.repo.write('src/b.js', LOGS);
  await made.repo.commitAll('drop the approval');
  const branch = await made.check({ mode: { base: 'main' } });
  assert.deepEqual(breaksOf(branch), [
    ['okf/atlas/rules/logger.md', 'atlas/unreviewed-approval'],
    ['src/b.js', 'repo/logger'],
  ], JSON.stringify(branch.verdict));
  // Against the branch's own commit the rule has no approval left and only advises.
  made.repo.write('src/c.js', LOGS);
  const own = await made.check();
  assert.deepEqual(breaksOf(own), []);
});

test('another rules folder replaces the shared one for one check', async (t) => {
  const made = await confirmed(t, {}, { shared: { 'logger.md': NO_LOGGER } });
  made.repo.write('src/b.js', LOGS);
  made.repo.write('src/c.js', CLOCKS);
  assert.deepEqual(breaksOf(await made.check()), [['src/b.js', 'shared/logger']]);
  const other = folder(t, { 'clock.md': NO_CLOCK });
  assert.deepEqual(breaksOf(await made.check({ rulesDir: other })), [['src/c.js', 'shared/clock']]);
  assert.deepEqual(breaksOf(await made.check()), [['src/b.js', 'shared/logger']]);

  const missing = await made.check({ rulesDir: path.join(other, 'gone') });
  assert.deepEqual(missing.failures, [{ source: 'shared', reason: 'folder_missing' }]);
  assert.ok(missing.unchecked.some(({ reason }) => reason === 'shared_rules_unreadable'), JSON.stringify(missing.unchecked));
});

test('before the profile is confirmed every break is advice', async (t) => {
  const made = await world(t, { 'okf/atlas/rules/logger.md': NO_LOGGER, 'src/a.js': PLAIN });
  made.repo.write('src/a.js', LOGS);
  const found = await made.check();
  assert.equal(found.enforcing, false);
  assert.equal(found.verdict.kind, 'proceed');
  assert.deepEqual(
    found.verdict.advice?.map(({ path: file, rule: advised }) => [file, advised.id]),
    [['src/a.js', 'repo/logger']],
  );
  assert.ok(found.verdict.kind === 'proceed' && found.verdict.degraded?.includes('profile_unconfirmed'));
  assert.equal('profile_pending' in found, false);
});

test('a profile change that waits for a person is said, while the committed one is in force', async (t) => {
  const made = await confirmed(t);
  assert.equal('profile_pending' in (await made.check()), false);
  made.repo.write(PROFILE, fs.readFileSync(path.join(made.repo.dir, PROFILE), 'utf8').replace('node: 24.0.0', 'node: 99.0.0'));
  const found = await made.check();
  assert.equal(found.enforcing, true);
  assert.equal(found.profile_pending, 'edited_after_confirmation');
});

test('older breaks are counted and listed only on request', async (t) => {
  const made = await confirmed(t, { 'src/old.js': BROKEN });
  made.repo.write('src/old.js', `${BROKEN}export const b = 1;\n`);
  const counted = await made.check();
  assert.equal(counted.verdict.kind, 'proceed');
  assert.equal(counted.verdict.advice, undefined);
  assert.deepEqual(counted.older, { count: 1 });
  const listed = await made.check({ includeOlder: true });
  assert.equal(listed.older.count, 1);
  assert.deepEqual(
    listed.older.breaks?.map(({ path: file, rule: older }) => [file, older.id]),
    [['src/old.js', 'atlas/experimental-api']],
  );
  assert.equal(listed.older.breaks?.[0]?.facts.length === 0, false);
});

test('every check includes the linter rules', async (t) => {
  const made = await world(t, { ...LINTED, 'src/run.js': PLAIN });
  made.repo.write('src/run.js', EVAL);
  for (const askedThrough of ['ask', 'command'] as const) {
    made.linter.reset();
    const found = await made.check({ askedThrough });
    assert.equal(found.outcome, 'checked', JSON.stringify(found.unchecked));
    assert.deepEqual(reasonsFor(found, 'repo/no-eval'), []);
    // The profile is not confirmed here, so the break is advice. One linter run reads the old and the new text.
    assert.deepEqual(
      found.verdict.advice?.map(({ rule: advised, key }) => [advised.id, key]),
      [['repo/no-eval', 'eslint:no-eval']],
    );
    assert.equal(made.linter.starts.length, 1, askedThrough);
  }
  const off = await world(t, { ...LINTED, 'src/run.js': PLAIN }, { disabled: [LINTER_PROVIDER] });
  off.repo.write('src/run.js', EVAL);
  for (const askedThrough of ['ask', 'command'] as const) {
    const found = await off.check({ askedThrough });
    assert.deepEqual(reasonsFor(found, 'repo/no-eval'), ['linter_disabled']);
    assert.equal(off.linter.starts.length, 0);
  }
});

test('named paths limit what a check reports and change nothing about the judging', async (t) => {
  const made = await confirmed(t, { 'src/old.js': BROKEN });
  await made.repo.git(['mv', 'src/old.js', 'src/new.js']);
  made.repo.write('src/b.js', alsoBroken('b'));
  made.repo.write('README.md', '# demo\n');
  const whole = await made.check();
  assert.deepEqual(breaksOf(whole), [['src/b.js', 'atlas/experimental-api']]);
  const moved = await made.check({ paths: ['src/new.js'] });
  assert.deepEqual(breaksOf(moved), []);
  assert.equal(moved.older.count, 1);
  assert.equal(moved.compared.files, 1);
  assert.deepEqual(breaksOf(await made.check({ paths: ['src/b.js'] })), [['src/b.js', 'atlas/experimental-api']]);
  const words = await made.check({ paths: ['README.md'] });
  assert.equal(words.outcome, 'no_rule_applies');
  assert.equal(words.older.count, 0);
});

test('two checks of one repository run one linter at a time', async (t) => {
  let running = 0;
  let most = 0;
  const made = await world(t, { ...LINTED, 'src/run.js': PLAIN }, {
    runner: (real) => ({
      run: async (spec, context) => {
        running += 1;
        most = Math.max(most, running);
        try {
          return await real.run(spec, context);
        } finally {
          running -= 1;
        }
      },
      stream: (spec, context) => real.stream(spec, context),
    }),
  });
  made.repo.write('src/run.js', EVAL);
  const both = await Promise.all([made.check(), made.check()]);
  assert.equal(made.linter.starts.length, 2);
  assert.equal(most, 1);
  assert.deepEqual(both[0], both[1]);
});

test('the order git lists files in changes nothing', async (t) => {
  let turned = false;
  const reversed = <T>(map: ReadonlyMap<string, T>): Map<string, T> => new Map([...map].reverse());
  const made = await confirmed(t, {}, {
    tree: (real) => ({
      ...real,
      listTree: async (commit) => {
        const listed = await real.listTree(commit);
        return turned ? { ...listed, entries: [...listed.entries].reverse() } : listed;
      },
      listStaged: async (worktree, options) => {
        const listed = await real.listStaged(worktree, options);
        return turned ? { ...listed, entries: reversed(listed.entries) } : listed;
      },
      snapshot: async (worktree) => {
        const taken = await real.snapshot(worktree);
        return turned ? { ...taken, files: reversed(taken.files) } : taken;
      },
    }),
  });
  await made.stage({ 'src/c.js': BROKEN, 'src/b.js': BROKEN });
  const first = [await made.check(), await made.check({ mode: { staged: true } })];
  turned = true;
  assert.deepEqual([await made.check(), await made.check({ mode: { staged: true } })], first);
});

test('what is not read is named and never clean', async (t) => {
  const made = await confirmed(t, {}, { maxFiles: 2 });
  made.repo.write('src/b.js', PLAIN);
  made.repo.write('src/c.js', PLAIN);
  made.repo.write('src/d.js', BROKEN);
  const over = await made.check();
  assert.equal(over.compared.files, 3);
  assert.equal(over.not_read?.count, 1);
  assert.deepEqual(over.not_read?.files, [{ path: 'src/d.js', why: 'over_the_file_limit' }]);
  assert.ok(reasonsFor(over, 'atlas/experimental-api').includes('file_too_large'), JSON.stringify(over.unchecked));
  assert.match(contextOf(over), /1 file/);

  const large = await confirmed(t);
  large.repo.write('src/b.js', `${PLAIN}//${'x'.repeat(2 * 1024 * 1024)}\n`);
  for (const mode of [{ worktree: true } as const, { staged: true } as const]) {
    await large.repo.git(['add', '--', 'src/b.js']);
    const found = await large.check({ mode });
    assert.deepEqual(found.not_read?.files, [{ path: 'src/b.js', why: 'too_large' }], JSON.stringify(mode));
    assert.ok(reasonsFor(found, 'atlas/experimental-api').includes('file_too_large'));
    assert.equal(found.outcome, 'nothing_checked');
  }
});

const PROFILE = 'okf/atlas/environment-profile.md';

test('a check against a base judges under the profile of the base when the branch unconfirms or removes it', async (t) => {
  for (const change of ['edit', 'delete'] as const) {
    const made = await confirmed(t);
    const base = (await made.repo.git(['rev-parse', 'HEAD'])).trim();
    if (change === 'delete') made.repo.remove(PROFILE);
    else made.repo.write(PROFILE, fs.readFileSync(path.join(made.repo.dir, PROFILE), 'utf8').replace('node: 24.0.0', 'node: 99.0.0'));
    made.repo.write('src/a.js', BROKEN);
    await made.repo.commitAll(`${change} the profile and break a rule`);

    const found = await made.check({ mode: { base } });
    assert.equal(found.enforcing, true, change);
    assert.ok(breaksOf(found).some(([file, id]) => file === 'src/a.js' && id === 'atlas/experimental-api'), JSON.stringify(found.verdict));
    assert.equal(found.verdict.kind, 'redirect', change);

    // Only HEAD counts for a check of the working tree: what is committed there is what a person let stand.
    made.repo.write('src/b.js', alsoBroken('b'));
    assert.equal((await made.check()).enforcing, false, change);
  }
});

test('a tracked file under an excluded folder is judged in the working tree too', async (t) => {
  const made = await confirmed(t, { 'out/kept.js': PLAIN });
  assert.equal((await made.check()).compared.files, 0);
  made.repo.write('out/kept.js', BROKEN);
  assert.deepEqual(breaksOf(await made.check()), [['out/kept.js', 'atlas/experimental-api']]);
});

/** A repository with a linter rule and a hand-written one, and a change that breaks both. */
async function linted(t: TestContext, options: Options = {}, committed: Readonly<Record<string, string>> = {}): Promise<World> {
  const made = await world(t, { ...LINTED, 'okf/atlas/rules/logger.md': NO_LOGGER, 'src/run.js': PLAIN, ...committed }, options);
  made.repo.write('src/run.js', `${LOGS}${EVAL}`);
  return made;
}

const CHANGED_CONFIG = 'export default [{ rules: {} }]; // changed\n';

/** What the rules that need no linter say of a check. */
const others = ({ verdict, unchecked }: CheckResult) => ({
  advice: verdict.advice?.filter(({ rule: advised }) => advised.id !== 'repo/no-eval').map(({ path: file, rule: advised }) => [file, advised.id]),
  unchecked: unchecked.filter(({ rule_id }) => rule_id !== 'repo/no-eval'),
});

/** An `ask` after `change` starts no linter, names the reason and judges the other rules as before. */
async function refused(t: TestContext, name: string, change: (made: World) => Promise<void> | void): Promise<void> {
  const made = await linted(t);
  const before = others(await made.check({ askedThrough: 'ask' }));
  made.linter.reset();
  await change(made);
  const found = await made.check({ askedThrough: 'ask' });
  assert.equal(made.linter.starts.length, 0, name);
  assert.deepEqual(reasonsFor(found, 'repo/no-eval'), ['linter_config_not_committed'], name);
  assert.deepEqual(others(found), before, name);
}

test('an ask with the committed ESLint config runs the linter', async (t) => {
  const made = await linted(t);
  const found = await made.check({ askedThrough: 'ask' });
  assert.equal(made.linter.starts.length, 1);
  assert.deepEqual(reasonsFor(found, 'repo/no-eval'), []);
  assert.deepEqual(
    found.verdict.advice?.map(({ rule: advised }) => advised.id),
    ['repo/logger', 'repo/no-eval'],
  );
});

test('an ask with a changed ESLint config starts no process', async (t) => {
  await refused(t, 'changed on disk', (made) => made.repo.write('eslint.config.js', CHANGED_CONFIG));
  await refused(t, 'changed and staged', (made) => made.stage({ 'eslint.config.js': CHANGED_CONFIG }));
});

test('an ask with an added ESLint config starts no process', async (t) => {
  await refused(t, 'added and untracked', (made) => made.repo.write('src/eslint.config.js', CONFIG));
  await refused(t, 'added and ignored', async (made) => {
    fs.appendFileSync(path.join(made.repo.dir, '.git', 'info', 'exclude'), '/src/eslint.config.js\n');
    made.repo.write('src/eslint.config.js', CONFIG);
    assert.equal(await made.repo.git(['status', '--porcelain', '--', 'src/eslint.config.js']), '');
  });
  await refused(t, 'added and staged', (made) => made.stage({ 'src/eslint.config.js': CONFIG }));
});

test('an ask with a removed ESLint config starts no process', async (t) => {
  await refused(t, 'removed from disk', (made) => made.repo.remove('eslint.config.js'));
  await refused(t, 'removed and staged', async (made) => {
    await made.repo.git(['rm', '--quiet', '--', 'eslint.config.js']);
  });
});

test('the command runs the linter with a changed ESLint config', async (t) => {
  for (const mode of [{ staged: true } as const, { base: 'HEAD', worktree: true } as const, { worktree: true } as const]) {
    for (const [name, file] of [['changed', 'eslint.config.js'], ['added', 'src/eslint.config.js']] as const) {
      const made = await linted(t);
      await made.stage({ 'src/run.js': `${LOGS}${EVAL}`, [file]: CHANGED_CONFIG });
      const found = await made.check({ mode });
      assert.equal(made.linter.starts.length, 1, name);
      assert.deepEqual(reasonsFor(found, 'repo/no-eval'), [], name);
    }
  }
  // A removed config: the linter runs when another one is left above the file, and says it has none otherwise.
  const two = await linted(t, {}, { 'src/eslint.config.js': CONFIG });
  two.repo.remove('src/eslint.config.js');
  assert.deepEqual(reasonsFor(await two.check(), 'repo/no-eval'), []);
  assert.equal(two.linter.starts.length, 1);
  const one = await linted(t);
  one.repo.remove('eslint.config.js');
  assert.deepEqual(reasonsFor(await one.check(), 'repo/no-eval'), ['linter_config_error']);
});

test('without a linter to run or a rule that needs it nothing is compared', async (t) => {
  let listed = 0;
  const counting = (real: SourceTree): SourceTree => ({
    ...real,
    listStaged: (worktree, options) => {
      listed += 1;
      return real.listStaged(worktree, options);
    },
  });
  const off = await linted(t, { disabled: [LINTER_PROVIDER], tree: counting });
  off.repo.write('eslint.config.js', CHANGED_CONFIG);
  listed = 0;
  assert.deepEqual(reasonsFor(await off.check({ askedThrough: 'ask' }), 'repo/no-eval'), ['linter_disabled']);
  // One listing: the working tree's own.
  assert.equal(listed, 1);

  const unruled = await world(t, { 'src/run.js': PLAIN, 'okf/atlas/rules/logger.md': NO_LOGGER }, { tree: counting });
  unruled.repo.write('src/run.js', LOGS);
  listed = 0;
  await unruled.check({ askedThrough: 'ask' });
  assert.equal(listed, 1);
});

test('the config is compared after the wait for another run', async (t) => {
  let made: World | undefined;
  made = await linted(t, {
    runner: (real) => ({
      run: async (spec, context) => {
        // The config changes while the first run is under way, which the second check waits for.
        made?.repo.write('eslint.config.js', CHANGED_CONFIG);
        return real.run(spec, context);
      },
      stream: (spec, context) => real.stream(spec, context),
    }),
  });
  const both = await Promise.all([made.check({ askedThrough: 'ask' }), made.check({ askedThrough: 'ask' })]);
  assert.equal(made.linter.starts.length, 1);
  assert.deepEqual(both.map((found) => reasonsFor(found, 'repo/no-eval')).sort(), [[], ['linter_config_not_committed']].sort());
});

interface Served {
  readonly repo: TempGitRepo;
  readonly stateDir: string;
  send(kind: string, args?: object, origin?: HostOrigin): Promise<Envelope>;
  /** A `check` of the repository that answered. */
  checked(args?: object, origin?: HostOrigin): Promise<CheckResult>;
  /** Confirm the proposed profile as a person at the command line would, and commit it. */
  confirm(): Promise<void>;
}

/** A Host composed as the resident one is, with a runner of its own, over a new repository. */
async function served(t: TestContext, committed: Readonly<Record<string, string>>, options: Partial<HostOptions> = {}): Promise<Served> {
  const repo = await createTempGitRepo({ runner: setup, world: { committed } });
  const tmp = makeTempDir();
  const userDir = path.join(tmp.path, 'user');
  const stateDir = path.join(tmp.path, 'state');
  if (committed['eslint.config.js'] !== undefined) {
    repo.write('node_modules/eslint/package.json', '{ "name": "eslint", "version": "10.0.0", "main": "index.cjs" }\n');
    repo.write('node_modules/eslint/index.cjs', STAND_IN);
  }
  const host = createHost({
    roots: { repoRoot: repo.dir, userDir, builtinDir: BUILTIN, npmRoots: [] },
    engine,
    cwd: repo.dir,
    userDir,
    stateDir,
    cacheRoot: path.join(tmp.path, 'cache'),
    gitEnv: repo.envOverlay,
    ...options,
  });
  t.after(async () => {
    await host.close();
    tmp.cleanup();
    repo.cleanup();
  });
  const send: Served['send'] = (kind, args = {}, origin = 'cli') =>
    host.handle({ protocol: PROTOCOL_VERSION, kind, args: { repo: repo.dir, ...args } }, { origin, allowBuild: false });
  const answered = async (kind: string, args: object, origin: HostOrigin): Promise<unknown> => {
    const reply = await send(kind, args, origin);
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    return reply.data;
  };
  return {
    repo,
    stateDir,
    send,
    checked: async (args = {}, origin = 'cli') => (await answered('check', args, origin)) as CheckResult,
    async confirm() {
      const preview = (await answered('profile_preview', {}, 'cli')) as { readonly sha256: string };
      await answered('profile_confirm', { sha256: preview.sha256, human_id: 'reviewer' }, 'cli');
      await repo.commitAll('confirm the profile');
    },
  };
}

const codeOf = (reply: Envelope): string | undefined => (reply.ok ? undefined : reply.diagnostics[0]?.code);

/** Every file of the folder with its bytes, so that a change anywhere in it is seen. */
function contentsOf(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
    .map((file) => `${path.relative(dir, file)}:${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`);
}

test('an agent cannot name a rules folder', async (t) => {
  const made = await served(t, { 'src/a.js': PLAIN });
  made.repo.write('src/a.js', LOGS);
  const rules = folder(t, { 'logger.md': NO_LOGGER });
  const index = path.join(made.repo.dir, '.git', 'index');
  for (const origin of ['mcp', 'hook'] as const) {
    assert.equal(codeOf(await made.send('check', { rules_dir: rules }, origin)), 'not_permitted', origin);
    assert.equal(codeOf(await made.send('check', { staged: true, index_file: index }, origin)), 'not_permitted', origin);
    assert.equal((await made.send('check', {}, origin)).ok, true, origin);
  }
  const person = await made.checked({ rules_dir: rules });
  assert.deepEqual(
    person.verdict.advice?.map(({ rule: advised }) => advised.id),
    ['shared/logger'],
  );
  assert.equal((await made.checked({ staged: true, index_file: index })).compared.files, 0);
});

test('a check asked for wrongly is refused', async (t) => {
  const made = await served(t, { 'src/a.js': PLAIN });
  for (const args of [
    { staged: true, base: 'HEAD' },
    { staged: true, worktree: true },
    { index_file: 'index' },
    { base: 'no-such-commit' },
    { base: '--output=written' },
    { rules_dir: 'relative' },
    { anything: 1 },
  ]) {
    assert.equal(codeOf(await made.send('check', args)), 'invalid_args', JSON.stringify(args));
  }
  assert.equal(fs.existsSync(path.join(made.repo.dir, 'written')), false);
  assert.equal(codeOf(await made.send('check', { repo: path.join(made.repo.dir, 'no-such') })), 'not_a_repo');
});

test('the origin does not change the verdict', async (t) => {
  const made = await served(t, { ...LINTED, 'package.json': PACKAGE, 'okf/atlas/rules/logger.md': NO_LOGGER, 'src/run.js': PLAIN });
  await made.confirm();
  made.repo.write('src/run.js', `${LOGS}${EVAL}`);
  const person = await made.checked({}, 'cli');
  assert.deepEqual(breaksOf(person), [
    ['src/run.js', 'repo/logger'],
    ['src/run.js', 'repo/no-eval'],
  ]);
  assert.equal(person.enforcing, true);
  assert.ok(verdictSchema.safeParse(person.verdict).success);
  for (const origin of ['mcp', 'hook'] as const) assert.deepEqual(await made.checked({}, origin), person, origin);

  // Only the condition on the linter differs by the door: a person's command still runs it.
  made.repo.write('eslint.config.js', CHANGED_CONFIG);
  assert.deepEqual(reasonsFor(await made.checked({}, 'cli'), 'repo/no-eval'), []);
  assert.deepEqual(reasonsFor(await made.checked({}, 'mcp'), 'repo/no-eval'), ['linter_config_not_committed']);
});

test('facts that cannot be built leave the Node rules unchecked and are not asked for again', async (t) => {
  let requests = 0;
  const made = await served(t, { 'package.json': PACKAGE, 'src/a.js': PLAIN }, {
    fetch: () => {
      requests += 1;
      return Promise.reject(new TypeError('fetch failed'));
    },
  });
  await made.confirm();
  made.repo.write('src/a.js', BROKEN);
  const first = await made.checked();
  assert.equal(first.outcome, 'nothing_checked');
  assert.ok(reasonsFor(first, 'atlas/experimental-api').includes('sdk_facts_missing'), JSON.stringify(first.unchecked));
  assert.ok(first.failures.some(({ source }) => source.includes('nodejs.org')), JSON.stringify(first.failures));
  const asked = requests;
  assert.ok(asked > 0);
  assert.deepEqual(await made.checked(), first);
  assert.equal(requests, asked);
});

test('a judged edit under the committed profile starts no git while HEAD has not moved', async (t) => {
  const runner = createRecordingRunner({ delegate: createRealRunner() });
  const made = await served(t, { 'okf/atlas/rules/logger.md': NO_LOGGER, 'src/a.js': PLAIN }, { runner, fetch: () => Promise.reject(new TypeError('fetch failed')) });
  await made.confirm();
  made.repo.remove(PROFILE);
  const edit = async (id: string): Promise<string> => {
    const reply = await made.send(
      'tell',
      {
        id,
        kind: 'before_action',
        action: 'write',
        changes: [{ path: 'src/a.js', operation: 'write', content: LOGS }],
        session: { surface: 'claude-code', session_id: 'one', caller: 'agent', worktree: made.repo.dir },
      },
      'hook',
    );
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    return (reply.data as { readonly kind: string }).kind;
  };
  // What of a run of git reads HEAD or a commit, so that resolving the request's repository is not counted.
  const reads = () => runner.starts.filter(({ args }) => args.includes('cat-file') || args.includes('worktree') || args.includes('ls-tree'));
  runner.reset();
  assert.equal(await edit('edit-1'), 'redirect');
  assert.ok(reads().length > 0);
  runner.reset();
  assert.notEqual(await edit('edit-2'), 'proceed');
  assert.deepEqual(reads(), []);
});

test('a check counts no attempt and writes nothing into the repository', async (t) => {
  const made = await served(t, { 'okf/atlas/rules/logger.md': NO_LOGGER, 'package.json': PACKAGE, 'src/a.js': PLAIN });
  await made.confirm();
  made.repo.write('src/a.js', LOGS);
  const before = contentsOf(made.repo.dir);
  for (let time = 0; time < 3; time += 1) assert.equal((await made.checked({}, 'mcp')).verdict.kind, 'redirect');
  assert.deepEqual(contentsOf(made.repo.dir), before);
  // After three checks the same edit is still a first redirect.
  made.repo.write('src/a.js', PLAIN);
  const reply = await made.send(
    'tell',
    {
      id: 'edit-1',
      kind: 'before_action',
      action: 'write',
      changes: [{ path: 'src/a.js', operation: 'write', content: LOGS }],
      session: { surface: 'claude-code', session_id: 'one', caller: 'agent', worktree: made.repo.dir },
    },
    'hook',
  );
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.equal((reply.data as { readonly kind: string }).kind, 'redirect');
});

const APPROVAL_RULE = 'atlas/unreviewed-approval';
const LOGGER = 'okf/atlas/rules/logger.md';
const ALLOW_FILE = 'okf/atlas/exceptions/frobnicate.md';
const LOWER_FILE = 'okf/atlas/lowered/deprecated-api.md';
const STEPS_FILE = 'okf/atlas/checklists/release.md';
/** The same approval with a later one beside it, as approving a change adds it. */
const RENEWED = `${APPROVAL}  - { by: "human:second-id", at: "2026-02-01T00:00:00Z" }\n`;
const concept = (type: string, title: string, key: string, approval = APPROVAL): string =>
  `---\ntype: ${type}\ntitle: ${title}\n${key}${approval}---\nA person wrote why.\n`;
const allowFrobnicate = (approval?: string): string =>
  concept('Rule Exception', 'Allow it', 'x-atlas-exception: { rule: atlas/experimental-api, api: "node:widgets#frobnicate" }\n', approval);
const LOWERED = concept('Rule Lowering', 'Lower it', 'x-atlas-lowering: { rule: atlas/deprecated-api }\n');
const STEPS = concept('Checklist', 'Release steps', '');
/** The team's rule with another import banned, under the approval of the earlier text. */
const WEAKENED = rule('Use the team logger', '{ kind: banned_import, specifier: invented-other }');

const noted = ({ approvals }: CheckResult) => approvals.map(({ kind, path: file, by, state }) => [kind, file, by, state]);
const approvalBreaks = (found: CheckResult): (string | undefined)[] => breaksOf(found).filter(([, id]) => id === APPROVAL_RULE).map(([file]) => file);

/** Commit `change` on a new branch from main. */
async function branch(made: World, name: string, change: () => void): Promise<void> {
  await made.repo.git(['switch', '--quiet', '-c', name, 'main']);
  change();
  await made.repo.commitAll(name);
}

test('a rule changed without approval fails the check', async (t) => {
  const made = await confirmed(t, { [LOGGER]: NO_LOGGER });
  await branch(made, 'feature', () => {
    made.repo.write(LOGGER, WEAKENED);
    made.repo.write('src/b.js', LOGS);
  });
  const found = await made.check({ mode: { base: 'main' } });
  // The approval comes first, and the code is judged by the approved rule of the base.
  assert.deepEqual(breaksOf(found), [
    [LOGGER, APPROVAL_RULE],
    ['src/b.js', 'repo/logger'],
  ]);
  assert.equal(found.verdict.kind, 'redirect');
  assert.equal(found.outcome, 'checked');
  assert.deepEqual(noted(found), [['rule', LOGGER, null, 'outdated']]);

  // The same for what is staged, and a plain check of the working tree asks for no approval.
  await made.repo.git(['switch', '--quiet', 'main']);
  await made.stage({ [LOGGER]: WEAKENED, 'src/b.js': LOGS });
  for (const askedThrough of ['ask', 'command'] as const) {
    const staged = await made.check({ mode: { staged: true }, askedThrough });
    assert.deepEqual(approvalBreaks(staged), [LOGGER], askedThrough);
    assert.deepEqual(noted(staged), [['rule', LOGGER, null, 'outdated']], askedThrough);
  }
  const plain = await made.check();
  assert.deepEqual(plain.approvals, []);
  assert.deepEqual(approvalBreaks(plain), []);
  // Named files limit the breaks that are reported and never the list of approvals.
  const named = await made.check({ mode: { staged: true }, paths: ['src/b.js'] });
  assert.deepEqual(approvalBreaks(named), []);
  assert.equal(named.approvals.length, 1);

  // With the approval renewed the change passes and is still listed, with the id that was typed.
  await made.stage({ [LOGGER]: rule('Use the team logger', '{ kind: banned_import, specifier: invented-other }', RENEWED), 'src/b.js': PLAIN });
  const renewed = await made.check({ mode: { staged: true } });
  assert.equal(renewed.verdict.kind, 'proceed', JSON.stringify(renewed.verdict));
  assert.deepEqual(noted(renewed), [['rule', LOGGER, 'human:second-id', 'renewed']]);
});

test('a new exception is listed with who allowed it', async (t) => {
  const made = await confirmed(t);
  await branch(made, 'allowed', () => {
    made.repo.write(ALLOW_FILE, allowFrobnicate());
    made.repo.write('src/b.js', BROKEN);
  });
  const allowed = await made.check({ mode: { base: 'main' } });
  assert.equal(allowed.verdict.kind, 'proceed', JSON.stringify(allowed.verdict));
  assert.equal(allowed.outcome, 'checked');
  assert.deepEqual(noted(allowed), [['exception', ALLOW_FILE, 'human:owner-id', 'new']]);

  await branch(made, 'unapproved', () => {
    made.repo.write(ALLOW_FILE, allowFrobnicate(''));
    made.repo.write('src/b.js', BROKEN);
  });
  const unapproved = await made.check({ mode: { base: 'main' } });
  assert.deepEqual(breaksOf(unapproved), [
    [ALLOW_FILE, APPROVAL_RULE],
    ['src/b.js', 'atlas/experimental-api'],
  ]);
  assert.deepEqual(noted(unapproved), [['exception', ALLOW_FILE, null, 'missing']]);
});

test('every change of a protected file that was committed is found against the base', async (t) => {
  const made = await confirmed(t, {
    [LOGGER]: NO_LOGGER,
    [ALLOW_FILE]: allowFrobnicate(),
    [LOWER_FILE]: LOWERED,
    [STEPS_FILE]: STEPS,
  });
  const profile = fs.readFileSync(path.join(made.repo.dir, PROFILE), 'utf8');
  const { repo } = made;
  const moveLogger = (to: string): void => {
    repo.write(to, NO_LOGGER);
    repo.remove(LOGGER);
  };
  /** The change, the file that breaks, and what is listed. A change without a break makes the repository stricter. */
  const cases: readonly (readonly [string, () => void, string | null, readonly string[]])[] = [
    ['rule-edit', () => repo.write(LOGGER, WEAKENED), LOGGER, ['rule', LOGGER, 'outdated']],
    ['exception-edit', () => repo.write(ALLOW_FILE, allowFrobnicate().replace('A person', 'Somebody')), ALLOW_FILE, ['exception', ALLOW_FILE, 'outdated']],
    ['lowering-edit', () => repo.write(LOWER_FILE, LOWERED.replace('A person', 'Somebody')), LOWER_FILE, ['lowering', LOWER_FILE, 'outdated']],
    ['checklist-edit', () => repo.write(STEPS_FILE, STEPS.replace('A person', 'Somebody')), STEPS_FILE, ['checklist', STEPS_FILE, 'outdated']],
    ['profile-edit', () => repo.write(PROFILE, profile.replace('node: 24.0.0', 'node: 99.0.0')), PROFILE, ['profile', PROFILE, 'outdated']],
    ['rule-delete', () => repo.remove(LOGGER), LOGGER, ['rule', LOGGER, 'removed']],
    ['checklist-delete', () => repo.remove(STEPS_FILE), STEPS_FILE, ['checklist', STEPS_FILE, 'removed']],
    ['profile-delete', () => repo.remove(PROFILE), PROFILE, ['profile', PROFILE, 'removed']],
    ['exception-delete', () => repo.remove(ALLOW_FILE), null, ['exception', ALLOW_FILE, 'removed']],
    ['lowering-delete', () => repo.remove(LOWER_FILE), null, ['lowering', LOWER_FILE, 'removed']],
    ['retyped', () => repo.write(LOGGER, NO_LOGGER.replace('type: Governed Rule', 'type: Note')), LOGGER, ['rule', LOGGER, 'removed']],
    ['to-drafts', () => moveLogger('okf/atlas/drafts/rules/logger.md'), LOGGER, ['rule', LOGGER, 'removed']],
    ['out-of-the-bundle', () => moveLogger('docs/logger.md'), LOGGER, ['rule', LOGGER, 'removed']],
    [
      'linked',
      () => {
        moveLogger('docs/logger.md');
        fs.symlinkSync('../../../docs/logger.md', path.join(repo.dir, LOGGER));
      },
      LOGGER,
      ['rule', LOGGER, 'removed'],
    ],
  ];
  for (const [name, change, file, listed] of cases) {
    await branch(made, name, change);
    for (const mode of [{ base: 'main' } as const, { base: 'main', worktree: true } as const]) {
      const found = await made.check({ mode });
      assert.equal(found.enforcing, true, name);
      assert.deepEqual(approvalBreaks(found), file === null ? [] : [file], name);
      assert.deepEqual(
        found.approvals.map(({ kind, path: at, state }) => [kind, at, state]),
        [listed],
        name,
      );
      assert.equal(found.outcome, 'checked', name);
    }
  }
});

test('a rule file that cannot be read is named and fails the check', async (t) => {
  const made = await confirmed(t, { [LOGGER]: NO_LOGGER });
  made.repo.write(LOGGER, `${NO_LOGGER}${'x'.repeat(2 * 1024 * 1024)}\n`);
  await made.repo.git(['add', '--', LOGGER]);
  const large = await made.check({ mode: { staged: true } });
  assert.deepEqual(large.not_read?.files, [{ path: LOGGER, why: 'too_large' }]);
  assert.deepEqual(approvalBreaks(large), [LOGGER]);
  assert.deepEqual(large.approvals, []);

  await made.repo.git(['reset', '--quiet', '--hard']);
  await made.repo.git(['switch', '--quiet', '-c', 'other']);
  made.repo.write(LOGGER, rule('Theirs', '{ kind: banned_import, specifier: invented-logger }'));
  await made.repo.commitAll('theirs');
  await made.repo.git(['switch', '--quiet', 'main']);
  made.repo.write(LOGGER, rule('Ours', '{ kind: banned_import, specifier: invented-logger }'));
  await made.repo.commitAll('ours');
  await assert.rejects(made.repo.git(['merge', 'other']));
  const conflicted = await made.check({ mode: { staged: true } });
  assert.deepEqual(conflicted.not_read?.files, [{ path: LOGGER, why: 'merge_conflict' }]);
  assert.deepEqual(approvalBreaks(conflicted), [LOGGER]);
});

test('a change without rule files does not count as checked', async (t) => {
  const made = await world(t, { 'package.json': PACKAGE, 'src/a.js': PLAIN, [LOGGER]: NO_CLOCK });
  await made.confirm();
  // No facts were built, so no rule about Node can judge this code, and the approval rule has nothing to look at.
  await branch(made, 'code', () => made.repo.write('okf/atlas/drafts/rules/logger.md', 'a draft being written\n'));
  const draft = await made.check({ mode: { base: 'main' } });
  assert.equal(draft.checked, 0);
  assert.deepEqual(draft.approvals, []);
  assert.equal(draft.outcome, 'no_rule_applies');

  const bare = await world(t, { 'package.json': PACKAGE, 'src/a.js': PLAIN });
  await bare.confirm();
  await branch(bare, 'code', () => bare.repo.write('src/a.js', BROKEN));
  const code = await bare.check({ mode: { base: 'main' } });
  assert.equal(code.checked, 0);
  assert.deepEqual(code.approvals, []);
  assert.equal(code.outcome, 'nothing_checked');

  // A rule file alone is one rule checked.
  await branch(bare, 'rules', () => bare.repo.write(LOGGER, NO_LOGGER));
  const rules = await bare.check({ mode: { base: 'main' } });
  assert.equal(rules.checked, 1, JSON.stringify(rules.unchecked));
  assert.equal(rules.outcome, 'checked');
  assert.equal(rules.verdict.kind, 'proceed');
  assert.deepEqual(noted(rules), [['rule', LOGGER, 'human:owner-id', 'new']]);
});

test('a decision record alone has no rule that applies', async (t) => {
  const record = 'okf/decisions/1.md';
  const made = await confirmed(t, { [record]: '---\ntype: Decision\ntitle: A choice\n---\nWhy.\n', 'okf/notes.md': '# Notes\n' });
  await made.stage({ [record]: '---\ntype: Decision\ntitle: A choice\n---\nWhy, again.\n', 'okf/notes.md': '# Notes, changed\n' });
  for (const mode of [{ staged: true } as const, { base: 'HEAD', worktree: true } as const]) {
    const found = await made.check({ mode });
    assert.equal(found.outcome, 'no_rule_applies', JSON.stringify(mode));
    assert.equal(found.checked, 0);
    assert.deepEqual(found.approvals, []);
    assert.equal(found.compared.files, 2);
  }
});

test('with an unconfirmed profile the approval findings are advice and the notes are listed', async (t) => {
  const made = await world(t, { [LOGGER]: NO_LOGGER, 'src/a.js': PLAIN });
  await made.stage({ [LOGGER]: WEAKENED, [STEPS_FILE]: STEPS, [ALLOW_FILE]: allowFrobnicate('') });
  const found = await made.check({ mode: { staged: true } });
  assert.equal(found.enforcing, false);
  assert.equal(found.verdict.kind, 'proceed');
  assert.equal(found.outcome, 'checked');
  assert.deepEqual(
    found.verdict.advice?.map(({ path: file, rule: advised }) => [file, advised.id]),
    [
      [ALLOW_FILE, APPROVAL_RULE],
      [LOGGER, APPROVAL_RULE],
    ],
  );
  assert.match(contextOf(found), /atlas\/unreviewed-approval/);
  // Sorted by path, whatever order git or the loader gives them in.
  assert.deepEqual(noted(found), [
    ['checklist', STEPS_FILE, 'human:owner-id', 'new'],
    ['exception', ALLOW_FILE, null, 'missing'],
    ['rule', LOGGER, null, 'outdated'],
  ]);
});

test('every door lists the same approvals', async (t) => {
  const made = await served(t, { [LOGGER]: NO_LOGGER, 'src/a.js': PLAIN });
  await made.confirm();
  made.repo.write(LOGGER, WEAKENED);
  await made.repo.git(['add', '--', LOGGER]);
  for (const origin of ['cli', 'mcp', 'hook'] as const) {
    const found = await made.checked({ staged: true }, origin);
    assert.deepEqual(noted(found), [['rule', LOGGER, null, 'outdated']], origin);
    assert.deepEqual(approvalBreaks(found), [LOGGER], origin);
    assert.ok(verdictSchema.safeParse(found.verdict).success, origin);
  }
});
