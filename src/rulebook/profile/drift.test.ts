// What Atlas says about a confirmed profile later (PROF-07): changed inputs, hand edits and re-confirmation. Every
// profile here is confirmed in a temporary copy of a fixture, with a made-up id.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRealRunner } from '../../command-runner/index.ts';
import type { ProjectFs } from '../../project-model/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import * as rulebook from '../index.ts';
import { contentHash } from './concept.ts';

const PROFILE = path.join(import.meta.dirname, '..', '..', 'project-model', '__fixtures__', 'profile');
const CONCEPT = 'okf/atlas/environment-profile.md';
const FIRST = Date.parse('2026-12-22T12:00:00.000Z');
const SECOND = Date.parse('2026-12-22T13:00:00.000Z');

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

function write(root: string, rel: string, text: string): void {
  const target = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

const textOf = (root: string): string => fs.readFileSync(path.join(root, ...CONCEPT.split('/')), 'utf8');
const statusOf = (root: string) => rulebook.readProfileStatus({ fs: diskFs(root), root: '' });

async function previewOf(root: string, edits: Record<string, unknown> = {}) {
  const preview = await rulebook.previewConfirm({ fs: diskFs(root), root: '', edits });
  assert.ok(preview.ok, 'the preview is made');
  return preview;
}

async function confirm(root: string, previewSha256: string, edits: Record<string, unknown> = {}, now = FIRST) {
  return rulebook.confirmProfile({
    fs: diskFs(root),
    writer: rulebook.createRepositoryWriter(root),
    root: '',
    edits,
    previewSha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => now },
    version: '0.0.0-test',
  });
}

/** Runs `body` on a copy of `core-like` whose profile is confirmed as proposed. */
async function confirmed(body: (root: string, temp: string) => Promise<void>): Promise<void> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-drift-')));
  try {
    const root = path.join(temp, 'repo');
    fs.cpSync(path.join(PROFILE, 'core-like'), root, { recursive: true });
    assert.equal((await confirm(root, (await previewOf(root)).sha256)).ok, true);
    await body(root, temp);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/** The concept as a person, or anything else, might rewrite it by hand. */
function edit(root: string, change: (frontmatter: Record<string, unknown>) => void): void {
  const concept = rulebook.parseConcept(textOf(root));
  assert.ok(!('error' in concept), 'the concept parses');
  change(concept.frontmatter);
  write(root, CONCEPT, rulebook.renderConcept(concept.frontmatter, concept.body, concept.source));
}

const unconfirmed = (reason: string) => ({ status: 'unconfirmed', advising_only: true, reason });

// ---------------------------------------------------------------------------------------------
// Changed inputs: the confirmed profile keeps applying.

test('changed input shows a difference and the confirmed profile still applies', async () => {
  await confirmed(async (root) => {
    const concept = textOf(root);
    write(root, '.nvmrc', '25\n');
    const status = await statusOf(root);
    assert.equal(status.status, 'changed');
    assert.equal(status.advising_only, false);
    assert.deepEqual(status.difference, [{ field: 'node_line', confirmed: '24', proposed: '25' }]);
    assert.equal(status.profile['deployment-targets'].node, '24.0.0');
    assert.equal(status.profile['node-line'], '24');
    assert.equal(textOf(root), concept, 'reading the status writes nothing');
  });
});

test('an installed typescript shows in the difference', async () => {
  await confirmed(async (root) => {
    write(root, 'node_modules/typescript/package.json', '{ "name": "typescript", "version": "6.0.3" }\n');
    const status = await statusOf(root);
    assert.equal(status.status, 'changed');
    assert.deepEqual(status.difference, [{ field: 'typescript', confirmed: null, proposed: '6.0.3' }]);
  });
});

test('an input file that changed without changing a field is changed with no difference', async () => {
  await confirmed(async (root) => {
    write(root, '.nvmrc', '# pinned\n24\n');
    const status = await statusOf(root);
    assert.equal(status.status, 'changed');
    assert.deepEqual(status.difference, []);
  });
});

test('a preview over a confirmed profile shows what confirming again would change', async () => {
  await confirmed(async (root) => {
    assert.deepEqual((await previewOf(root)).difference_from_confirmed, []);
    const edits = { rule_packs: ['business'] };
    const preview = await previewOf(root, edits);
    assert.deepEqual(preview.difference_from_confirmed, [{ field: 'rule_packs', confirmed: [], proposed: ['business'] }]);

    assert.equal((await confirm(root, preview.sha256, edits, SECOND)).ok, true);
    assert.deepEqual((await previewOf(root)).difference_from_confirmed, [{ field: 'rule_packs', confirmed: ['business'], proposed: [] }]);
    assert.deepEqual(await confirm(root, preview.sha256, edits, SECOND), { ok: false, code: 'not_permitted', reason: 'stale_preview' }, 'a preview is used once');
  });
});

// ---------------------------------------------------------------------------------------------
// A concept changed after its confirmation only advises.

test('edited concept counts as unconfirmed', async () => {
  const edits: ((frontmatter: Record<string, unknown>) => void)[] = [
    (fm) => ((fm['x-atlas-profile'] as { 'deployment-targets': unknown })['deployment-targets'] = { node: '18.0.0' }),
    (fm) => ((fm['x-atlas-profile'] as { 'rule-packs': string[] })['rule-packs'] = ['business']),
    (fm) => ((fm['x-atlas-confirmation'] as Record<string, string>)['inputs-sha256'] = 'f'.repeat(64)),
    (fm) => delete fm['x-atlas-confirmation'],
    (fm) => delete fm['x-atlas-profile'],
    (fm) => (fm['status'] = 'draft'),
  ];
  for (const change of edits) {
    await confirmed(async (root) => {
      edit(root, change);
      assert.deepEqual(await statusOf(root), unconfirmed('edited_after_confirmation'), change.toString());
    });
  }
});

test('a concept without a current human verification is unconfirmed', async () => {
  const edits: ((frontmatter: Record<string, unknown>) => void)[] = [
    (fm) => delete fm['verified'],
    (fm) => (fm['verified'] = []),
    (fm) => (fm['generated'] = { by: 'gsd-atlas/0.0.0-test', at: '2026-12-22T12:00:00.001Z' }),
    (fm) => delete fm['generated'],
    (fm) => (fm['verified'] = [{ by: 'process:ci', at: '2026-12-22T12:00:00.000Z' }]),
    (fm) => (fm['verified'] = [{ by: 'human:reviewer', at: 'yesterday' }]),
  ];
  for (const change of edits) {
    await confirmed(async (root) => {
      edit(root, change);
      assert.deepEqual(await statusOf(root), unconfirmed('no_current_human_verification'), change.toString());
    });
  }
});

test('a layout change is not an edit', async () => {
  await confirmed(async (root) => {
    write(root, CONCEPT, textOf(root).replaceAll('"', "'").replace('---\ntype:', '---\n# reviewed\ntype:').replace(/\n/g, '\r\n'));
    assert.equal((await statusOf(root)).status, 'confirmed');
  });
});

test('a concept that cannot be read is unreadable, never a throw', async () => {
  const files = [
    'not a concept\n',
    '---\ntype: [\n---\n',
    '---\ntype: Something Else\n---\n',
    // A structure that holds itself.
    '---\ntype: Environment Profile\ngenerated: { at: 2026-12-22T12:00:00Z }\nverified: [{ by: "human:reviewer", at: 2026-12-22T12:00:00Z }]\nstatus: stable\nx-atlas-profile: &p { self: *p }\nx-atlas-confirmation: { inputs-sha256: a, content-sha256: b }\n---\n',
  ];
  for (const text of files) {
    await confirmed(async (root) => {
      write(root, CONCEPT, text);
      assert.deepEqual(await statusOf(root), unconfirmed('unreadable'), text);
    });
  }
  // The recorded hash matches and the profile is not one.
  await confirmed(async (root) => {
    edit(root, (fm) => {
      fm['x-atlas-profile'] = { platforms: 'node' };
      fm['x-atlas-confirmation'] = { 'inputs-sha256': 'a', 'content-sha256': contentHash({ platforms: 'node' }, 'a') };
    });
    assert.deepEqual(await statusOf(root), unconfirmed('unreadable'));
  });
  await confirmed(async (root, temp) => {
    fs.renameSync(path.join(root, 'okf'), path.join(temp, 'elsewhere'));
    fs.symlinkSync(path.join(temp, 'elsewhere'), path.join(root, 'okf'), 'junction');
    assert.deepEqual(await statusOf(root), unconfirmed('unreadable'));
  });
});

// ---------------------------------------------------------------------------------------------
// Confirming again replaces what Atlas owns and keeps the rest.

test('confirming again keeps unknown keys, comments and the body', async () => {
  await confirmed(async (root) => {
    const body = '\nWhy this profile: the team runs Node 24.\n';
    write(root, CONCEPT, `${textOf(root).replace('---\ntype:', '---\n# owned by the team\nx-team-note: keep me\ntype:')}${body}`);
    write(root, '.nvmrc', '25\n');
    const before = textOf(root);
    const preview = await previewOf(root);
    assert.match(preview.concept_text, /x-team-note: keep me/);
    assert.equal((await confirm(root, preview.sha256, {}, SECOND)).ok, true);

    const after = textOf(root);
    assert.match(after, /^---\n# owned by the team\nx-team-note: keep me\ntype: Environment Profile\n/);
    assert.ok(after.endsWith(before.slice(before.lastIndexOf('\n---\n') + 5)), 'the body is kept as written');
    const concept = rulebook.parseConcept(after);
    assert.ok(!('error' in concept));
    assert.deepEqual(concept.frontmatter['verified'], [
      { by: 'human:reviewer', at: '2026-12-22T12:00:00.000Z' },
      { by: 'human:reviewer', at: '2026-12-22T13:00:00.000Z' },
    ]);
    assert.equal((await statusOf(root)).status, 'confirmed');
  });
});

test('confirming again does not overwrite a file it cannot read as a concept', async () => {
  await confirmed(async (root) => {
    const sha256 = (await previewOf(root)).sha256;
    write(root, CONCEPT, 'notes a person wrote\n');
    const refusal = { ok: false, code: 'bad_request', reason: 'existing_unreadable' };
    assert.deepEqual(await rulebook.previewConfirm({ fs: diskFs(root), root: '', edits: {} }), refusal);
    assert.deepEqual(await confirm(root, sha256), refusal);
    assert.equal(textOf(root), 'notes a person wrote\n');
  });
});
