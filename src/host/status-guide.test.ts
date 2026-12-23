// What `status` says about the profile of one worktree (PROF-05, PROF-07), read from real files. The profile here is
// confirmed in a temporary copy of a fixture, with a made-up id.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { createRealRunner } from '../command-runner/index.ts';
import * as rulebook from '../rulebook/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { statusGuide } from './guide.ts';
import { projectFs } from './profile.ts';

const FIXTURE = path.join(import.meta.dirname, '..', 'project-model', '__fixtures__', 'profile', 'core-like');

const FACTS = {
  start: { record: { pid: 7, build: '1.0.0', started_at: '2026-12-22T10:00:00.000Z' }, previous: undefined },
  transport: 'unix-socket',
  hookPort: 'listening',
  outages: { count: 0, last_reason: null, last_at: null, since: null },
} as const;

function world(t: TestContext) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const root = path.join(fs.realpathSync.native(tmp.path), 'repo');
  fs.cpSync(FIXTURE, root, { recursive: true });
  return { root, repo: { tree: createSourceTree({ runner: createRealRunner(), repoDir: root }), worktree: root } };
}

type World = ReturnType<typeof world>;

async function confirm({ repo, root }: World): Promise<void> {
  const project = { fs: projectFs(repo), root: '', edits: {} };
  const preview = await rulebook.previewConfirm(project);
  assert.ok(preview.ok, 'the preview is made');
  const confirmed = await rulebook.confirmProfile({
    ...project,
    writer: rulebook.createRepositoryWriter(root),
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => Date.parse('2026-12-22T12:00:00.000Z') },
    version: '0.0.0-test',
  });
  assert.equal(confirmed.ok, true);
}

test('before a person confirms, the profile is unconfirmed and Atlas is advising only', async (t) => {
  const { repo } = world(t);
  const guide = await statusGuide(repo, FACTS);
  assert.deepEqual([guide.profile, guide.advising_only, guide.difference], ['unconfirmed', true, []]);
  assert.equal(guide.hook_port, 'listening');
  assert.equal(guide.host.previous, null);
});

test('a confirmed profile is confirmed, and a changed input shows the field difference', async (t) => {
  const at = world(t);
  await confirm(at);
  const settled = await statusGuide(at.repo, FACTS);
  assert.deepEqual([settled.profile, settled.advising_only, settled.difference], ['confirmed', false, []]);

  const file = path.join(at.root, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { engines: { node: string } };
  manifest.engines.node = '>=99.0.0\u202e';
  fs.writeFileSync(file, JSON.stringify(manifest));

  const changed = await statusGuide(at.repo, FACTS);
  assert.deepEqual([changed.profile, changed.advising_only], ['changed', false]);
  assert.ok(changed.difference.length > 0, 'a field differs');
  const shown = JSON.stringify(changed.difference);
  assert.match(shown, /99/);
  // Text from the repository is cleaned before it reaches a person or an agent.
  assert.equal(shown.includes('\u202e'), false);
});
