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
  hookRefusals: { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null },
  outages: { count: 0, last_reason: null, last_at: null, since: null, pending: { count: 0, last_reason: null, last_at: null, since: null } },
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

  const change = (name: string, edit: (parsed: Record<string, Record<string, unknown>>) => void): void => {
    const file = path.join(at.root, name);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
    edit(parsed);
    fs.writeFileSync(file, JSON.stringify(parsed));
  };
  change('package.json', (manifest) => {
    manifest['engines'] = { node: '>=99.0.0' };
  });
  change('tsconfig.build.json', (config) => {
    config['compilerOptions'] = { ...config['compilerOptions'], lib: ['ES2022', 'DOM\u202e'] };
  });

  const changed = await statusGuide(at.repo, FACTS);
  assert.deepEqual([changed.profile, changed.advising_only], ['changed', false]);
  assert.match(JSON.stringify(changed.difference.find((each) => each.field === 'node_floor')), /"proposed":"99\.0\.0"/);
  const lib = changed.difference.find((each) => each.field === 'ts_lib');
  assert.match(JSON.stringify(lib?.proposed), /dom/i);
  // Text from the repository is cleaned before it reaches a person or an agent.
  assert.equal(JSON.stringify(changed.difference).includes('\u202e'), false);
});

test('an unrelated edit leaves the profile confirmed, and a new .nvmrc line is shown as a change (D-27)', async (t) => {
  const at = world(t);
  await confirm(at);

  const manifest = path.join(at.root, 'package.json');
  const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Record<string, unknown>;
  fs.writeFileSync(manifest, JSON.stringify({ ...parsed, description: 'a new description' }));
  const edited = await statusGuide(at.repo, FACTS);
  assert.deepEqual([edited.profile, edited.advising_only, edited.difference], ['confirmed', false, []]);

  fs.writeFileSync(path.join(at.root, '.nvmrc'), '25\n');
  const changed = await statusGuide(at.repo, FACTS);
  assert.deepEqual([changed.profile, changed.difference], ['changed', [{ field: 'node_line', confirmed: '24', proposed: '25' }]]);
});
