import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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

// ---------------------------------------------------------------------------------------------
// Edge inputs: messy repositories give raw facts and notes, never guesses or throws.

/** Runs `body` on a copy of a fixture in a fresh temporary directory (real path), then removes it. */
async function inCopy(name: string, body: (root: string, temp: string) => Promise<void>): Promise<void> {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-facts-')));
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

const factsOf = (root: string, dir = '') => projectModel.readPackageFacts(diskFs(root), dir);

test('installed versions come from node_modules, each with its own evidence', async () => {
  await inCopy('installed', async (root) => {
    write(root, 'node_modules/typescript/package.json', '{ "name": "typescript", "version": "6.0.3" }\n');
    write(root, 'node_modules/@types/node/package.json', '{ "name": "@types/node", "version": "24.1.0" }\n');
    const facts = await factsOf(root);
    const installed = (file: string, version: string) => ({ file, key: 'version', raw: version, version, fileSha256: sha256Of(root, file) });
    assert.deepEqual(facts.installed, {
      typescript: installed('node_modules/typescript/package.json', '6.0.3'),
      typesNode: installed('node_modules/@types/node/package.json', '24.1.0'),
    });
    // The declared ranges stay as written, also where the installed version is outside its range.
    assert.equal(facts.declared.typescript?.raw, '^6.0.3');
    assert.equal(facts.declared.typesNode?.raw, '^22.19.19');
    assert.deepEqual(facts.notes, []);
  });
});

test('an .nvmrc alias is kept raw', async () => {
  const facts = await factsOf(path.join(PROFILE, 'nvmrc-alias'));
  assert.equal(facts.nvmrc?.raw, 'lts/*');
  assert.deepEqual(facts.notes, []);

  await inCopy('nvmrc-alias', async (root) => {
    write(root, '.nvmrc', '\uFEFF# the line the team builds on\r\n\r\n  lts/*  \r\n24\r\n');
    const commented = await factsOf(root);
    assert.equal(commented.nvmrc?.raw, 'lts/*', 'the first line that is not a comment, trimmed');
    assert.equal(commented.nvmrc?.fileSha256, sha256Of(root, '.nvmrc'), 'the hash is of the bytes, BOM and CRLF included');
    write(root, '.nvmrc', '# only a comment\n');
    assert.equal((await factsOf(root)).nvmrc, undefined);
  });
});

test('engines that are not a range are kept raw', async () => {
  const facts = await factsOf(path.join(PROFILE, 'bad-engines'));
  assert.equal(facts.engines.node?.raw, 'banana');
  assert.deepEqual(facts.notes, []);
});

test('no tsconfig: no target, lib or chain', async () => {
  const root = path.join(PROFILE, 'no-tsconfig');
  const reader = diskFs(root);
  const description = await projectModel.createTypeScriptProjectModel(reader).describe({ overlayPaths: [], fs: reader });
  assert.deepEqual(description.configs, [], 'so there is no target, lib or chain');
  assert.equal(description.configFiles.size, 0);
  assert.equal((await factsOf(root)).engines.node?.raw, '>=24.0.0');
});

test('unreadable package.json is a note, not a throw', async () => {
  const root = path.join(PROFILE, 'bad-json');
  await assert.doesNotReject(factsOf(root));
  const facts = await factsOf(root);
  assert.deepEqual(facts.notes, ['package_json_unreadable']);
  assert.deepEqual(facts.engines, {});
  assert.deepEqual(facts.declared, {});

  // The same for a file that is not an object, and for one the reader will not hand over.
  await inCopy('bad-json', async (copy) => {
    write(copy, 'package.json', '["engines"]\n');
    assert.deepEqual((await factsOf(copy)).notes, ['package_json_unreadable']);
  });
  const refusing = (kind: 'escape' | 'not_file' | 'too_large'): ProjectFs => ({
    readText: async () => ({ kind }),
    exists: async () => new Set<string>(),
  });
  for (const kind of ['escape', 'not_file', 'too_large'] as const) {
    const refused = await projectModel.readPackageFacts(refusing(kind), '');
    assert.deepEqual(refused.notes, ['package_json_unreadable', 'nvmrc_unreadable', 'typescript_install_unreadable', 'types_node_install_unreadable'], kind);
    assert.deepEqual(refused.installed, {});
  }
});

test('an installed version that is not a version is a note, not a fact', async () => {
  await inCopy('installed', async (root) => {
    write(root, 'node_modules/typescript/package.json', '{ "version": "latest" }\n');
    write(root, 'node_modules/@types/node/package.json', 'not json\n');
    const facts = await factsOf(root);
    assert.deepEqual(facts.installed, {});
    assert.deepEqual(facts.notes, ['typescript_install_unreadable', 'types_node_install_unreadable']);
  });
});

test('symlink outside the root is not followed', async (t) => {
  await inCopy('symlink-out', async (root, temp) => {
    write(temp, 'outside/typescript/package.json', '{ "version": "6.0.3" }\n');
    fs.mkdirSync(path.join(root, 'node_modules'));
    try {
      fs.symlinkSync(path.join(temp, 'outside', 'typescript'), path.join(root, 'node_modules', 'typescript'), 'dir');
    } catch {
      t.skip('this platform does not allow the symlink');
      return;
    }
    assert.ok(fs.existsSync(path.join(root, 'node_modules', 'typescript', 'package.json')), 'the link leads to a readable package');
    const facts = await factsOf(root);
    assert.equal(facts.installed.typescript, undefined);
    assert.deepEqual(facts.notes, ['typescript_install_unreadable'], 'not reported as merely not installed');
    assert.equal(facts.declared.typescript?.raw, '^6.0.3');
  });
});

test('a package below the repository root: repository-relative evidence and a hoisted install', async () => {
  await inCopy('installed', async (root) => {
    write(root, 'packages/a/package.json', '{ "engines": { "node": ">=24.0.0" }, "dependencies": { "typescript": "^6.0.3" } }\n');
    write(root, 'node_modules/typescript/package.json', '{ "version": "6.0.3" }\n');
    const facts = await factsOf(root, 'packages/a');
    assert.equal(facts.engines.node?.file, 'packages/a/package.json');
    assert.equal(facts.declared.typescript?.key, 'dependencies.typescript');
    assert.equal(facts.installed.typescript?.file, 'node_modules/typescript/package.json');
  });
});
