// Written for the rulings `Q7.path`, `Q7.type` and `Q7.human_id = typed` (plan 04-19 Task 1, D-02 in 04-CONTEXT.md).
// Every confirmed profile here is written into a temporary copy of a fixture. The ids are made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRealRunner } from '../../command-runner/index.ts';
import type { ProjectFs } from '../../project-model/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import * as rulebook from '../index.ts';

// ---------------------------------------------------------------------------------------------
// Helpers: reads go through the confined reader the Host uses.

const PROFILE = path.join(import.meta.dirname, '..', '..', 'project-model', '__fixtures__', 'profile');
const CONCEPT = 'okf/atlas/environment-profile.md';
const NOW = Date.parse('2026-12-22T12:00:00.000Z');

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

/** Every path under `dir`, sorted. */
const listing = (dir: string): string[] =>
  fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((p) => p.split(path.sep).join('/')).sort();

async function inCopy(body: (root: string, temp: string) => Promise<void>): Promise<void> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-confirm-')));
  try {
    const root = path.join(temp, 'repo');
    fs.cpSync(path.join(PROFILE, 'core-like'), root, { recursive: true });
    await body(root, temp);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const depsFor = (root: string) => ({ fs: diskFs(root), writer: rulebook.createRepositoryWriter(root), root: '' });

async function previewOf(root: string, edits: Record<string, unknown> = {}) {
  assert.equal(typeof rulebook.previewConfirm, 'function', 'rulebook exports previewConfirm');
  const preview = await rulebook.previewConfirm({ fs: diskFs(root), root: '', edits });
  assert.ok(preview.ok, 'the preview is made');
  return preview;
}

async function confirm(root: string, over: Partial<Parameters<typeof rulebook.confirmProfile>[0]> = {}) {
  const preview = over.previewSha256 === undefined ? (await previewOf(root)).sha256 : over.previewSha256;
  return rulebook.confirmProfile({
    ...depsFor(root),
    edits: {},
    previewSha256: preview,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => NOW },
    version: '0.0.0-test',
    ...over,
  });
}

function conceptOf(root: string) {
  const concept = rulebook.parseConcept(fs.readFileSync(path.join(root, ...CONCEPT.split('/')), 'utf8'));
  assert.ok(!('error' in concept), 'the concept parses');
  return concept;
}

const statusOf = (root: string) => rulebook.readProfileStatus({ fs: diskFs(root), root: '' });

// ---------------------------------------------------------------------------------------------
// The tracer: preview, confirm, read back.

test('person confirms the proposal and the status reads confirmed', async () => {
  await inCopy(async (root) => {
    assert.equal(typeof rulebook.readProfileStatus, 'function', 'rulebook exports readProfileStatus');
    assert.deepEqual(await statusOf(root), { status: 'unconfirmed', advising_only: true, reason: 'no_concept' });

    const before = listing(root);
    const preview = await previewOf(root);
    assert.match(preview.sha256, /^[0-9a-f]{64}$/);
    assert.match(preview.concept_text, /^---\ntype: Environment Profile\n/);
    assert.deepEqual(preview.difference_from_confirmed, []);
    assert.equal((await previewOf(root)).sha256, preview.sha256, 'the same inputs give the same preview');
    assert.deepEqual(listing(root), before, 'a preview writes nothing');

    const result = await confirm(root, { previewSha256: preview.sha256 });
    assert.deepEqual(result, { ok: true, path: CONCEPT });
    assert.equal(rulebook.PROFILE_CONCEPT_PATH, CONCEPT);
    assert.equal(rulebook.PROFILE_CONCEPT_TYPE, 'Environment Profile');
    assert.deepEqual(listing(root), [...before, 'okf', 'okf/atlas', CONCEPT].sort(), 'only the concept is new');

    const { frontmatter } = conceptOf(root);
    assert.equal(frontmatter['type'], 'Environment Profile');
    assert.equal(typeof frontmatter['title'], 'string');
    assert.equal(frontmatter['status'], 'stable');
    assert.deepEqual(frontmatter['generated'], { by: 'gsd-atlas/0.0.0-test', at: '2026-12-22T12:00:00.000Z' });
    assert.deepEqual(frontmatter['verified'], [{ by: 'human:reviewer', at: '2026-12-22T12:00:00.000Z' }]);
    const profile = frontmatter['x-atlas-profile'] as Record<string, unknown>;
    assert.deepEqual(profile['platforms'], ['node']);
    assert.deepEqual(profile['deployment-targets'], { node: '24.0.0' });
    assert.deepEqual(profile['language-levels'], {
      typescript: { declared: '^6.0.3', installed: null, target: 'ES2022', lib: ['ES2022', 'ES2025.RegExp'] },
    });
    assert.deepEqual(profile['rule-packs'], []);
    assert.ok((profile['evidence'] as { key: string; raw: string }[]).some((e) => e.key === 'engines.node' && e.raw === '>=24.0.0'));

    const status = await statusOf(root);
    assert.equal(status.status, 'confirmed');
    assert.equal(status.advising_only, false);
  });
});

test('the writer refuses a folder that leads out of the repository', async () => {
  await inCopy(async (root, temp) => {
    assert.equal(typeof rulebook.createRepositoryWriter, 'function', 'rulebook exports createRepositoryWriter');
    const outside = path.join(temp, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, 'okf'), 'junction');
    const writer = rulebook.createRepositoryWriter(root);

    assert.equal(await writer.writeText(CONCEPT, 'text'), 'refused');
    assert.equal(await writer.writeText('../escaped.md', 'text'), 'refused');
    assert.equal(await writer.writeText(path.join(temp, 'absolute.md'), 'text'), 'refused');
    assert.deepEqual(listing(outside), []);
    assert.deepEqual(listing(temp).filter((p) => !p.startsWith('repo/')), ['outside', 'repo']);
  });
});

test('the writer replaces a file whole and leaves no temporary file', async () => {
  await inCopy(async (root) => {
    assert.equal(typeof rulebook.createRepositoryWriter, 'function', 'rulebook exports createRepositoryWriter');
    const writer = rulebook.createRepositoryWriter(root);
    assert.equal(await writer.writeText(CONCEPT, 'first'), 'written');
    assert.equal(await writer.writeText(CONCEPT, 'second'), 'written');
    assert.equal(fs.readFileSync(path.join(root, ...CONCEPT.split('/')), 'utf8'), 'second');
    assert.deepEqual(listing(path.join(root, 'okf')), ['atlas', 'atlas/environment-profile.md']);

    fs.rmSync(path.join(root, ...CONCEPT.split('/')));
    fs.mkdirSync(path.join(root, ...CONCEPT.split('/')));
    assert.equal(await writer.writeText(CONCEPT, 'third'), 'failed');
    assert.deepEqual(listing(path.join(root, 'okf')), ['atlas', 'atlas/environment-profile.md']);
  });
});
