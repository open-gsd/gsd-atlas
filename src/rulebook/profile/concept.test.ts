// The text of the profile concept is Atlas's own, and the confirmation hash does not cover it (`contentHash`). So a new
// text ends no confirmation, and nobody has to confirm again. The ids are made up.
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
import { PROFILE_CONCEPT_PATH } from './concept.ts';
import { readConfirmed } from './status.ts';

const FIXTURE = path.join(import.meta.dirname, '..', '..', 'project-model', '__fixtures__', 'profile', 'core-like');
const REPOSITORY = path.join(import.meta.dirname, '..', '..', '..');

const TEXT = 'This is the environment profile for this repository. A person confirmed it. Atlas only recommends until a person confirms this concept.';
/** The text that profiles confirmed with an earlier Atlas hold. */
const EARLIER_TEXT = '\nEnvironment profile for this repository, confirmed by a person. Atlas advises only until this concept is confirmed.\n';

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

function conceptIn(root: string) {
  const file = path.join(root, ...PROFILE_CONCEPT_PATH.split('/'));
  const text = fs.readFileSync(file, 'utf8');
  const concept = rulebook.parseConcept(text);
  assert.ok(!('error' in concept), 'the concept parses');
  return { file, text, ...concept };
}

/** A copy of a fixture whose profile a person just confirmed. */
async function confirmed(t: TestContext): Promise<string> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-concept-')));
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
  return root;
}

test('a new text keeps the confirmation', async (t) => {
  const root = await confirmed(t);
  const written = conceptIn(root);
  assert.notEqual(written.body.trim(), EARLIER_TEXT.trim(), 'the template has a new text');
  assert.ok(written.text.endsWith(written.body));
  fs.writeFileSync(written.file, written.text.slice(0, -written.body.length) + EARLIER_TEXT);
  assert.equal(conceptIn(root).body.trim(), EARLIER_TEXT.trim());

  const reading = await rulebook.readProfileStatus({ fs: diskFs(root), root: '' });

  // No `difference` and no `pending`: status and drift have nothing to say.
  assert.ok(reading.status === 'confirmed', JSON.stringify(reading));
  assert.deepEqual(Object.keys(reading).sort(), ['advising_only', 'profile', 'status']);
});

test('a profile that is written now has the new text', async (t) => {
  assert.equal(conceptIn(await confirmed(t)).body.trim(), TEXT);
});

test("this repository's profile is confirmed and holds the template's text", async (t) => {
  const committed = conceptIn(REPOSITORY);
  // The confirmation alone: whether the project's files moved since then is drift, and another matter.
  assert.equal(readConfirmed(committed.frontmatter).ok, true);
  assert.equal(committed.body, conceptIn(await confirmed(t)).body);
});
