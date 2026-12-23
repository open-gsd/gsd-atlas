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

/** Runs `body` on a copy of `core-like` whose profile is confirmed as proposed, or with `edits`. */
async function confirmed(body: (root: string, temp: string) => Promise<void>, edits: Record<string, unknown> = {}): Promise<void> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-drift-')));
  try {
    const root = path.join(temp, 'repo');
    fs.cpSync(path.join(PROFILE, 'core-like'), root, { recursive: true });
    assert.equal((await confirm(root, (await previewOf(root, edits)).sha256, edits)).ok, true);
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

// ---------------------------------------------------------------------------------------------
// A file that changed counts only when a value of the profile differs (D-27).

const DESCRIPTION = '"private": true,\n  "description": "a new description",';

/** Rewrites one part of a file of the copy; the part has to be there. */
function rewrite(root: string, rel: string, from: string, to: string): void {
  const target = path.join(root, ...rel.split('/'));
  const text = fs.readFileSync(target, 'utf8');
  assert.ok(text.includes(from), `${rel} holds ${from}`);
  write(root, rel, text.replace(from, () => to));
}

async function staysConfirmed(root: string, message: string): Promise<void> {
  assert.equal((await statusOf(root)).status, 'confirmed', message);
}

async function changedBy(root: string, difference: readonly unknown[], message?: string): Promise<void> {
  const concept = textOf(root);
  const status = await statusOf(root);
  assert.equal(status.status, 'changed', message);
  assert.deepEqual(status.difference, difference, message);
  assert.equal(textOf(root), concept, 'reading the status writes nothing');
}

const UNRELATED: readonly (readonly [string, (root: string) => void])[] = [
  ['a new description in package.json', (root) => rewrite(root, 'package.json', '"private": true,', DESCRIPTION)],
  ['a comment in .nvmrc', (root) => write(root, '.nvmrc', '# pinned\n24\n')],
  ['another spelling of the same engines floor', (root) => rewrite(root, 'package.json', '">=24.0.0"', '">=24"')],
  [
    'the same target in another config of the chain',
    (root) => {
      rewrite(root, 'tsconfig.build.json', '"target": "ES2022",', '');
      rewrite(root, 'tsconfig.json', '"extends": "./tsconfig.build.json"', '"extends": "./tsconfig.build.json",\n  "compilerOptions": { "target": "ES2022" }');
    },
  ],
];

for (const [name, change] of UNRELATED) {
  test(`${name} leaves the profile confirmed`, async () => {
    await confirmed(async (root) => {
      change(root);
      await staysConfirmed(root, name);
    });
  });
}

test('a new description leaves a profile confirmed with an edited value confirmed', async () => {
  await confirmed(
    async (root) => {
      await staysConfirmed(root, 'nothing changed');
      rewrite(root, 'package.json', '"private": true,', DESCRIPTION);
      await staysConfirmed(root, 'the description changed');
    },
    { node_floor: '22.0.0' },
  );
});

test('a source that moves to exactly the confirmed value is no change', async () => {
  await confirmed(
    async (root) => {
      rewrite(root, 'package.json', '">=24.0.0"', '">=26.0.0"');
      await staysConfirmed(root, 'engines now says what the person confirmed');
    },
    { node_floor: '26.0.0' },
  );
});

test('a new engines floor is a change', async () => {
  await confirmed(async (root) => {
    rewrite(root, 'package.json', '">=24.0.0"', '">=26.0.0"');
    await changedBy(root, [{ field: 'node_floor', confirmed: '24.0.0', proposed: '26.0.0' }]);
  });
});

test('a new engines floor over an edited value is a change from what the person confirmed', async () => {
  await confirmed(
    async (root) => {
      rewrite(root, 'package.json', '">=24.0.0"', '">=26.0.0"');
      await changedBy(root, [{ field: 'node_floor', confirmed: '22.0.0', proposed: '26.0.0' }]);
    },
    { node_floor: '22.0.0' },
  );
});

test('a removed target is a change', async () => {
  await confirmed(async (root) => {
    rewrite(root, 'tsconfig.build.json', '"target": "ES2022",', '');
    await changedBy(root, [{ field: 'ts_target', confirmed: 'ES2022', proposed: null }]);
  });
});

test('a changed lib is a change on its own', async () => {
  await confirmed(async (root) => {
    rewrite(root, 'tsconfig.build.json', '"ES2025.RegExp"', '"DOM"');
    await changedBy(root, [{ field: 'ts_lib', confirmed: ['ES2022', 'ES2025.RegExp'], proposed: ['ES2022', 'DOM'] }]);
  });
});

test('an installed @types/node is a change on its own', async () => {
  await confirmed(async (root) => {
    write(root, 'node_modules/@types/node/package.json', '{ "name": "@types/node", "version": "22.19.19" }\n');
    await changedBy(root, [{ field: 'types_node', confirmed: null, proposed: '22.19.19' }]);
  });
});

test('a new declared range is a change on its own', async () => {
  const ranges = [
    ['typescript_declared', '"typescript": "^6.0.3"', '"typescript": "^7.0.0"', '^6.0.3', '^7.0.0'],
    ['types_node_declared', '"@types/node": "^22.19.19"', '"@types/node": "^24.0.0"', '^22.19.19', '^24.0.0'],
  ] as const;
  for (const [field, from, to, before, after] of ranges) {
    await confirmed(async (root) => {
      rewrite(root, 'package.json', from, to);
      await changedBy(root, [{ field, confirmed: before, proposed: after }], field);
      assert.deepEqual((await previewOf(root)).difference_from_confirmed, [{ field, confirmed: before, proposed: after }], field);
    });
  }
});

test('the declared ranges are not for a person to set', async () => {
  await confirmed(async (root) => {
    for (const edits of [{ typescript_declared: '^6' }, { types_node_declared: '^24' }]) {
      const refusal = await rulebook.previewConfirm({ fs: diskFs(root), root: '', edits });
      assert.deepEqual(refusal, { ok: false, code: 'bad_request', reason: 'unknown_field' }, JSON.stringify(edits));
    }
  });
});

/** The concept that a build from before D-27 wrote for `core-like`, byte for byte. */
const EARLIER_CONCEPT = `---
type: Environment Profile
title: Environment profile
status: stable
generated:
  by: gsd-atlas/0.0.0-test
  at: 2026-12-22T12:00:00.000Z
verified:
  - by: human:reviewer
    at: 2026-12-22T12:00:00.000Z
x-atlas-profile:
  platforms:
    - node
  deployment-targets:
    node: 24.0.0
  node-line: "24"
  language-levels:
    typescript:
      declared: ^6.0.3
      installed: null
      target: ES2022
      lib:
        - ES2022
        - ES2025.RegExp
  types-node:
    declared: ^22.19.19
    installed: null
  rule-packs: []
  evidence:
    - field: node_floor
      file: package.json
      key: engines.node
      raw: ">=24.0.0"
      file-sha256: e43572df10bcd4be6e6282ad434f5aaa50ff5ebac9a9b18ef205408b0e5d7097
    - field: node_line
      file: .nvmrc
      key: ""
      raw: "24"
      file-sha256: 68ca3fba3b7e864770cb61aeb306d4bd4354b68ab4dd38450860c5d823e42a53
    - field: typescript
      file: package.json
      key: devDependencies.typescript
      raw: ^6.0.3
      file-sha256: e43572df10bcd4be6e6282ad434f5aaa50ff5ebac9a9b18ef205408b0e5d7097
    - field: types_node
      file: package.json
      key: devDependencies.@types/node
      raw: ^22.19.19
      file-sha256: e43572df10bcd4be6e6282ad434f5aaa50ff5ebac9a9b18ef205408b0e5d7097
    - field: ts_target
      file: tsconfig.build.json
      key: compilerOptions.target
      raw: ES2022
      file-sha256: f9fcd45e72cb34e347d06fa3ca7a42ac7a3e5a289f25f002d563b682522b441e
      chain:
        - tsconfig.json
        - tsconfig.build.json
    - field: ts_lib
      file: tsconfig.build.json
      key: compilerOptions.lib
      raw:
        - ES2022
        - ES2025.RegExp
      file-sha256: f9fcd45e72cb34e347d06fa3ca7a42ac7a3e5a289f25f002d563b682522b441e
      chain:
        - tsconfig.json
        - tsconfig.build.json
x-atlas-confirmation:
  inputs-sha256: a01dd5939dfadd65eede1311286e0eacd1648d890d19eaa14f458d6675b51d26
  content-sha256: 90414595d3682afaec30610e547f1b1b8a89385dd7d55f1e1bbaebfc856194f1
---

Environment profile for this repository, confirmed by a person. Atlas advises only until this concept is confirmed.
`;

test('a profile confirmed by an earlier build needs no new confirmation', async () => {
  await confirmed(async (root) => {
    write(root, CONCEPT, EARLIER_CONCEPT);
    await staysConfirmed(root, 'nothing changed');
    rewrite(root, 'package.json', '"private": true,', DESCRIPTION);
    await staysConfirmed(root, 'the description changed');
    assert.equal(textOf(root), EARLIER_CONCEPT, 'the concept is not rewritten');
    edit(root, (fm) => ((fm['x-atlas-profile'] as { 'node-line': string })['node-line'] = '22'));
    assert.deepEqual(await statusOf(root), unconfirmed('edited_after_confirmation'), 'a hand edit comes first');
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
