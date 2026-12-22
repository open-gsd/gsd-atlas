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
