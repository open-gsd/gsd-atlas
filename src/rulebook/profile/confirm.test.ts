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

/** Confirms as a person at the CLI would: with the hash of a preview of the same edits, unless `over` says otherwise. */
async function confirm(root: string, over: Partial<Parameters<typeof rulebook.confirmProfile>[0]> = {}) {
  const preview = 'previewSha256' in over ? over.previewSha256 : (await previewOf(root, over.edits)).sha256;
  return rulebook.confirmProfile({
    ...depsFor(root),
    edits: {},
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => NOW },
    version: '0.0.0-test',
    ...over,
    previewSha256: preview,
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

test('the writer removes a file, and is content with one that is gone', async () => {
  await inCopy(async (root) => {
    const writer = rulebook.createRepositoryWriter(root);
    assert.equal(await writer.writeText('okf/atlas/drafts/rules/one.md', 'text'), 'written');
    assert.equal(await writer.remove('okf/atlas/drafts/rules/one.md'), 'removed');
    assert.equal(fs.existsSync(path.join(root, 'okf', 'atlas', 'drafts', 'rules', 'one.md')), false);

    const before = listing(root);
    assert.equal(await writer.remove('okf/atlas/drafts/rules/one.md'), 'removed');
    assert.equal(await writer.remove('none/at/all.md'), 'removed');
    assert.equal(await writer.remove('okf/atlas'), 'failed', 'a folder is not removed');
    assert.deepEqual(listing(root), before, 'nothing is made on the way');
  });
});

test('the writer removes nothing outside the repository', async () => {
  await inCopy(async (root, temp) => {
    const outside = path.join(temp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'kept.md'), 'kept');
    fs.symlinkSync(outside, path.join(root, 'away'), 'junction');
    const writer = rulebook.createRepositoryWriter(root);
    for (const file of ['away/kept.md', '../outside/kept.md', 'okf/../../outside/kept.md', path.join(outside, 'kept.md'), '', './package.json']) {
      assert.equal(await writer.remove(file), 'refused', file);
    }
    assert.equal(fs.readFileSync(path.join(outside, 'kept.md'), 'utf8'), 'kept');
    assert.equal(fs.existsSync(path.join(root, 'package.json')), true);
  });
});

// ---------------------------------------------------------------------------------------------
// Only a person, with the preview they were shown, and only the fields a person may change.

type Refusal = readonly ['not_permitted' | 'bad_request', string];

/** `attempt` is refused with this code and reason, and leaves the repository as it was. */
async function refused(root: string, attempt: () => Promise<unknown>, [code, reason]: Refusal): Promise<void> {
  const before = listing(root);
  assert.deepEqual(await attempt(), { ok: false, code, reason });
  assert.deepEqual(listing(root), before, 'a refusal writes nothing');
}

const profileIn = (root: string): Record<string, unknown> => conceptOf(root).frontmatter['x-atlas-profile'] as Record<string, unknown>;

test('agent origin is not_permitted', async () => {
  await inCopy(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    for (const origin of ['mcp', 'hook'] as const) {
      await refused(root, () => confirm(root, { origin, previewSha256: sha256 }), ['not_permitted', 'not_a_person']);
    }
    // The origin is checked before anything else the caller sent.
    await refused(root, () => confirm(root, { origin: 'mcp', previewSha256: sha256, edits: { nope: 1 }, humanId: 'a b' }), ['not_permitted', 'not_a_person']);
  });
});

test('a confirmation without a preview hash is not_permitted', async () => {
  await inCopy(async (root) => {
    for (const previewSha256 of [undefined, '']) {
      await refused(root, () => confirm(root, { previewSha256 }), ['not_permitted', 'no_preview']);
    }
  });
});

test('stale preview is not_permitted', async () => {
  await inCopy(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    fs.writeFileSync(path.join(root, '.nvmrc'), '26\n');
    await refused(root, () => confirm(root, { previewSha256: sha256 }), ['not_permitted', 'stale_preview']);
  });
});

test('a preview of other edits is not_permitted', async () => {
  await inCopy(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    await refused(root, () => confirm(root, { previewSha256: sha256, edits: { rule_packs: ['business'] } }), ['not_permitted', 'stale_preview']);
  });
});

test('a person confirms an edited node floor and the proposal stays as evidence', async () => {
  await inCopy(async (root) => {
    assert.equal((await confirm(root, { edits: { node_floor: '22.0.0' } })).ok, true);
    const profile = profileIn(root);
    assert.deepEqual(profile['deployment-targets'], { node: '22.0.0' });
    assert.ok((profile['evidence'] as { key: string; raw: string }[]).some((e) => e.key === 'engines.node' && e.raw === '>=24.0.0'));
    assert.equal((await statusOf(root)).status, 'confirmed');
  });
});

test('a person confirms edited rule packs, target and lib', async () => {
  await inCopy(async (root) => {
    const edits = { rule_packs: ['business'], ts_target: 'esnext', ts_lib: ['ES2024', 'DOM.Iterable'] };
    assert.equal((await confirm(root, { edits })).ok, true);
    const profile = profileIn(root);
    assert.deepEqual(profile['rule-packs'], ['business']);
    const { typescript } = profile['language-levels'] as { typescript: { target: string; lib: string[] } };
    assert.deepEqual([typescript.target, typescript.lib], ['esnext', ['ES2024', 'DOM.Iterable']]);
  });
});

test('the known targets are those of the tsconfig reference, in any case', async () => {
  await inCopy(async (root) => {
    for (const ts_target of ['ES6', 'es2015', 'ES2026', 'ESNext']) await previewOf(root, { ts_target });
  });
});

/** Each edit is refused by the preview and by the confirm. */
async function badEdits(reason: string, cases: readonly unknown[]): Promise<void> {
  await inCopy(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    for (const edits of cases) {
      const given = edits as Record<string, unknown>;
      await refused(root, () => confirm(root, { previewSha256: sha256, edits: given }), ['bad_request', reason]);
      await refused(root, () => rulebook.previewConfirm({ fs: diskFs(root), root: '', edits: given }), ['bad_request', reason]);
    }
  });
}

test('a target that is not a known value is bad_request', async () => {
  await badEdits('invalid_value', [{ ts_target: 'ES2099' }, { ts_target: 'es3' }, { ts_target: 7 }, { ts_target: '' }]);
});

test('an unknown field is bad_request', async () => {
  await badEdits('unknown_field', [{ unknown_field: 'x' }, { node_line: '22' }, { toString: 'x' }, JSON.parse('{"__proto__": 1}')]);
});

test('a value of the wrong shape is bad_request', async () => {
  await badEdits('invalid_value', [
    { node_floor: '22' },
    { node_floor: '>=22.0.0' },
    { node_floor: 'v22.0.0' },
    { node_floor: null },
    { ts_lib: 'ES2022' },
    { ts_lib: ['ES2022', '../dom'] },
    { rule_packs: 'business' },
    { rule_packs: ['two words'] },
    { rule_packs: Array<string>(33).fill('a') },
    null,
    ['node_floor'],
  ]);
});

test('a human id with a space or over 64 characters is bad_request', async () => {
  await inCopy(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    for (const humanId of ['two words', 'a'.repeat(65), '', 'person:example', 'reviewer\n']) {
      await refused(root, () => confirm(root, { previewSha256: sha256, humanId }), ['bad_request', 'invalid_human_id']);
    }
    assert.equal((await confirm(root, { previewSha256: sha256, humanId: 'a'.repeat(64) })).ok, true);
  });
});

test('the editable fields are the four a person may change', () => {
  assert.deepEqual(rulebook.PROFILE_EDITABLE_FIELDS, ['node_floor', 'ts_target', 'ts_lib', 'rule_packs']);
});
