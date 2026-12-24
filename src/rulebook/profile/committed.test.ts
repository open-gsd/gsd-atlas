// The last committed, confirmed profile stays in force until a person confirms a change (T-05-64). The committed text
// comes through a port, so nothing here runs git. Every profile is confirmed in a temporary copy of a fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createRealRunner } from '../../command-runner/index.ts';
import type { ProjectFs } from '../../project-model/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import * as rulebook from '../index.ts';

const FIXTURE = path.join(import.meta.dirname, '..', '..', 'project-model', '__fixtures__', 'profile', 'core-like');
const CONCEPT = 'okf/atlas/environment-profile.md';

function diskFs(dir: string): ProjectFs {
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: dir });
  return {
    readText: (p) => tree.readText(dir, p),
    async exists(paths: readonly string[]): Promise<ReadonlySet<string>> {
      const found = new Set<string>();
      for (const p of paths) if ((await tree.readText(dir, p)).kind === 'ok') found.add(p);
      return found;
    },
  };
}

/** A project whose profile a person confirmed, and the text that was written. */
async function confirmed(t: TestContext) {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-committed-')));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'repo');
  fs.cpSync(FIXTURE, root, { recursive: true });
  const project = { fs: diskFs(root), root: '', edits: {} };
  const preview = await rulebook.previewConfirm(project);
  assert.ok(preview.ok);
  const written = await rulebook.confirmProfile({
    ...project,
    writer: rulebook.createRepositoryWriter(root),
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => Date.parse('2026-12-22T12:00:00.000Z') },
    version: '0.0.0-test',
  });
  assert.equal(written.ok, true);
  const file = path.join(root, ...CONCEPT.split('/'));
  const text = fs.readFileSync(file, 'utf8');
  let asked = 0;
  return {
    root,
    file,
    text,
    asked: () => asked,
    read: (committed: string | null = text, from: ProjectFs = diskFs(root)) =>
      rulebook.readProfileStatus({
        fs: from,
        root: '',
        committed: () => {
          asked += 1;
          return Promise.resolve(committed);
        },
      }),
  };
}

test('a confirmed working copy needs no committed one', async (t) => {
  const made = await confirmed(t);
  const reading = await made.read(null);
  assert.equal(reading.status, 'confirmed');
  assert.ok(!('pending' in reading));
  assert.equal(made.asked(), 0);
});

const broken: readonly (readonly [string, string, (file: string, text: string) => void])[] = [
  ['a deleted file', 'no_concept', (file) => fs.rmSync(file)],
  ['broken YAML', 'unreadable', (file) => fs.writeFileSync(file, '---\ntype: [\n---\n')],
  ['an edited value', 'edited_after_confirmation', (file, text) => fs.writeFileSync(file, text.replace('node: 24.0.0', 'node: 99.0.0'))],
  ['a removed verification', 'no_current_human_verification', (file, text) => fs.writeFileSync(file, text.replaceAll('human:reviewer', 'agent:codex'))],
];

for (const [what, reason, change] of broken) {
  test(`after ${what} the committed profile is in force and says that a change waits`, async (t) => {
    const made = await confirmed(t);
    change(made.file, made.text);
    assert.notEqual(fs.existsSync(made.file) ? fs.readFileSync(made.file, 'utf8') : '', made.text);
    const reading = await made.read();
    assert.ok(reading.status === 'confirmed', JSON.stringify(reading));
    assert.equal(reading.advising_only, false);
    assert.equal(reading.pending, reason);
    assert.equal(reading.profile['deployment-targets'].node, '24.0.0');
  });

  test(`after ${what} and with no confirmed commit the profile is unconfirmed`, async (t) => {
    const made = await confirmed(t);
    change(made.file, made.text);
    for (const committed of [null, 'not a concept\n', made.text.replace('node: 24.0.0', 'node: 99.0.0')]) {
      assert.deepEqual(await made.read(committed), { status: 'unconfirmed', advising_only: true, reason });
    }
  });
}

test('the inputs are compared with the committed profile', async (t) => {
  const made = await confirmed(t);
  fs.rmSync(made.file);
  fs.writeFileSync(path.join(made.root, '.nvmrc'), '25\n');
  const reading = await made.read();
  assert.ok(reading.status === 'changed', JSON.stringify(reading));
  assert.equal(reading.pending, 'no_concept');
  assert.deepEqual(reading.difference, [{ field: 'node_line', confirmed: '24', proposed: '25' }]);
});

test('a read that throws leaves the committed profile in force', async (t) => {
  const made = await confirmed(t);
  const real = diskFs(made.root);
  const failing: ProjectFs = { ...real, readText: (p) => (p === CONCEPT ? Promise.reject(new Error('invented')) : real.readText(p)) };
  const reading = await made.read(made.text, failing);
  assert.ok(reading.status === 'confirmed', JSON.stringify(reading));
  assert.equal(reading.pending, 'unreadable');
  assert.deepEqual(await made.read(null, failing), { status: 'unconfirmed', advising_only: true, reason: 'unreadable' });
});

test('a committed profile that can not be asked for is no confirmation', async (t) => {
  const made = await confirmed(t);
  fs.rmSync(made.file);
  const reading = await rulebook.readProfileStatus({ fs: diskFs(made.root), root: '', committed: () => Promise.reject(new Error('invented')) });
  assert.deepEqual(reading, { status: 'unconfirmed', advising_only: true, reason: 'no_concept', committed_unread: true });
});

test('a project file that can not be compared leaves the confirmed profile in force', async (t) => {
  const made = await confirmed(t);
  const real = diskFs(made.root);
  for (const name of ['package.json', 'tsconfig.json', '.nvmrc']) {
    const failing: ProjectFs = { ...real, readText: (p) => (p === name ? Promise.reject(new RangeError('invented')) : real.readText(p)) };
    const own = await made.read(null, failing);
    assert.ok(own.status === 'confirmed' && own.advising_only === false, `${name} ${JSON.stringify(own)}`);
  }
  fs.rmSync(made.file);
  const committed = await made.read(made.text, { ...real, exists: real.exists, readText: (p) => (p === 'package.json' ? Promise.reject(new Error('invented')) : real.readText(p)) });
  assert.ok(committed.status === 'confirmed' && committed.pending === 'no_concept', JSON.stringify(committed));
});
