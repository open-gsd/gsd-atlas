import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createRealRunner } from '../command-runner/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import * as projectModel from './index.ts';
import type { ProjectFs } from './index.ts';

// ---------------------------------------------------------------------------------------------
// Helpers: the fixtures are read from disk through the confined reader the Host uses.

const PROFILE = path.join(import.meta.dirname, '__fixtures__', 'profile');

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

// ---------------------------------------------------------------------------------------------
// The tracer: every profile input of a repository shaped like gsd-core, with its evidence.

test('core-like inputs with evidence', async () => {
  const root = path.join(PROFILE, 'core-like');
  const before = listing(root);
  assert.equal(typeof projectModel.readPackageFacts, 'function', 'project-model exports readPackageFacts');
  const facts = await projectModel.readPackageFacts(diskFs(root), '');

  const manifest = { file: 'package.json', fileSha256: sha256Of(root, 'package.json') };
  assert.deepEqual(facts.engines, {
    node: { ...manifest, key: 'engines.node', raw: '>=24.0.0' },
    npm: { ...manifest, key: 'engines.npm', raw: '>=10.0.0' },
  });
  assert.deepEqual(facts.declared, {
    typescript: { ...manifest, key: 'devDependencies.typescript', raw: '^6.0.3' },
    typesNode: { ...manifest, key: 'devDependencies.@types/node', raw: '^22.19.19' },
  });
  assert.deepEqual(facts.installed, {}, 'declared and not installed');
  assert.deepEqual(facts.nvmrc, { file: '.nvmrc', key: '', raw: '24', fileSha256: sha256Of(root, '.nvmrc') });
  assert.deepEqual(facts.notes, []);

  assert.deepEqual(await projectModel.readPackageFacts(diskFs(root), ''), facts, 'reading twice gives the same facts');
  assert.deepEqual(listing(root), before, 'reading writes nothing');
});

test('core-like tsconfig chain: target and lib name the config that set them', async () => {
  const root = path.join(PROFILE, 'core-like');
  const before = listing(root);
  const reader = diskFs(root);
  const description = await projectModel.createTypeScriptProjectModel(reader).describe({ overlayPaths: [], fs: reader });
  const config = description.configs.find((c) => c.path === 'tsconfig.json');
  assert.deepEqual(config?.chain, ['tsconfig.json', 'tsconfig.build.json']);
  assert.equal(config?.target, 'ES2022');
  assert.equal(config?.targetFrom, 'tsconfig.build.json');
  assert.deepEqual(config?.lib, ['ES2022', 'ES2025.RegExp']);
  assert.equal(config?.libFrom, 'tsconfig.build.json');
  assert.deepEqual(listing(root), before, 'reading writes nothing');
});
