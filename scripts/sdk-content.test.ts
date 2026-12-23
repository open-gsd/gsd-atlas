import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { findSdkContent, LARGE_JSON_ALLOWED, LARGE_JSON_LIMIT, type ContentFile } from './sdk-content.ts';

// SDK-07: nothing fetched or built from a vendor's SDK is committed. Every example below is invented.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function entry(file: string, content: string | Buffer = '', size?: number): ContentFile {
  const bytes = Buffer.from(content);
  return { path: file, size: size ?? bytes.length, read: () => bytes };
}

const found = (...files: ContentFile[]): string[] => findSdkContent(files).map((hit) => `${hit.reason} ${hit.path}`);

const INVENTED_HEADER = '// Type definitions for invented-widgets 9.9\n// Project: https://example.invalid/invented-widgets\n';

// The shape of a Node API document, with an invented module, method and sentence.
const INVENTED_API_DOCUMENT = {
  modules: [{ name: 'frobnicator', methods: [{ name: 'frob', stability: 1, stabilityText: 'Invented words about frob.' }] }],
};

const SQLITE_BYTES = Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(84)]);

test('a TypeScript library file is refused by its name', () => {
  assert.deepEqual(
    found(entry('lib.example.d.ts'), entry('vendored/lib.example.es9999.d.ts'), entry('lib.d.ts')),
    ['typescript_lib lib.example.d.ts', 'typescript_lib vendored/lib.example.es9999.d.ts', 'typescript_lib lib.d.ts'],
  );
});

test('a declaration file under an @types folder is refused', () => {
  assert.deepEqual(
    found(
      entry('vendor/@types/invented-widgets/index.d.ts', 'export declare const frob: number;\n'),
      entry('@types/invented-widgets/extra.d.mts'),
    ),
    ['types_package vendor/@types/invented-widgets/index.d.ts', 'types_package @types/invented-widgets/extra.d.mts'],
  );
});

test('a declaration file with a type definition header is refused', () => {
  assert.deepEqual(
    found(
      entry('typings/widgets.d.ts', `${INVENTED_HEADER}export declare function frob(): void;\n`),
      entry('typings/marked.d.ts', `\uFEFF${INVENTED_HEADER.replace(/\n/g, '\r\n')}`),
    ),
    ['types_package typings/widgets.d.ts', 'types_package typings/marked.d.ts'],
  );
});

test('a Node API document is refused by its shape, whatever its name or size', () => {
  const text = JSON.stringify(INVENTED_API_DOCUMENT);
  assert.deepEqual(
    found(entry('data/all.json', text), entry('notes/renamed.txt', `\uFEFF${JSON.stringify([INVENTED_API_DOCUMENT])}`)),
    ['node_api_document data/all.json', 'node_api_document notes/renamed.txt'],
  );
});

test('a database is refused by its signature, whatever its extension', () => {
  assert.deepEqual(found(entry('data/catalog.db', SQLITE_BYTES), entry('images/logo.png', SQLITE_BYTES)), [
    'database data/catalog.db',
    'database images/logo.png',
  ]);
});

test('a large JSON file is refused unless it is on the named list', () => {
  assert.equal(LARGE_JSON_LIMIT, 256 * 1024);
  assert.deepEqual(found(entry('data/big.json', '{}', LARGE_JSON_LIMIT + 1)), ['large_json data/big.json']);
  assert.deepEqual(found(entry('data/edge.json', '{}', LARGE_JSON_LIMIT)), []);
  assert.deepEqual(found(entry('data/big.txt', '{}', LARGE_JSON_LIMIT + 1)), []);
  const [listed] = LARGE_JSON_ALLOWED;
  assert.ok(listed !== undefined, 'the named list holds the large JSON files tracked today');
  assert.deepEqual(found(entry(listed.path, '{}', LARGE_JSON_LIMIT + 1)), []);
  assert.deepEqual(found(entry(`copy/${listed.path}`, '{}', LARGE_JSON_LIMIT + 1)), [`large_json copy/${listed.path}`]);
  // The list spares a file from the size limit only, never from what it is.
  assert.deepEqual(found(entry(listed.path, JSON.stringify(INVENTED_API_DOCUMENT))), [`node_api_document ${listed.path}`]);
});

test("Atlas's own wording is accepted", () => {
  assert.deepEqual(
    found(
      entry('dist/sdk/index.d.ts', 'export declare function readFacts(version: string): readonly string[];\n'),
      entry('src/sqlite/shim.d.ts', "declare module 'invented-driver' {}\n"),
      entry('src/rulebook/families.ts', "export const title = 'Use of an experimental Node API';\n"),
      entry('src/sdk/node-data.ts', 'export interface Item { stabilityText?: string }\n'),
      entry('src/sdk/library.ts', '// Reads the TypeScript library files on this machine.\n'),
      entry('src/sdk/facts.json', '{"title":"Deprecated TypeScript API","stability":0,"note":"stabilityText"}'),
      entry('src/sdk/broken.json', '{"stabilityText":'),
      entry('docs/note.md', 'The `stabilityText` field, and "SQLite format 3".\n'),
      entry('empty.ts'),
      entry('empty.d.ts'),
    ),
    [],
  );
});

test('each allowed large JSON file is one exact tracked path, above the limit, with a reason', () => {
  const tracked = new Map(trackedFiles().map((file) => [file.path, file.size]));
  for (const { path: file, reason } of LARGE_JSON_ALLOWED) {
    assert.ok((tracked.get(file) ?? 0) > LARGE_JSON_LIMIT, `${file} is not a tracked file above the limit`);
    assert.notEqual(reason.trim(), '', `${file} has no reason`);
  }
});

function trackedFiles(): ContentFile[] {
  const listed = spawnSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  assert.equal(listed.status, 0, `git ls-files failed: ${listed.stderr}`);
  return listed.stdout
    .split('\0')
    .filter((file) => file !== '')
    .map((file) => {
      const full = path.join(root, file);
      // A symbolic link, a submodule or a file removed from the working tree has no bytes here; its name still counts.
      const stat = lstatSync(full, { throwIfNoEntry: false });
      const regular = stat?.isFile() === true;
      return { path: file, size: regular ? stat.size : 0, read: () => (regular ? readFileSync(full) : Buffer.alloc(0)) };
    });
}

test('tracked files hold no SDK content', () => {
  const files = trackedFiles();
  assert.ok(files.length > 0, 'git lists no tracked file');
  assert.deepEqual(findSdkContent(files), []);
});
