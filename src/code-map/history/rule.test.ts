/**
 * When a rule changed (HIST-03), against real git repositories. The approvals are the ones a person writes by hand
 * (D-25), with made-up identities and fixed dates: no test computes an approval or a confirmation key.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { allowAll, createRealRunner } from '../../command-runner/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import { createTempGitRepo, makeTempDir } from '../../test-kit/index.ts';
import type { TempGitRepo } from '../../test-kit/index.ts';
import { ruleHistory } from './rule.ts';
import type { RuleChange, RuleDeps, RuleHistory, RuleQuestion } from './rule.ts';

/** No case may wait without an end. */
const BOUND = { timeout: 60_000 } as const;

const setup = createRealRunner({ decide: allowAll });

type After = { after(fn: () => Promise<void> | void): void };

interface World {
  readonly repo: TempGitRepo;
  readonly deps: RuleDeps;
}

async function repository(t: After): Promise<TempGitRepo> {
  const repo = await createTempGitRepo({ runner: setup });
  t.after(() => repo.cleanup());
  return repo;
}

const treeOf = (repo: TempGitRepo, dir = repo.dir) => createSourceTree({ runner: createRealRunner(), repoDir: dir, envOverlay: repo.envOverlay });

async function world(t: After, shared?: (repo: TempGitRepo) => NonNullable<RuleDeps['shared']>): Promise<World> {
  const repo = await repository(t);
  await commit(repo, 'begin', { 'README.md': '# demo\n' });
  return { repo, deps: { repository: 'store', tree: treeOf(repo), version: '9.8.7', ...(shared === undefined ? {} : { shared: shared(repo) }) } };
}

/** Writes the files, removes those given as null, commits all of it and gives the id of the commit. */
async function commit(repo: TempGitRepo, message: string, files: Readonly<Record<string, string | null>>): Promise<string> {
  for (const [file, content] of Object.entries(files)) {
    if (content === null) repo.remove(file);
    else repo.write(file, content);
  }
  await repo.git(['add', '-A']);
  await repo.git(['commit', '--quiet', '--no-verify', '--allow-empty', '--author=Zelda Quill <zq@example.invalid>', '-m', message]);
  return (await repo.git(['rev-parse', 'HEAD'])).trim();
}

const RULE = 'okf/atlas/rules/logger.md';
const DRAFT = 'okf/atlas/drafts/rules/logger.md';

const day = (of: number): string => `2026-01-0${String(of)}T00:00:00Z`;
/** An approval written by hand, once for each day given. */
const approval = (...days: number[]): string =>
  `generated: { by: "human:owner-id", at: "${day(days[0] as number)}" }\nverified:\n${days.map((of) => `  - { by: "human:owner-id", at: "${day(of)}" }\n`).join('')}`;

interface Version {
  readonly title?: string;
  readonly status?: string;
  readonly approved?: readonly number[];
  readonly lifecycle?: string;
  readonly specifier?: string;
  readonly body?: string;
}

const rule = ({ title = 'Use the team logger', status = 'stable', approved, lifecycle, specifier = 'invented-logger', body = 'The team logger hides secrets.\n' }: Version = {}): string =>
  `---\ntype: Governed Rule\ntitle: ${title}\nstatus: ${status}\nx-atlas-check: { kind: banned_import, specifier: ${specifier} }\n` +
  `${lifecycle === undefined ? '' : `x-atlas-lifecycle: { review: ${lifecycle} }\n`}${approved === undefined ? '' : approval(...approved)}---\n${body}`;

async function answered({ repo, deps }: World, id: string, more: Partial<RuleQuestion> = {}): Promise<RuleHistory> {
  const found = await ruleHistory(deps, { worktree: repo.dir, rule: id, ...more });
  assert.equal(found.refused, undefined, 'the cursor is not refused');
  return found as RuleHistory;
}

const changesOf = (found: RuleHistory): readonly RuleChange[] => {
  assert.ok(found.changes !== null, `there is a list, got ${JSON.stringify(found.gaps)}`);
  return found.changes;
};
const idsOf = (found: RuleHistory): string[] => changesOf(found).map((change) => change.commit);
const codesOf = (found: RuleHistory): string[] => found.gaps.map((gap) => gap.code);
const keysOf = (change: RuleChange): string[] | null => (change.keys === null ? null : [...change.keys].sort());

/** No history to read is not an empty history: there is no list and no count. */
function assertNotKnown(found: RuleHistory, code: string): void {
  assert.equal(found.changes, null);
  assert.equal(found.total, null);
  assert.deepEqual(codesOf(found), [code]);
}

/** Written as a draft, approved, reworded, approved again. */
async function fourVersions(where: World): Promise<[string, string, string, string]> {
  const written = await commit(where.repo, 'propose a logger rule', { [DRAFT]: rule({ title: 'Use the old logger', status: 'draft', lifecycle: 'proposed' }) });
  // The move changes the words and most of the lines: git alone does not call it a rename.
  const approved = await commit(where.repo, 'approve the rule', {
    [DRAFT]: null,
    [RULE]: rule({ approved: [2], lifecycle: 'open', body: 'Secrets are hidden by the team logger.\nEvery service uses it.\nAsk the platform group for help.\n' }),
  });
  const reworded = await commit(where.repo, 'reword', { [RULE]: rule({ title: 'Log with the team logger', approved: [2], lifecycle: 'due', body: 'Secrets are hidden by the team logger.\n' }) });
  const again = await commit(where.repo, 'approve again', { [RULE]: rule({ title: 'Log with the team logger', approved: [2, 4], lifecycle: 'due', body: 'Secrets are hidden by the team logger.\n' }) });
  return [written, approved, reworded, again];
}

describe('the versions of a rule', () => {
  it('an approval is told apart from a change of words', BOUND, async (t) => {
    const where = await world(t);
    const [written, approved, reworded, again] = await fourVersions(where);

    const found = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(found), [again, reworded, approved, written]);
    assert.equal(found.total, 4);
    assert.equal(found.path, RULE);
    assert.equal(found.holds, 'current');
    assert.equal(found.uncommitted, false);
    assert.deepEqual(codesOf(found), []);
    assert.deepEqual(
      changesOf(found).map((change) => ({ keys: keysOf(change), words: change.words, file: change.file })),
      [
        { keys: ['approval'], words: false, file: undefined },
        { keys: ['lifecycle'], words: true, file: undefined },
        { keys: ['approval', 'generated', 'lifecycle', 'status'], words: true, file: 'moved' },
        { keys: ['check', 'lifecycle', 'status'], words: true, file: 'added' },
      ],
    );
    // Neither who approved, nor who committed, nor a word of an older version.
    assert.doesNotMatch(JSON.stringify(found), /owner-id|Zelda|example\.invalid|old logger|hides secrets/);
    assert.equal(changesOf(found)[0]?.date.startsWith('2026-01-01'), true);
  });

  it('a change of the layout only is listed with no key', BOUND, async (t) => {
    const where = await world(t);
    const first = await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    const second = await commit(where.repo, 'layout', { [RULE]: rule({ approved: [2], body: '\n\nThe  team logger\nhides secrets.   \n\n' }) });

    const found = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(found), [second, first]);
    assert.deepEqual([keysOf(changesOf(found)[0] as RuleChange), changesOf(found)[0]?.words], [[], false]);
    assert.deepEqual(found.gaps.map(({ code, about }) => [code, about]), [['rule_same', second]]);
  });

  it('a version that does not read is listed as such and the others still come', BOUND, async (t) => {
    const where = await world(t);
    const first = await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    const broken = await commit(where.repo, 'break', { [RULE]: '---\ntype: Governed Rule\ntitle: [unclosed\n' });
    const fixed = await commit(where.repo, 'repair', { [RULE]: rule({ approved: [2] }) });
    const last = await commit(where.repo, 'change the check', { [RULE]: rule({ approved: [2], specifier: 'other-logger' }) });

    const found = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(found), [last, fixed, broken, first]);
    assert.deepEqual(
      changesOf(found).map((change) => [keysOf(change), change.words, change.unreadable === true]),
      [
        [['check'], false, false],
        [null, null, false],
        [null, null, true],
        [['approval', 'check', 'generated', 'status'], true, false],
      ],
    );
    assert.deepEqual(found.gaps.map(({ code, about }) => [code, about]), [['rule_unread', fixed], ['rule_unread', broken]]);
  });

  it('a half-written rule file is answered from the commits', BOUND, async (t) => {
    const where = await world(t);
    const first = await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    const second = await commit(where.repo, 'change the check', { [RULE]: rule({ approved: [2], specifier: 'other-logger' }) });
    const before = await answered(where, 'repo/logger');

    // Cut off inside its keys, as a writer that has not ended leaves it.
    where.repo.write(RULE, '---\ntype: Governed Rule\ntitle: Halfwritten wor');
    const cut = await answered(where, 'repo/logger');
    assert.deepEqual(cut.changes, before.changes);
    assert.deepEqual(idsOf(cut), [second, first]);
    assert.equal(cut.uncommitted, true);
    assert.equal(cut.holds, 'committed');
    assert.deepEqual(codesOf(cut), ['uncommitted_changes']);
    assert.doesNotMatch(JSON.stringify(cut), /Halfwritten/);

    // Gone for a moment.
    where.repo.remove(RULE);
    const gone = await answered(where, 'repo/logger');
    assert.deepEqual(gone.changes, before.changes);
    assert.deepEqual(codesOf(gone), ['not_in_working_tree']);
  });

  it('a rule that a nearly equal file came from has only its own commits', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'the first rule', { [RULE]: rule({ approved: [2] }) });
    await commit(where.repo, 'change it', { [RULE]: rule({ approved: [2], specifier: 'aaa' }) });
    const second = await commit(where.repo, 'a second rule', { 'okf/atlas/rules/printer.md': rule({ approved: [2], specifier: 'bbb' }) });

    const found = await answered(where, 'repo/printer');
    assert.deepEqual(idsOf(found), [second]);
    assert.equal(changesOf(found)[0]?.file, 'added');
  });
});

describe('never changed and not known are not the same', () => {
  it('a built-in rule changes with the version of Atlas', BOUND, async (t) => {
    const found = await answered(await world(t), 'atlas/experimental-api');
    assertNotKnown(found, 'rule_builtin');
    assert.match(found.gaps[0]?.text ?? '', /9\.8\.7/);
  });

  it('a rule that no commit holds, and one in an ignored folder, give no list', BOUND, async (t) => {
    const where = await world(t);
    where.repo.write(RULE, rule({ approved: [2] }));
    const fresh = await answered(where, 'repo/logger');
    assertNotKnown(fresh, 'rule_not_committed');
    assert.equal(fresh.holds, 'current');

    await commit(where.repo, 'ignore the rules', { '.gitignore': 'okf/\n' });
    assertNotKnown(await answered(where, 'repo/logger'), 'rule_ignored');
  });

  it('a rule with changes that are not committed says so', BOUND, async (t) => {
    const where = await world(t);
    const first = await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    where.repo.write(RULE, rule({ approved: [2], title: 'Not committed yet' }));
    const found = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(found), [first]);
    assert.equal(found.uncommitted, true);
    assert.equal(found.holds, 'committed');
    assert.deepEqual(codesOf(found), ['uncommitted_changes']);
  });

  it('an id that no rule has, or that looks like a path, is not found', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    for (const id of ['repo/unknown', 'logger', 'repo/../logger', '../README', RULE, 'repo//etc/passwd', 'atlas/unknown', 'shared/', 'repo/README']) {
      assertNotKnown(await answered(where, id), 'rule_not_found');
    }
  });

  it('a rule that only a draft has is a draft', BOUND, async (t) => {
    const where = await world(t);
    const written = await commit(where.repo, 'propose', { [DRAFT]: rule({ status: 'draft' }) });
    const found = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(found), [written]);
    assert.equal(found.path, DRAFT);
    assert.equal(found.holds, 'none');
    assert.deepEqual(codesOf(found), ['rule_is_draft']);
  });

  it('the file in the folder of rules wins over a draft and over another file with the id', BOUND, async (t) => {
    const where = await world(t);
    const added = await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    await commit(where.repo, 'propose a change', { [DRAFT]: rule({ status: 'draft', specifier: 'proposed' }) });
    await commit(where.repo, 'another file with the id', { 'okf/logger.md': rule({ approved: [2], specifier: 'elsewhere' }) });
    const found = await answered(where, 'repo/logger');
    assert.equal(found.path, RULE);
    assert.deepEqual(idsOf(found), [added]);
  });

  it('the oldest commit of a shallow clone is not the start of a rule', BOUND, async (t) => {
    const where = await world(t);
    await commit(where.repo, 'add', { [RULE]: rule({ approved: [2] }) });
    const last = await commit(where.repo, 'change', { [RULE]: rule({ approved: [2], specifier: 'other' }) });
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const clone = path.join(fs.realpathSync.native(tmp.path), 'clone');
    await where.repo.git(['clone', '--quiet', '--depth', '1', `file://${where.repo.dir}`, clone]);

    const found = await answered({ repo: { ...where.repo, dir: clone }, deps: { ...where.deps, tree: treeOf(where.repo, clone) } }, 'repo/logger');
    assert.deepEqual(idsOf(found), [last]);
    assert.deepEqual([changesOf(found)[0]?.keys, changesOf(found)[0]?.words, changesOf(found)[0]?.file], [null, null, undefined]);
    assert.deepEqual(codesOf(found), ['shallow_clone']);
  });
});

describe('the environment profile', () => {
  const PROFILE = 'okf/atlas/environment-profile.md';
  const profile = (line: string, at: number): string =>
    `---\ntype: Environment Profile\ntitle: Environment profile\nstatus: stable\n${approval(at)}x-atlas-profile: { node-line: "${line}" }\n` +
    `x-atlas-confirmation: { inputs-sha256: made-up-inputs-${line}, content-sha256: made-up-content-${line} }\n---\nThe profile.\n`;

  it('its history names the confirmation as a key', BOUND, async (t) => {
    const where = await world(t);
    const first = await commit(where.repo, 'confirm', { [PROFILE]: profile('22', 2) });
    const second = await commit(where.repo, 'confirm again', { [PROFILE]: profile('24', 3) });
    const found = await answered(where, 'environment-profile');
    assert.deepEqual(idsOf(found), [second, first]);
    assert.equal(found.path, PROFILE);
    assert.deepEqual(keysOf(changesOf(found)[0] as RuleChange), ['approval', 'confirmation', 'generated', 'profile']);
    // The key is made up, so no confirmation stands.
    assert.equal(found.holds, 'none');
    assert.doesNotMatch(JSON.stringify(found), /owner-id|made-up/);
  });

  it('a repository without one gives no list', BOUND, async (t) => {
    const found = await answered(await world(t), 'environment-profile');
    assertNotKnown(found, 'rule_not_found');
    assert.equal(
      found.gaps[0]?.text,
      'The working tree and the last commit have no environment profile. If a commit removed it, ask about `okf/atlas/environment-profile.md` in `paths`.',
    );
  });
});

describe('a rule of the shared folder', () => {
  /** A repository of its own, or a folder, that the settings name. */
  async function shared(t: After, make: (owner: TempGitRepo) => string): Promise<{ readonly where: World; readonly owner: TempGitRepo; readonly dir: string }> {
    const owner = await repository(t);
    const dir = make(owner);
    const where = await world(t, (repo) => ({ dir, home: path.join(repo.dir, '..', 'home'), open: (of) => treeOf(repo, of) }));
    return { where, owner, dir };
  }

  it('answers from the history of its own repository', BOUND, async (t) => {
    const { where, owner } = await shared(t, (repo) => repo.dir);
    const added = await commit(owner, 'add', { 'team.md': rule({ approved: [2] }) });
    const changed = await commit(owner, 'change', { 'team.md': rule({ approved: [2], specifier: 'other' }) });
    const found = await answered(where, 'shared/team');
    assert.deepEqual(idsOf(found), [changed, added]);
    assert.equal(found.holds, 'current');
    assert.deepEqual(keysOf(changesOf(found)[0] as RuleChange), ['check']);
  });

  it('says so where the folder is not the top folder of a repository', BOUND, async (t) => {
    const { where, owner, dir } = await shared(t, (repo) => path.join(repo.dir, 'rules'));
    fs.mkdirSync(dir);
    // Inside a repository of another project: git is not asked about it.
    await commit(owner, 'add', { 'rules/team.md': rule({ approved: [2] }) });
    assertNotKnown(await answered(where, 'shared/team'), 'rule_shared_no_repository');
    assertNotKnown(await answered(where, 'shared/unknown'), 'rule_not_found');
  });

  it('is not read as a repository where it is the home folder', BOUND, async (t) => {
    const { where, owner } = await shared(t, (repo) => repo.dir);
    await commit(owner, 'add', { 'team.md': rule({ approved: [2] }) });
    const deps = { ...where.deps, shared: { ...(where.deps.shared as NonNullable<RuleDeps['shared']>), home: owner.dir } };
    assertNotKnown(await answered({ repo: where.repo, deps }, 'shared/team'), 'rule_shared_no_repository');
  });

  it('says so where the settings name no folder', BOUND, async (t) => {
    assertNotKnown(await answered(await world(t), 'shared/team'), 'rule_shared_not_set');
  });

  it('says so where git refuses the folder', BOUND, async (t) => {
    const { where, dir } = await shared(t, (repo) => path.join(path.dirname(repo.dir), 'loose'));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: nowhere\n');
    fs.writeFileSync(path.join(dir, 'team.md'), rule({ approved: [2] }));
    assertNotKnown(await answered(where, 'shared/team'), 'rule_shared_unavailable');
  });
});

describe('pages', () => {
  it('a long history comes ten at a time', BOUND, async (t) => {
    const where = await world(t);
    const made: string[] = [];
    for (let at = 0; at < 12; at += 1) made.unshift(await commit(where.repo, `change ${String(at)}`, { [RULE]: rule({ approved: [2], specifier: `logger-${String(at)}` }) }));

    const first = await answered(where, 'repo/logger');
    assert.deepEqual(idsOf(first), made.slice(0, 10));
    assert.equal(first.total, 12);
    const cursor = first.after(10);
    assert.ok(cursor !== undefined);
    const rest = await answered(where, 'repo/logger', { cursor });
    assert.deepEqual(idsOf(rest), made.slice(10));
    assert.equal(rest.after(2), undefined);
    assert.equal(changesOf(rest)[1]?.file, 'added');

    assert.deepEqual(await ruleHistory(where.deps, { worktree: where.repo.dir, rule: 'repo/other', cursor }), { refused: 'bad_cursor' });
    assert.deepEqual(await ruleHistory(where.deps, { worktree: where.repo.dir, rule: 'repo/logger', cursor: 'not-a-cursor' }), { refused: 'bad_cursor' });
  });
});
