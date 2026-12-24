// The profile as every caller of the host reads it (T-05-64): from the worktree, else from a commit, on real temporary
// git repositories. git is asked again only when HEAD moved.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner, createRecordingRunner } from '../command-runner/index.ts';
import { confirmProfile, createRepositoryWriter, previewConfirm } from '../rulebook/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import { statusGuide } from './guide.ts';
import { createProfileReader } from './profile-reading.ts';
import { projectFs } from './profile.ts';
import { resolveRepository } from './route.ts';

const PROFILE = 'okf/atlas/environment-profile.md';
const setup = createRealRunner({ decide: allowAll });

const FACTS = {
  start: { record: { pid: 7, build: '1.0.0', started_at: '2026-12-23T10:00:00.000Z' }, previous: undefined },
  transport: 'unix-socket',
  hookPort: 'listening',
  hookRefusals: { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null },
  outages: { count: 0, last_reason: null, last_at: null, since: null, pending: { count: 0, last_reason: null, last_at: null, since: null } },
} as const;

async function world(t: TestContext) {
  const repo = await createTempGitRepo({ runner: setup, world: { committed: { 'package.json': '{ "name": "demo", "engines": { "node": ">=24.0.0" } }\n' } } });
  t.after(() => repo.cleanup());
  const runner = createRecordingRunner({ delegate: createRealRunner() });
  let gitFails = false;
  const makeTree = (repoDir: string): SourceTree => {
    const made = createSourceTree({ runner, repoDir, envOverlay: repo.envOverlay });
    return { ...made, worktrees: () => (gitFails ? Promise.reject(new Error('invented')) : made.worktrees()) };
  };
  const found = await resolveRepository({ repo: repo.dir }, repo.dir, makeTree);
  assert.ok(found !== null);
  const resolved = found;
  const file = path.join(repo.dir, ...PROFILE.split('/'));
  async function confirm(): Promise<void> {
    const project = { fs: projectFs(resolved), root: '', edits: {} };
    const preview = await previewConfirm(project);
    assert.ok(preview.ok, JSON.stringify(preview));
    const written = await confirmProfile({
      ...project,
      writer: createRepositoryWriter(repo.dir),
      previewSha256: preview.sha256,
      humanId: 'reviewer',
      origin: 'cli',
      clock: { now: () => Date.parse('2026-12-23T12:00:00.000Z') },
      version: '0.0.0-test',
    });
    assert.ok(written.ok, JSON.stringify(written));
  }
  return {
    repo,
    resolved,
    runner,
    confirm,
    change: (): void => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('node: 24.0.0', 'node: 99.0.0')),
    remove: (): void => fs.rmSync(file),
    failGit: (fails: boolean): void => {
      gitFails = fails;
    },
  };
}

test('a committed, confirmed profile stays in force after an edit and after a deletion', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  const profiles = createProfileReader();
  made.change();
  const edited = await profiles.read(made.resolved);
  assert.ok(edited.status === 'confirmed' && edited.pending === 'edited_after_confirmation', JSON.stringify(edited));
  made.remove();
  const removed = await profiles.read(made.resolved);
  assert.ok(removed.status === 'confirmed' && removed.pending === 'no_concept', JSON.stringify(removed));
  assert.equal(removed.advising_only, false);
});

test('a profile that was confirmed and never committed, and one in a repository without commits, is unconfirmed once changed', async (t) => {
  const made = await world(t);
  await made.confirm();
  made.change();
  const profiles = createProfileReader();
  assert.deepEqual(await profiles.read(made.resolved), { status: 'unconfirmed', advising_only: true, reason: 'edited_after_confirmation' });
  await made.repo.git(['update-ref', '-d', 'HEAD']);
  made.remove();
  assert.deepEqual(await profiles.read(made.resolved), { status: 'unconfirmed', advising_only: true, reason: 'no_concept' });
});

test('a deletion that is committed ends enforcement', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  const profiles = createProfileReader();
  made.remove();
  assert.equal((await profiles.read(made.resolved)).status, 'confirmed');
  await made.repo.commitAll('remove the profile');
  assert.deepEqual(await profiles.read(made.resolved), { status: 'unconfirmed', advising_only: true, reason: 'no_concept' });
});

test('git is asked again only when HEAD moved', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  const profiles = createProfileReader();
  made.change();
  await profiles.read(made.resolved);
  made.runner.reset();
  assert.equal((await profiles.read(made.resolved)).status, 'confirmed');
  assert.equal((await profiles.read(made.resolved)).status, 'confirmed');
  assert.equal(made.runner.starts.length, 0);
  await made.repo.commitAll('commit the edit');
  assert.equal((await profiles.read(made.resolved)).status, 'unconfirmed');
  assert.ok(made.runner.starts.length > 0);
});

test('when git can not be asked, nothing is claimed and what was read before is kept', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  made.change();
  made.failGit(true);
  assert.deepEqual(await createProfileReader().read(made.resolved), { status: 'unconfirmed', advising_only: true, reason: 'edited_after_confirmation', committed_unread: true });
  made.failGit(false);
  const profiles = createProfileReader();
  assert.equal((await profiles.read(made.resolved)).status, 'confirmed');
  await made.repo.commitAll('commit the edit');
  made.failGit(true);
  assert.equal((await profiles.read(made.resolved)).status, 'confirmed');
  made.failGit(false);
  assert.equal((await profiles.read(made.resolved)).status, 'unconfirmed');
});

test('a named commit is read instead of HEAD', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  const base = (await made.repo.git(['rev-parse', 'HEAD'])).trim();
  made.remove();
  await made.repo.commitAll('remove the profile');
  const profiles = createProfileReader();
  const reading = await profiles.read(made.resolved, base);
  assert.ok(reading.status === 'confirmed' && reading.pending === 'no_concept', JSON.stringify(reading));
  assert.equal((await profiles.read(made.resolved)).status, 'unconfirmed');
});

test('status says that a change to the profile waits for a person', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  made.change();
  const guide = await statusGuide(made.resolved, FACTS);
  assert.deepEqual([guide.profile, guide.advising_only, guide.pending], ['confirmed', false, 'edited_after_confirmation']);
});

test('a project file nested too deep to parse does not end the committed profile', async (t) => {
  const made = await world(t);
  await made.confirm();
  await made.repo.commitAll('confirm');
  for (const name of ['tsconfig.json', 'package.json']) {
    fs.writeFileSync(path.join(made.repo.dir, name), '['.repeat(100_000));
    const reading = await createProfileReader().read(made.resolved);
    assert.ok(reading.status !== 'unconfirmed', `${name} ${JSON.stringify(reading)}`);
    assert.equal(reading.advising_only, false);
  }
});
