/**
 * The rule set of a repository (RULE-02, RULE-04, RULE-16; D-24, D-35): its own rules in the version in force, the shared
 * folder the person named, what could not be read, and the copy the catalog gets. Every rule, module and text is invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { allowAll, createRealRunner, createRecordingRunner } from '../command-runner/index.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import type { Catalog, RuleRow, RuleScope } from '../fact-store/index.ts';
import { openLedger } from '../guide/index.ts';
import type { Ledger } from '../guide/index.ts';
import { BUILTIN_FAMILIES, createFolderReader } from '../rulebook/index.ts';
import { parseNodeApi } from '../sdk/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { resolveRepository } from './route.ts';
import type { Resolved } from './route.ts';
import { createRuleSets, rulesRequest } from './rules.ts';
import type { ReviewStore, RulesRequestDeps, RuleSets, RuleSetsOptions } from './rules.ts';
import type { HostOrigin } from './types.ts';

const AT = '2026-01-01T00:00:00Z';
const TODAY = Date.parse('2026-06-15T12:00:00Z');

/** An approval written by hand (D-25). */
const APPROVED = `generated: { by: "human:owner-id", at: "${AT}" }\nverified:\n  - { by: "human:owner-id", at: "${AT}" }\n`;

const concept = (keys: string, body = '', approval = APPROVED): string => `---\n${keys}${approval}---\n${body}`;

const rule = (title: string, specifier: string, approval = APPROVED): string =>
  concept(
    `type: Governed Rule\ntitle: ${title}\nx-atlas-check: { kind: banned_import, specifier: ${specifier} }\nx-atlas-approved-way: { text: Use the team module. }\n`,
    '',
    approval,
  );

const exception = (of: string, extra = ''): string =>
  concept(`type: Rule Exception\nx-atlas-exception: { rule: ${of}, api: invented-logger${extra} }\n`, 'A reason.\n');

const RULE_FILE = 'okf/atlas/rules/logger.md';
const LOGGER = rule('Use the team logger', 'invented-logger');

interface Made {
  readonly repo: Awaited<ReturnType<typeof createTempGitRepo>>;
  readonly resolved: Resolved;
  /** The git runs of the source tree, so that a test can see that none was started. */
  readonly starts: () => number;
}

async function repository(t: TestContext, committed: Readonly<Record<string, string>>): Promise<Made> {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: { 'README.md': '# demo\n', ...committed } } });
  t.after(() => repo.cleanup());
  const runner = createRecordingRunner({ delegate: createRealRunner() });
  const resolved = await resolveRepository({ repo: repo.dir }, repo.dir, (repoDir) => createSourceTree({ runner, repoDir, envOverlay: repo.envOverlay }));
  assert.ok(resolved !== null);
  runner.reset();
  return { repo, resolved, starts: () => runner.starts.length };
}

/** A folder outside every repository, with the given files. */
function folder(t: TestContext, files: Readonly<Record<string, string>> = {}): string {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const dir = path.join(tmp.path, 'team-rules');
  fill(dir, files);
  return dir;
}

function fill(dir: string, files: Readonly<Record<string, string>>): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}

interface Sets {
  readonly sets: RuleSets;
  /** The files the folder readers were asked for. */
  readonly reads: string[];
  /** Every write to the catalog, as `<scope> <what>`. */
  readonly writes: string[];
  readonly file: string;
  rows(scope: RuleScope): Promise<readonly RuleRow[]>;
}

function ruleSets(t: TestContext, options: Partial<Omit<RuleSetsOptions, 'catalog'>> & { file?: string } = {}): Sets {
  const cache = makeTempDir();
  t.after(() => cache.cleanup());
  const file = options.file ?? catalogFile(cache.path);
  const reads: string[] = [];
  const writes: string[] = [];
  const counted = async (input: { readonly file: string }): Promise<Catalog> => {
    const catalog = await openCatalog(input);
    return {
      ...catalog,
      replaceRules(scope, rows) {
        writes.push(`${scope} replace`);
        catalog.replaceRules(scope, rows);
      },
      markStale(scope, stale) {
        writes.push(`${scope} stale`);
        catalog.markStale(scope, stale);
      },
    };
  };
  const sets = createRuleSets({
    configIgnored: false,
    clock: { now: () => TODAY },
    readerFor: (dir) => {
      const reader = createFolderReader(dir);
      return {
        list: () => reader.list(),
        readText: (name) => {
          reads.push(name);
          return reader.readText(name);
        },
      };
    },
    ...options,
    catalog: { file, open: counted },
  });
  t.after(() => sets.close());
  return {
    sets,
    reads,
    writes,
    file,
    async rows(scope) {
      const catalog = await openCatalog({ file });
      try {
        return catalog.rules([scope]);
      } finally {
        catalog.close();
      }
    },
  };
}

const titles = (set: { readonly rules: ReadonlyArray<{ readonly id: string; readonly scope: string; readonly enforced: boolean; readonly concept: { readonly title: string } }> }) =>
  set.rules.map(({ scope, id, enforced, concept: { title } }) => `${scope}/${id}: ${title}${enforced ? '' : ' (advises)'}`);

describe('the rule set of a repository', () => {
  it('holds its rules, its exception and each file that could not be read, by name', async (t) => {
    const made = await repository(t, {
      [RULE_FILE]: LOGGER,
      'okf/atlas/rules/broken.md': '---\ntype: Governed Rule\n---\n',
      'okf/atlas/exceptions/old-worker.md': exception('repo/logger', ', until: "2026-06-14"'),
      'okf/atlas/drafts/rules/next.md': rule('A proposal', 'invented-next'),
    });
    const { sets } = ruleSets(t);
    const found = await sets.forRepository(made.resolved);

    assert.deepEqual(titles(found.set), ['repository/logger: Use the team logger']);
    assert.equal(found.set.rules[0]?.concept.path, RULE_FILE);
    assert.deepEqual(found.set.exceptions.map(({ id }) => id), ['old-worker']);
    assert.equal(found.set.unreadable, 1);
    assert.equal(found.set.shared, 'none');
    assert.deepEqual(found.bundle, {
      repository: {
        rules: 1,
        exceptions: 1,
        lowerings: 0,
        drafts: ['okf/atlas/drafts/rules/next.md'],
        unreadable: [{ path: 'okf/atlas/rules/broken.md', problem: 'missing_field' }],
        ended: ['repo/old-worker'],
        review: [],
        pending: [],
      },
      shared: null,
    });
    // No shared folder in the settings is no failure.
    assert.deepEqual(found.failures, []);
  });

  it('reads no file again until one changes, and starts no process until HEAD moves', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    const { sets, reads } = ruleSets(t);
    await sets.forRepository(made.resolved);
    assert.ok(reads.length > 0 && made.starts() > 0, 'the first call reads and asks git');

    const quiet = async (): Promise<void> => {
      const before = [reads.length, made.starts()];
      await sets.forRepository(made.resolved);
      assert.deepEqual([reads.length, made.starts()], before);
    };
    const seen = async (expected: readonly string[]): Promise<void> => {
      const [read, started] = [reads.length, made.starts()];
      assert.deepEqual(titles((await sets.forRepository(made.resolved)).set), expected);
      assert.ok(reads.length > read, 'the changed folder was read');
      assert.equal(made.starts(), started, 'the commit is the same');
      await quiet();
    };
    await quiet();
    made.repo.write('okf/atlas/rules/clock.md', rule('Use the team clock', 'invented-clock'));
    await seen(['repository/clock: Use the team clock', 'repository/logger: Use the team logger']);
    made.repo.write('okf/atlas/rules/clock.md', rule('Use the team clock, always', 'invented-clock'));
    await seen(['repository/clock: Use the team clock, always', 'repository/logger: Use the team logger']);
    made.repo.remove('okf/atlas/rules/clock.md');
    await seen(['repository/logger: Use the team logger']);

    // A new commit reloads the committed side: the deletion is now what was approved.
    made.repo.remove(RULE_FILE);
    assert.deepEqual(titles((await sets.forRepository(made.resolved)).set), ['repository/logger: Use the team logger']);
    await made.repo.commitAll('retire the rule');
    assert.deepEqual(titles((await sets.forRepository(made.resolved)).set), []);
  });

  it('keeps the approved committed rule while the working copy holds an unapproved change', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    const { sets } = ruleSets(t);
    made.repo.write(RULE_FILE, rule('Use any logger', 'invented-other'));
    const found = await sets.forRepository(made.resolved);
    assert.deepEqual(titles(found.set), ['repository/logger: Use the team logger']);
    assert.deepEqual(found.bundle.repository.pending, [RULE_FILE]);

    // Line endings alone are no change that waits for anybody.
    made.repo.write(RULE_FILE, LOGGER.replaceAll('\n', '\r\n'));
    const same = await sets.forRepository(made.resolved);
    assert.deepEqual(titles(same.set), ['repository/logger: Use the team logger']);
    assert.deepEqual(same.bundle.repository.pending, []);

    // A rule nobody approved is advice.
    made.repo.write('okf/atlas/rules/clock.md', rule('Use the team clock', 'invented-clock', ''));
    assert.deepEqual(titles((await sets.forRepository(made.resolved)).set), [
      'repository/clock: Use the team clock (advises)',
      'repository/logger: Use the team logger',
    ]);
  });

  it('applies the approved working copy in a folder without git, and only advises what nobody approved', async (t) => {
    const made = await repository(t, {});
    const dir = folder(t, { [RULE_FILE]: LOGGER, 'okf/atlas/rules/clock.md': rule('Use the team clock', 'invented-clock', '') });
    const plain: Resolved = { ...made.resolved, identity: { ...made.resolved.identity, storeId: 'plain', commonDir: dir }, repoDir: dir, worktree: dir };
    const { sets } = ruleSets(t);
    const found = await sets.forRepository(plain);
    assert.deepEqual(titles(found.set), ['repository/clock: Use the team clock (advises)', 'repository/logger: Use the team logger']);
    assert.deepEqual([found.failures, made.starts()], [[], 0]);
  });

  it('applies the shared folder as it stands: it has no committed version', async (t) => {
    const made = await repository(t, {});
    const sharedDir = folder(t, { 'clock.md': rule('Use the team clock', 'invented-clock'), 'draft.md': rule('Not yet', 'invented-next', '') });
    const { sets } = ruleSets(t, { sharedDir });
    const found = await sets.forRepository(made.resolved);
    assert.deepEqual(titles(found.set), ['shared/clock: Use the team clock', 'shared/draft: Not yet (advises)']);
    assert.equal(found.set.rules[0]?.bundle, 'team-rules');
    assert.equal(found.set.shared, 'ready');
    assert.equal(found.bundle.shared?.rules, 2);
    assert.deepEqual(found.failures, []);
  });

  it('a vanished folder leaves its rules marked stale', async (t) => {
    const made = await repository(t, {});
    const files = { 'clock.md': rule('Use the team clock', 'invented-clock') };
    const sharedDir = folder(t, files);
    const { sets, rows, writes } = ruleSets(t, { sharedDir });
    await sets.forRepository(made.resolved);
    assert.deepEqual((await rows('shared')).map(({ id, stale }) => [id, stale]), [['clock', false]]);

    fs.rmSync(sharedDir, { recursive: true });
    const gone = await sets.forRepository(made.resolved);
    assert.equal(gone.set.shared, 'unreadable');
    assert.deepEqual(gone.failures, [{ source: 'shared', reason: 'folder_missing' }]);
    assert.deepEqual((await rows('shared')).map(({ id, stale }) => [id, stale]), [['clock', true]]);
    // Syncing again without a change writes nothing, and a host started afterwards keeps the rows too.
    const before = writes.length;
    await sets.forRepository(made.resolved);
    assert.equal(writes.length, before);

    fill(sharedDir, files);
    const back = await sets.forRepository(made.resolved);
    assert.deepEqual(titles(back.set), ['shared/clock: Use the team clock']);
    assert.deepEqual([back.set.shared, back.failures], ['ready', []]);
    assert.deepEqual((await rows('shared')).map(({ id, stale }) => [id, stale]), [['clock', false]]);
  });

  it('keeps the row of a shared rule whose file can no longer be read', async (t) => {
    const made = await repository(t, {});
    const sharedDir = folder(t, { 'clock.md': rule('Use the team clock', 'invented-clock'), 'logger.md': LOGGER });
    const { sets, rows } = ruleSets(t, { sharedDir });
    await sets.forRepository(made.resolved);
    fill(sharedDir, { 'clock.md': '---\ntype: Governed Rule\n---\n' });
    const found = await sets.forRepository(made.resolved);
    assert.equal(found.set.shared, 'unreadable');
    assert.equal(found.set.unreadable, 0, 'only repository files are counted');
    assert.deepEqual(found.failures, [{ source: 'shared', reason: 'rule_unreadable' }]);
    assert.deepEqual(found.bundle.shared?.unreadable, [{ path: 'clock.md', problem: 'missing_field' }]);
    assert.deepEqual((await rows('shared')).map(({ id, stale }) => [id, stale]), [['clock', true], ['logger', false]]);
  });

  it('each failed source is its own entry', async (t) => {
    const made = await repository(t, {});
    const elsewhere = folder(t, { 'atlas/rules/logger.md': LOGGER });
    try {
      fs.symlinkSync(elsewhere, path.join(made.repo.dir, 'okf'), 'dir');
    } catch {
      t.skip('this system needs privileges to create a link');
      return;
    }
    const { sets } = ruleSets(t, { sharedDir: path.join(elsewhere, 'absent') });
    const found = await sets.forRepository(made.resolved);
    assert.deepEqual(found.failures, [
      { source: 'repo', reason: 'refused' },
      { source: 'shared', reason: 'folder_missing' },
    ]);
    assert.deepEqual(await sets.failures(made.resolved), found.failures);
    // A link out of the worktree is not followed.
    assert.deepEqual(found.set.rules, []);
    assert.equal(found.set.unreadable, 1);
  });

  it('a repository file cannot register a fact source', async (t) => {
    const made = await repository(t, {
      'okf/sources/invented.md': concept('type: SDK Source\ntitle: Invented facts\nresource: https://docs.example.invalid/api.json\n'),
    });
    const { sets } = ruleSets(t);
    const found = await sets.forRepository(made.resolved);
    assert.deepEqual(found.bundle.repository.unreadable, [{ path: 'okf/sources/invented.md', problem: 'source_not_allowed' }]);
    assert.deepEqual(found.set.rules, []);
    // It is no rule file, so no rule is left unchecked by it.
    assert.equal(found.set.unreadable, 0);
  });

  it('leaves the shared rules unchecked, not absent, when the settings file was ignored', async (t) => {
    const made = await repository(t, {});
    const { sets } = ruleSets(t, { configIgnored: true });
    const found = await sets.forRepository(made.resolved);
    assert.equal(found.set.shared, 'unreadable');
    assert.equal(found.set.configIgnored, true);
    assert.deepEqual(found.failures, [{ source: 'shared', reason: 'user_config_ignored' }]);
  });

  it('copies the rules of each scope to the catalog, and writes only what changed', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    const sharedDir = folder(t, { 'clock.md': rule('Use the team clock', 'invented-clock') });
    const { sets, rows, writes, file } = ruleSets(t, { sharedDir });
    const found = await sets.forRepository(made.resolved);
    const scope: RuleScope = `repo:${made.resolved.identity.storeId}`;

    const [logger] = await rows(scope);
    assert.equal(logger?.id, 'logger');
    assert.deepEqual(logger?.check, found.set.rules[0]?.concept.check);
    assert.deepEqual(logger?.approvedWay, { text: 'Use the team module.' });
    assert.deepEqual([logger?.class, logger?.source, logger?.verifiedBy, logger?.verifiedAt, logger?.stale], ['authored', RULE_FILE, 'human:owner-id', AT, false]);
    assert.deepEqual((await rows('shared')).map(({ id, source }) => [id, source]), [['clock', 'clock.md']]);
    assert.deepEqual(
      (await rows('builtin')).map(({ id }) => id),
      BUILTIN_FAMILIES.map(({ id }) => id).sort(),
    );
    assert.deepEqual([...writes].sort(), ['builtin replace', `${scope} replace`, 'shared replace'].sort());

    await sets.forRepository(made.resolved);
    assert.equal(writes.length, 3);
    // A host that starts over the same catalog finds the rows as they are.
    const again = ruleSets(t, { sharedDir, file });
    await again.sets.forRepository(made.resolved);
    assert.deepEqual(again.writes, []);
  });

  it('two repositories at once each keep their own scope, and the shared one is written once', async (t) => {
    const first = await repository(t, { [RULE_FILE]: LOGGER });
    const second = await repository(t, { 'okf/atlas/rules/clock.md': rule('Use the team clock', 'invented-clock'), 'second.txt': 'another history\n' });
    const sharedDir = folder(t, { 'zone.md': rule('Use the team zone', 'invented-zone') });
    const { sets, rows, writes } = ruleSets(t, { sharedDir });
    await Promise.all([sets.forRepository(first.resolved), sets.forRepository(second.resolved), sets.forRepository(first.resolved)]);
    assert.deepEqual((await rows(`repo:${first.resolved.identity.storeId}`)).map(({ id }) => id), ['logger']);
    assert.deepEqual((await rows(`repo:${second.resolved.identity.storeId}`)).map(({ id }) => id), ['clock']);
    assert.equal(writes.filter((write) => write.startsWith('shared ')).length, 1);
  });

  it('a view with another folder reads that folder and writes nothing to the catalog', async (t) => {
    const made = await repository(t, {});
    const sharedDir = folder(t, { 'clock.md': rule('Use the team clock', 'invented-clock') });
    const other = folder(t, { 'zone.md': rule('Use the team zone', 'invented-zone') });
    const { sets, rows, writes } = ruleSets(t, { sharedDir, configIgnored: true });
    const view = sets.withShared(other);
    const found = await view.forRepository(made.resolved);
    // The folder was named for this check, so an ignored settings file says nothing about it.
    assert.deepEqual([titles(found.set), found.set.shared, found.failures], [['shared/zone: Use the team zone'], 'ready', []]);
    assert.deepEqual(writes, []);
    assert.deepEqual(await rows('shared'), []);
  });

  it('serves the rules when the catalog can not be written, and says so', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    const broken = folder(t, { 'catalog.db': 'this is not a database\n'.repeat(200) });
    const { sets } = ruleSets(t, { file: path.join(broken, 'catalog.db') });
    const found = await sets.forRepository(made.resolved);
    assert.deepEqual(titles(found.set), ['repository/logger: Use the team logger']);
    assert.deepEqual(found.failures, [{ source: 'catalog', reason: 'catalog_unavailable' }]);
  });
});

describe('the committed side and what is kept of a judgement', () => {
  it('follows HEAD of a linked worktree', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const linked = path.join(tmp.path, 'linked');
    await made.repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
    const runner = createRealRunner();
    const side = await resolveRepository({ repo: linked }, linked, (repoDir) => createSourceTree({ runner, repoDir, envOverlay: made.repo.envOverlay }));
    assert.ok(side !== null);
    const { sets } = ruleSets(t);
    fs.rmSync(path.join(side.worktree, 'okf'), { recursive: true });
    assert.deepEqual(titles((await sets.forRepository(side)).set), ['repository/logger: Use the team logger']);
    await made.repo.git(['-C', side.worktree, 'commit', '--quiet', '-a', '-m', 'retire the rule']);
    assert.deepEqual(titles((await sets.forRepository(side)).set), []);
    assert.deepEqual(titles((await sets.forRepository(made.resolved)).set), ['repository/logger: Use the team logger']);
  });

  it('says that the committed rules could not be read, and asks git again', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER });
    let broken = true;
    const tree = { ...made.resolved.tree, worktrees: () => (broken ? Promise.reject(new Error('git failed')) : made.resolved.tree.worktrees()) };
    const { sets } = ruleSets(t);
    const failed = await sets.forRepository({ ...made.resolved, tree });
    assert.deepEqual(failed.failures, [{ source: 'repo', reason: 'commit_unreadable' }]);
    assert.equal(failed.set.unreadable, 1);
    broken = false;
    const found = await sets.forRepository({ ...made.resolved, tree });
    assert.deepEqual([found.failures, found.set.unreadable], [[], 0]);
  });

  it('keeps what a judgement asked a person to look at until the rules change', async (t) => {
    const made = await repository(t, { [RULE_FILE]: LOGGER, 'okf/atlas/exceptions/old.md': exception('repo/logger') });
    const { sets } = ruleSets(t);
    await sets.forRepository(made.resolved);
    sets.reviewed(made.resolved, ['repo/old']);
    assert.deepEqual((await sets.read(made.resolved)).bundle.repository.review, ['repo/old']);
    made.repo.write('okf/atlas/exceptions/old.md', exception('repo/logger', ', until: "2027-01-01"'));
    assert.deepEqual((await sets.read(made.resolved)).bundle.repository.review, []);
  });
});

/** A session ledger of its own, and rule sets that keep their reviews in it, as the sets of one host after another do. */
function keptReviews(t: TestContext) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const file = path.join(tmp.path, 'guide', 'ledger.db');
  const open = async (): Promise<Ledger> => tmp.adopt(await openLedger({ file, clock: new FakeClock() }));
  /** Every worktree and hash of rules that a list was written under. */
  const written = new Map<string, readonly [string, string, string]>();
  return {
    async host() {
      const ledger = await open();
      const reviews: ReviewStore = {
        exceptionReviews: ledger.exceptionReviews,
        setExceptionReviews(repository, worktree, seen, ids) {
          written.set(`${repository}\n${worktree}\n${seen}`, [repository, worktree, seen]);
          ledger.setExceptionReviews(repository, worktree, seen, ids);
        },
      };
      const { sets } = ruleSets(t, { reviews: () => Promise.resolve(reviews) });
      return {
        sets,
        async stop(): Promise<void> {
          await sets.close();
          ledger.close();
        },
      };
    },
    /** The ids in the file, whatever rules they were found under. */
    async stored(): Promise<readonly string[]> {
      const ledger = await open();
      try {
        return [...new Set([...written.values()].flatMap((under) => ledger.exceptionReviews(...under)))].sort();
      } finally {
        ledger.close();
      }
    },
  };
}

const review = async (sets: RuleSets, repo: Resolved): Promise<readonly string[]> => (await sets.read(repo)).bundle.repository.review;

describe('the exceptions to review and a restart', () => {
  const OLD = 'okf/atlas/exceptions/old.md';
  const committed = { [RULE_FILE]: LOGGER, [OLD]: exception('repo/logger') };
  const narrowed = exception('repo/logger', ', until: "2027-01-01"');

  it('exceptions to review survive a restart', async (t) => {
    const made = await repository(t, committed);
    const kept = keptReviews(t);
    const first = await kept.host();
    await first.sets.forRepository(made.resolved);
    first.sets.reviewed(made.resolved, ['repo/old']);
    await first.stop();

    const second = await kept.host();
    assert.deepEqual(await review(second.sets, made.resolved), ['repo/old']);
    assert.deepEqual((await second.sets.forRepository(made.resolved)).bundle.repository.review, ['repo/old']);
  });

  it('a change of the rules empties the list, in memory and in the file, also one made while no host ran', async (t) => {
    const made = await repository(t, committed);
    const kept = keptReviews(t);
    const first = await kept.host();
    await first.sets.forRepository(made.resolved);
    first.sets.reviewed(made.resolved, ['repo/old']);
    made.repo.write(OLD, narrowed);
    assert.deepEqual(await review(first.sets, made.resolved), []);
    assert.deepEqual(await kept.stored(), []);

    await first.sets.forRepository(made.resolved);
    first.sets.reviewed(made.resolved, ['repo/old']);
    assert.deepEqual(await kept.stored(), ['repo/old']);
    await first.stop();
    made.repo.write(OLD, exception('repo/logger'));
    const second = await kept.host();
    assert.deepEqual(await review(second.sets, made.resolved), []);
    assert.deepEqual(await kept.stored(), []);
  });

  it('a ledger that can not be opened or written leaves the list in memory', async (t) => {
    const made = await repository(t, committed);
    const fails = (): never => {
      throw new Error('the ledger can not be written');
    };
    for (const reviews of [
      () => Promise.reject(new Error('the ledger can not be opened')),
      () => Promise.resolve(undefined),
      () => Promise.resolve({ exceptionReviews: fails, setExceptionReviews: fails }),
    ]) {
      const { sets } = ruleSets(t, { reviews });
      await sets.forRepository(made.resolved);
      sets.reviewed(made.resolved, ['repo/old']);
      assert.deepEqual(await review(sets, made.resolved), ['repo/old']);
    }
  });

  it('two worktrees of one repository keep their own lists', async (t) => {
    const made = await repository(t, committed);
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const linked = path.join(tmp.path, 'linked');
    await made.repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
    const runner = createRealRunner();
    const side = await resolveRepository({ repo: linked }, linked, (repoDir) => createSourceTree({ runner, repoDir, envOverlay: made.repo.envOverlay }));
    assert.ok(side !== null);
    const kept = keptReviews(t);
    const first = await kept.host();
    await first.sets.forRepository(made.resolved);
    await first.sets.forRepository(side);
    first.sets.reviewed(made.resolved, ['repo/old']);
    first.sets.reviewed(side, ['repo/other']);
    await first.stop();

    const second = await kept.host();
    assert.deepEqual(await review(second.sets, made.resolved), ['repo/old']);
    assert.deepEqual(await review(second.sets, side), ['repo/other']);
  });

  it('a check with another shared folder or commit, and a commit that can not be read, leave the list', async (t) => {
    const made = await repository(t, committed);
    const other = folder(t, { 'zone.md': rule('Use the team zone', 'invented-zone') });
    const kept = keptReviews(t);
    const first = await kept.host();
    await first.sets.forRepository(made.resolved);
    first.sets.reviewed(made.resolved, ['repo/old']);
    await first.sets.withShared(other).forRepository(made.resolved);
    await first.sets.viewOf({ committed: await made.repo.git(['rev-parse', 'HEAD']).then((out) => out.trim()) }).forRepository(made.resolved);
    first.sets.reviewed(made.resolved, ['repo/second']);
    assert.deepEqual(await kept.stored(), ['repo/old', 'repo/second']);
    await first.stop();

    const second = await kept.host();
    const tree = { ...made.resolved.tree, worktrees: () => Promise.reject(new Error('git failed')) };
    await second.sets.read({ ...made.resolved, tree });
    assert.deepEqual(await review(second.sets, made.resolved), ['repo/old', 'repo/second']);
  });
});

describe('the rules_ requests', () => {
  const lowering = concept('type: Rule Lowering\nx-atlas-lowering: { rule: atlas/deprecated-api }\n', 'Too much at once.\n');

  it('rules_list says which rules block, and why the others only advise', async (t) => {
    const made = await repository(t, {
      'okf/atlas/lowered/deprecated.md': lowering,
      'okf/atlas/rules/clock.md': rule('Use the team clock', 'invented-clock', ''),
      'okf/atlas/exceptions/old.md': exception('repo/clock', ', until: "2026-06-14"'),
    });
    const { sets, writes } = ruleSets(t);
    const asked = (kind: string, origin: 'cli' | 'mcp') =>
      rulesRequest({ protocol: 1, kind, args: { repo: made.repo.dir } }, { origin, allowBuild: false }, {
        sets,
        resolve: () => Promise.resolve(made.resolved),
        facts: { refresh: () => Promise.reject(new Error('nothing is downloaded by a listing')), typesOf: () => null },
        factsRangeOf: () => Promise.resolve(null),
        readingOf: () => Promise.resolve(null),
        held: (job) => job(),
      });

    const reply = await asked('rules_list', 'mcp');
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    const data = reply.data as {
      rules: { id: string; enforced: boolean; approval: { state: string }; lowered_by?: string }[];
      lowerings: { id: string; rule: string; reason: string }[];
      bundle: { repository: { ended: string[] } };
    };
    const shown = new Map(data.rules.map((each) => [each.id, each]));
    assert.deepEqual([shown.get('atlas/deprecated-api')?.enforced, shown.get('atlas/deprecated-api')?.lowered_by], [false, 'repo/deprecated']);
    assert.equal(shown.get('atlas/experimental-api')?.enforced, true);
    assert.deepEqual([shown.get('repo/clock')?.enforced, shown.get('repo/clock')?.approval.state], [false, 'none']);
    assert.deepEqual(data.lowerings.map(({ id, rule: of, reason }) => [id, of, reason.trim()]), [['repo/deprecated', 'atlas/deprecated-api', 'Too much at once.']]);
    assert.deepEqual(data.bundle.repository.ended, ['repo/old']);
    assert.deepEqual(writes, []);

    assert.equal((await asked('rules_refresh', 'mcp')).diagnostics[0]?.code, 'not_permitted');
    assert.equal((await asked('rules_nothing', 'cli')).diagnostics[0]?.code, 'unknown_kind');
  });
});

/** Every file of `dir` outside git's own, with its text. */
function contents(dir: string): Record<string, string> {
  const names = fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => name.split(path.sep).join('/'))
    .filter((name) => name !== '.git' && !name.startsWith('.git/') && fs.statSync(path.join(dir, name)).isFile())
    .sort();
  return Object.fromEntries(names.map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]));
}

/** The requests about rules over one repository, as the host answers them. */
function requests(made: Made, sets: RuleSets) {
  const deps: RulesRequestDeps = {
    sets,
    resolve: (selection) => Promise.resolve(selection.repo === made.repo.dir ? made.resolved : null),
    facts: { refresh: () => Promise.reject(new Error('a change downloads nothing')), typesOf: () => null },
    factsRangeOf: () => Promise.resolve('>=24.0.0'),
    readingOf: () => Promise.resolve(null),
    held: (job) => job(),
  };
  return (kind: string, args: Record<string, unknown>, origin: HostOrigin = 'cli') =>
    rulesRequest({ protocol: 1, kind, args: { repo: made.repo.dir, ...args } }, { origin, allowBuild: false }, deps);
}

interface Previewed {
  readonly path: string;
  readonly text: string;
  readonly sha256: string;
  readonly replaces: boolean;
  readonly removes?: string;
}

const LOWER = { op: 'lower', rule: 'atlas/deprecated-api', reason: 'Too much at once.' };
const ALLOW = { op: 'allow', rule: 'atlas/experimental-api', api: 'node:widgets#frobnicate', reason: 'Kept until the rewrite.' };
const DRAFT = 'okf/atlas/drafts/rules/next.md';
const PROPOSED = '---\ntype: Governed Rule\ntitle: A proposal\nstatus: draft\ngenerated: { by: "agent:test-agent", at: "2026-01-01T00:00:00Z" }\n---\n';

describe('a change a person makes', () => {
  it('a preview of each of the three changes writes nothing', async (t) => {
    const made = await repository(t, { [DRAFT]: PROPOSED });
    const ask = requests(made, ruleSets(t).sets);
    const before = contents(made.repo.dir);
    const expected: ReadonlyArray<readonly [Record<string, string>, string, string | undefined]> = [
      [ALLOW, 'okf/atlas/exceptions/', undefined],
      [LOWER, 'okf/atlas/lowered/deprecated-api.md', undefined],
      [{ op: 'approve', path: DRAFT }, 'okf/atlas/rules/next.md', DRAFT],
    ];
    for (const [change, file, removes] of expected) {
      const reply = await ask('rules_preview', { change });
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      assert.equal(reply.schema, 'gsd-atlas.rules-preview/1');
      const preview = reply.data as Previewed;
      assert.ok(preview.path.startsWith(file), preview.path);
      assert.ok(preview.text.startsWith('---\ntype: '), preview.text);
      assert.match(preview.sha256, /^[0-9a-f]{64}$/);
      assert.deepEqual([preview.replaces, preview.removes], [false, removes]);
    }
    assert.deepEqual(contents(made.repo.dir), before);
  });

  it('a person applies what the preview showed, and the next listing shows it', async (t) => {
    const made = await repository(t, {});
    const { sets, writes } = ruleSets(t);
    const ask = requests(made, sets);
    const listed = async () => ((await ask('rules_list', {})).data as { lowerings: { rule: string }[] }).lowerings.map(({ rule: of }) => of);
    assert.deepEqual(await listed(), []);

    const { sha256 } = (await ask('rules_preview', { change: LOWER })).data as Previewed;
    const reply = await ask('rules_apply', { change: LOWER, sha256, human_id: 'owner-id' });
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    assert.equal(reply.schema, 'gsd-atlas.rules-applied/1');
    assert.deepEqual(reply.data, { path: 'okf/atlas/lowered/deprecated-api.md' });
    assert.match(contents(made.repo.dir)['okf/atlas/lowered/deprecated-api.md'] ?? '', /by: human:owner-id/);
    assert.deepEqual(await listed(), ['atlas/deprecated-api']);
    assert.ok(writes.length > 0, 'the catalog copy was brought up to date');
  });

  it("an agent's apply is not permitted and changes nothing", async (t) => {
    const made = await repository(t, { [DRAFT]: PROPOSED });
    const ask = requests(made, ruleSets(t).sets);
    const { sha256 } = (await ask('rules_preview', { change: LOWER })).data as Previewed;
    const before = contents(made.repo.dir);
    for (const origin of ['mcp', 'hook'] as const) {
      // The second call is no request at all: the origin is refused before anything of it is read.
      for (const args of [{ change: LOWER, sha256, human_id: 'owner-id' }, { nonsense: true, repo: 7 }]) {
        const reply = await ask('rules_apply', args, origin);
        assert.equal(reply.diagnostics[0]?.code, 'not_permitted', JSON.stringify(reply));
      }
    }
    assert.deepEqual(contents(made.repo.dir), before);
  });

  it('a folder without a repository is refused as a confirmation is', async (t) => {
    const made = await repository(t, {});
    const ask = requests(made, ruleSets(t).sets);
    for (const kind of ['rules_preview', 'rules_apply']) {
      assert.equal((await ask(kind, { repo: '/no/repository/here', change: LOWER })).diagnostics[0]?.code, 'not_a_repo');
    }
  });

  it('a refusal is one sentence with its reason, and a request of another shape is not read', async (t) => {
    const made = await repository(t, {});
    const ask = requests(made, ruleSets(t).sets);
    const refused = async (kind: string, args: Record<string, unknown>) => {
      const [first] = (await ask(kind, args)).diagnostics;
      assert.match(first?.message ?? '', /^[A-Z].*\.$/);
      return [first?.code, first?.subject];
    };
    assert.deepEqual(await refused('rules_preview', { change: { ...LOWER, reason: ' ' } }), ['bad_request', 'missing_reason']);
    assert.deepEqual(await refused('rules_preview', { change: { ...ALLOW, rule: 'shared/clock' } }), ['not_permitted', 'business_rule']);
    assert.deepEqual(await refused('rules_apply', { change: LOWER, sha256: 'a'.repeat(64), human_id: 'owner-id' }), ['not_permitted', 'stale_preview']);
    const badId = { change: LOWER, sha256: 'a'.repeat(64), human_id: 'two words' };
    assert.deepEqual(await refused('rules_apply', badId), ['bad_request', 'invalid_human_id']);
    assert.equal(
      (await ask('rules_apply', badId)).diagnostics[0]?.message,
      'A reviewer id is a name, such as a team or user name: letters, digits and . _ @ -, at most 64 characters, so nothing was written.',
    );
    for (const args of [{}, { change: { op: 'erase' } }, { change: { ...LOWER, 'fact-sha256': 'a' } }]) {
      assert.equal((await ask('rules_preview', args)).diagnostics[0]?.code, 'invalid_args', JSON.stringify(args));
    }
    assert.deepEqual(contents(made.repo.dir), { 'README.md': '# demo\n' });
  });

  it('an allow records the fact of the use from the catalog, when it is known', async (t) => {
    const made = await repository(t, {});
    const { sets, file } = ruleSets(t);
    const document = {
      type: 'module',
      source: 'doc/api/widgets.md',
      modules: [{ type: 'module', name: 'widgets', textRaw: 'Widgets', methods: [{ type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1 }] }],
    };
    const parsed = parseNodeApi(document, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/widgets.json', readAt: '2026-01-01T00:00:00.000Z' });
    assert.ok(!('error' in parsed), JSON.stringify(parsed));
    const catalog = await openCatalog({ file });
    catalog.replaceSdk(parsed.sdk, parsed.symbols);
    catalog.close();

    const ask = requests(made, sets);
    const textOfPreview = async (api: string) => ((await ask('rules_preview', { change: { ...ALLOW, api } })).data as Previewed).text;
    assert.match(await textOfPreview('node:widgets#frobnicate'), /\n {2}fact-sha256: [0-9a-f]{64}\n/);
    assert.doesNotMatch(await textOfPreview('node:widgets#unheard'), /fact-sha256/);
  });

  it('an allow reads the API it names as the judge does, so a part of a module has its fact', async (t) => {
    const made = await repository(t, {});
    const { sets, file } = ruleSets(t);
    const document = {
      type: 'module',
      source: 'doc/api/fs.md',
      modules: [
        {
          type: 'module',
          name: 'fs',
          textRaw: 'File system',
          modules: [{ type: 'module', name: 'promises_api', textRaw: 'Promises API', methods: [{ type: 'method', name: 'glob', textRaw: '`fsPromises.glob()`', stability: 1.1 }] }],
        },
      ],
    };
    const parsed = parseNodeApi(document, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/fs.json', readAt: '2026-01-01T00:00:00.000Z' });
    assert.ok(!('error' in parsed), JSON.stringify(parsed));
    const catalog = await openCatalog({ file });
    catalog.replaceSdk(parsed.sdk, parsed.symbols);
    catalog.close();

    const ask = requests(made, sets);
    for (const api of ['node:fs/promises#glob', 'fs/promises#glob', 'fs#promises.glob']) {
      const { text } = (await ask('rules_preview', { change: { ...ALLOW, api } })).data as Previewed;
      assert.match(text, /\n {2}fact-sha256: [0-9a-f]{64}\n/, api);
    }
  });
});
