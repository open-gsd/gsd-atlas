// Written for the ruling `Q7.floor = engines` (plan 04-19 Task 1, D-02 in 04-CONTEXT.md): `engines.node` sets the
// Node floor, and `.nvmrc` and `@types/node` are shown beside it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRealRunner } from '../../command-runner/index.ts';
import type { ProjectFs } from '../../project-model/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import * as rulebook from '../index.ts';

// ---------------------------------------------------------------------------------------------
// Helpers: the fixtures of plan 04-23 are read from disk through the confined reader the Host uses.

const PROFILE = path.join(import.meta.dirname, '..', '..', 'project-model', '__fixtures__', 'profile');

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

const sha256Of = (dir: string, file: string): string => createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex');

/** Every entry under `dir` with its modification time and size, in a fixed order. */
function listing(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => {
      const st = fs.lstatSync(path.join(dir, rel));
      return `${rel} ${String(st.mtimeMs)} ${String(st.size)}`;
    });
}

/** Runs `body` on a copy of a fixture in a fresh temporary directory (real path), then removes it. */
async function inCopy(name: string, body: (root: string, temp: string) => Promise<void>): Promise<void> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-profile-')));
  try {
    const root = path.join(temp, 'repo');
    fs.cpSync(path.join(PROFILE, name), root, { recursive: true });
    await body(root, temp);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function write(root: string, rel: string, text: string): void {
  const target = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

async function proposalOf(root: string, dir = '') {
  assert.equal(typeof rulebook.proposeProfile, 'function', 'rulebook exports proposeProfile');
  return rulebook.proposeProfile({ fs: diskFs(root), root: dir });
}

// ---------------------------------------------------------------------------------------------
// The tracer: a repository shaped like gsd-core.

test('core-like proposal with evidence per field', async () => {
  const root = path.join(PROFILE, 'core-like');
  const before = listing(root);
  const proposal = await proposalOf(root);

  const from = (file: string, key: string, raw: string) => ({ file, key, raw, fileSha256: sha256Of(root, file) });
  const compiler = (key: string, raw: string | string[]) => ({
    file: 'tsconfig.build.json',
    key,
    raw,
    fileSha256: sha256Of(root, 'tsconfig.build.json'),
    chain: ['tsconfig.json', 'tsconfig.build.json'],
  });

  assert.equal(proposal.kind, 'typescript');
  assert.equal(proposal.platform, 'node');
  assert.deepEqual(proposal.fields, {
    node_floor: { value: '24.0.0', state: 'known', evidence: [from('package.json', 'engines.node', '>=24.0.0')] },
    node_line: { value: '24', state: 'known', evidence: [from('.nvmrc', '', '24')] },
    typescript: { value: null, state: 'declared_not_installed', evidence: [from('package.json', 'devDependencies.typescript', '^6.0.3')] },
    types_node: { value: null, state: 'declared_not_installed', evidence: [from('package.json', 'devDependencies.@types/node', '^22.19.19')] },
    ts_target: { value: 'ES2022', state: 'known', evidence: [compiler('compilerOptions.target', 'ES2022')] },
    ts_lib: { value: ['ES2022', 'ES2025.RegExp'], state: 'known', evidence: [compiler('compilerOptions.lib', ['ES2022', 'ES2025.RegExp'])] },
    rule_packs: { value: [], state: 'known', evidence: [] },
  });
  assert.deepEqual(proposal.conflicts, [{ fields: ['types_node', 'node_floor'], reason: 'types_node_line_below_engines_floor' }]);
  assert.match(proposal.inputs_sha256, /^[0-9a-f]{64}$/);

  assert.deepEqual(await proposalOf(root), proposal, 'proposing twice gives the same proposal and the same hash');
  assert.deepEqual(listing(root), before, 'proposing writes nothing');
});

test('tsconfig evidence hashes the file as it is, not the normalised text', async () => {
  await inCopy('core-like', async (root) => {
    const lf = fs.readFileSync(path.join(root, 'tsconfig.build.json'), 'utf8');
    write(root, 'tsconfig.build.json', `\uFEFF${lf.replace(/\n/g, '\r\n')}`);
    const proposal = await proposalOf(root);
    assert.equal(proposal.fields.ts_target.evidence[0]?.fileSha256, sha256Of(root, 'tsconfig.build.json'));
    assert.equal(proposal.fields.ts_lib.evidence[0]?.fileSha256, sha256Of(root, 'tsconfig.build.json'));
  });
});

test('a changed input changes inputs_sha256', async () => {
  await inCopy('core-like', async (root) => {
    const first = await proposalOf(root);
    write(root, '.nvmrc', '26\n');
    const second = await proposalOf(root);
    assert.equal(second.fields.node_line.value, '26');
    assert.notEqual(second.inputs_sha256, first.inputs_sha256);
  });
});

test('a package below the repository root is read from its own directory', async () => {
  await inCopy('core-like', async (root) => {
    write(root, 'packages/a/package.json', '{ "engines": { "node": ">=26.0.0" } }\n');
    write(root, 'packages/a/tsconfig.json', '{ "compilerOptions": { "target": "ES2024" } }\n');
    const proposal = await proposalOf(root, 'packages/a');
    assert.equal(proposal.fields.node_floor.value, '26.0.0');
    assert.equal(proposal.fields.ts_target.value, 'ES2024', 'not the target of the root tsconfig');
    assert.equal(proposal.fields.ts_target.evidence[0]?.file, 'packages/a/tsconfig.json');
    assert.equal(proposal.fields.ts_lib.state, 'unknown');
  });
});

// ---------------------------------------------------------------------------------------------
// Messy repositories: a field is unknown or a note says why, never a guess and never a throw.

const install = (root: string, name: string, version: string): void => {
  write(root, `node_modules/${name}/package.json`, `${JSON.stringify({ name, version })}\n`);
};

test('installed typescript is known, with the declared range beside it', async () => {
  await inCopy('installed', async (root) => {
    install(root, 'typescript', '6.0.3');
    install(root, '@types/node', '22.19.20');
    const proposal = await proposalOf(root);
    const installedIn = (file: string, version: string) => ({ file, key: 'version', raw: version, fileSha256: sha256Of(root, file) });
    const declared = (key: string, raw: string) => ({ file: 'package.json', key, raw, fileSha256: sha256Of(root, 'package.json') });
    assert.deepEqual(proposal.fields.typescript, {
      value: '6.0.3',
      state: 'known',
      evidence: [installedIn('node_modules/typescript/package.json', '6.0.3'), declared('devDependencies.typescript', '^6.0.3')],
    });
    assert.deepEqual(proposal.fields.types_node, {
      value: '22.19.20',
      state: 'known',
      evidence: [installedIn('node_modules/@types/node/package.json', '22.19.20'), declared('devDependencies.@types/node', '^22.19.19')],
    });
    assert.deepEqual(proposal.conflicts, []);
    assert.deepEqual(proposal.notes, []);
  });
});

test('installed outside declared range', async () => {
  await inCopy('installed', async (root) => {
    install(root, 'typescript', '5.9.3');
    const proposal = await proposalOf(root);
    assert.equal(proposal.fields.typescript.value, '5.9.3', 'what is installed, not what is asked for');
    assert.deepEqual(proposal.conflicts, [{ fields: ['typescript'], reason: 'installed_outside_declared_range' }]);

    // A declaration that is not a version range says nothing about the installed version.
    for (const range of ['latest', 'workspace:*', 'npm:typescript@7.0.2']) {
      write(root, 'package.json', `${JSON.stringify({ devDependencies: { typescript: range } })}\n`);
      assert.deepEqual((await proposalOf(root)).conflicts, [], range);
    }
  });
});

test('the installed @types/node line is the one compared with the floor', async () => {
  await inCopy('core-like', async (root) => {
    install(root, '@types/node', '24.1.0');
    assert.deepEqual((await proposalOf(root)).conflicts, [{ fields: ['types_node'], reason: 'installed_outside_declared_range' }]);
    install(root, '@types/node', '22.19.20');
    assert.deepEqual((await proposalOf(root)).conflicts, [{ fields: ['types_node', 'node_floor'], reason: 'types_node_line_below_engines_floor' }]);
    // A version project-model accepts and `semver` does not is kept as stated, with no invented conflict.
    install(root, '@types/node', '024.1.0');
    const odd = await proposalOf(root);
    assert.equal(odd.fields.types_node.value, '024.1.0');
    assert.deepEqual(odd.conflicts, []);
  });
});

test('only a line wholly below the floor is a conflict', async () => {
  await inCopy('core-like', async (root) => {
    write(root, 'package.json', '{ "engines": { "node": ">=24.0.0" }, "devDependencies": { "@types/node": ">=22" } }\n');
    assert.deepEqual((await proposalOf(root)).conflicts, []);
    write(root, '.nvmrc', 'v22.19.0\n');
    assert.deepEqual((await proposalOf(root)).conflicts, [{ fields: ['node_line', 'node_floor'], reason: 'nvmrc_line_below_engines_floor' }]);
  });
});

test('nvmrc alias is unknown', async () => {
  await inCopy('nvmrc-alias', async (root) => {
    for (const alias of ['lts/*', 'node', 'lts/krypton']) {
      write(root, '.nvmrc', `${alias}\n`);
      const proposal = await proposalOf(root);
      assert.deepEqual(proposal.fields.node_line, {
        value: null,
        state: 'unknown',
        evidence: [{ file: '.nvmrc', key: '', raw: alias, fileSha256: sha256Of(root, '.nvmrc') }],
      });
      assert.deepEqual(proposal.fields.node_floor, { value: null, state: 'unknown', evidence: [] });
    }
  });
});

test('unparseable engines is unknown', async () => {
  await inCopy('bad-engines', async (root) => {
    // With an .nvmrc beside it: the floor still does not fall back to it.
    write(root, '.nvmrc', '24\n');
    const proposal = await proposalOf(root);
    assert.deepEqual(proposal.fields.node_floor, {
      value: null,
      state: 'unknown',
      evidence: [{ file: 'package.json', key: 'engines.node', raw: 'banana', fileSha256: sha256Of(root, 'package.json') }],
    });
    assert.equal(proposal.fields.node_line.value, '24');
    assert.deepEqual(proposal.conflicts, []);

    // A range that says nothing, or that no version satisfies, has no floor either.
    for (const range of ['', '>2.0.0 <1.0.0']) {
      write(root, 'package.json', `${JSON.stringify({ engines: { node: range } })}\n`);
      assert.equal((await proposalOf(root)).fields.node_floor.state, 'unknown', JSON.stringify(range));
    }
  });
});

test('no tsconfig: target and lib are unknown', async () => {
  const proposal = await proposalOf(path.join(PROFILE, 'no-tsconfig'));
  assert.deepEqual(proposal.fields.ts_target, { value: null, state: 'unknown', evidence: [] });
  assert.deepEqual(proposal.fields.ts_lib, { value: null, state: 'unknown', evidence: [] });
  assert.deepEqual(proposal.notes, []);
});

test('unreadable package.json gives unknown fields and a note', async () => {
  const root = path.join(PROFILE, 'bad-json');
  const proposal = await proposalOf(root);
  for (const name of ['node_floor', 'typescript', 'types_node'] as const) {
    assert.deepEqual(proposal.fields[name], { value: null, state: 'unknown', evidence: [] }, name);
  }
  assert.deepEqual(proposal.notes, ['package_json_unreadable']);
});

test('a tsconfig that cannot be read in full is a note', async () => {
  await inCopy('core-like', async (root) => {
    write(root, 'tsconfig.json', '{ not json\n');
    const broken = await proposalOf(root);
    assert.equal(broken.fields.ts_target.state, 'unknown');
    assert.deepEqual(broken.notes, ['tsconfig_unreadable']);

    // A base that is not installed, as in a fresh clone: what the config sets itself is still known.
    write(root, 'tsconfig.json', '{ "extends": "@tsconfig/node24/tsconfig.json", "compilerOptions": { "target": "ES2024" } }\n');
    const partial = await proposalOf(root);
    assert.equal(partial.fields.ts_target.value, 'ES2024');
    assert.equal(partial.fields.ts_lib.state, 'unknown');
    assert.deepEqual(partial.notes, ['tsconfig_extends_incomplete']);

    // A base that is there and broken.
    write(root, 'tsconfig.json', '{ "extends": "./tsconfig.build.json" }\n');
    write(root, 'tsconfig.build.json', '[]\n');
    assert.deepEqual((await proposalOf(root)).notes, ['tsconfig_extends_incomplete']);
  });
});

test('a link out of the repository leaves typescript declared and not installed', async (t) => {
  await inCopy('symlink-out', async (root, temp) => {
    write(temp, 'outside/typescript/package.json', '{ "version": "6.0.3" }\n');
    fs.mkdirSync(path.join(root, 'node_modules'));
    try {
      fs.symlinkSync(path.join(temp, 'outside', 'typescript'), path.join(root, 'node_modules', 'typescript'), 'dir');
    } catch {
      t.skip('this platform does not allow the symlink');
      return;
    }
    const proposal = await proposalOf(root);
    assert.equal(proposal.fields.typescript.state, 'declared_not_installed');
    assert.equal(proposal.fields.typescript.value, null);
    assert.deepEqual(proposal.notes, ['typescript_install_unreadable'], 'and the note says the install was not read');
  });
});
