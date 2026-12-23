import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { makeTempDir } from '../../test-kit/index.ts';
import { CONCEPT_MAX_BYTES } from './concepts.ts';
import { BUNDLE_MAX_ENTRIES, BUNDLE_MAX_LEVELS, createFolderReader, createTextsReader } from './reader.ts';

const NO_LINKS = process.platform === 'win32' && 'making a symbolic link needs a privilege on Windows';

/** A temporary folder holding `files`, removed when the test ends. */
function folder(t: TestContext, files: Readonly<Record<string, string>> = {}): string {
  const dir = makeTempDir();
  t.after(() => dir.cleanup());
  for (const [name, text] of Object.entries(files)) write(dir.path, name, text);
  return dir.path;
}

function write(dir: string, name: string, text: string): void {
  const file = path.join(dir, ...name.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('a nested folder lists its files with slashes, sorted, without dot names', async (t) => {
  const dir = folder(t, {
    'z.md': 'z',
    'a/b/c.md': 'c',
    'a/B.md': 'B',
    'a-b.md': 'a-b',
    '.hidden.md': 'h',
    '.git/config': 'g',
    'a/.secret/x.md': 'x',
  });
  fs.mkdirSync(path.join(dir, 'empty'));

  assert.deepEqual(await createFolderReader(dir).list(), { paths: ['a-b.md', 'a/B.md', 'a/b/c.md', 'z.md'], truncated: false });
  assert.deepEqual(await createFolderReader(dir).readText('a/b/c.md'), { kind: 'ok', text: 'c' });
  assert.deepEqual(await createFolderReader(dir).readText('a/b/none.md'), { kind: 'missing' });
  assert.deepEqual(await createFolderReader(dir).readText('z.md/none.md'), { kind: 'missing' });
});

test('a byte order mark stays in the text', async (t) => {
  const dir = folder(t, { 'a.md': '\ufefftext' });
  assert.deepEqual(await createFolderReader(dir).readText('a.md'), { kind: 'ok', text: '\ufefftext' });
});

test('a link out of the folder is not followed', { skip: NO_LINKS }, async (t) => {
  const outside = folder(t, { 'secret.md': 'secret', 'deeper/more.md': 'more' });
  const dir = folder(t, { 'inside.md': 'inside', 'sub/kept.md': 'kept' });
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(dir, 'out-file.md'));
  fs.symlinkSync(outside, path.join(dir, 'out-folder'));
  fs.symlinkSync(path.join(dir, 'inside.md'), path.join(dir, 'in-file.md'));
  fs.symlinkSync(path.join(dir, 'sub'), path.join(dir, 'in-folder'));
  fs.symlinkSync(path.join(dir, 'nowhere.md'), path.join(dir, 'broken.md'));
  const reader = createFolderReader(dir);

  assert.deepEqual(await reader.list(), { paths: ['inside.md', 'sub/kept.md'], truncated: false });
  for (const link of ['out-file.md', 'out-folder', 'out-folder/secret.md', 'out-folder/deeper/more.md', 'in-file.md', 'in-folder', 'in-folder/kept.md', 'broken.md']) {
    assert.deepEqual(await reader.readText(link), { kind: 'refused' }, link);
  }
});

test('a folder that is itself named through a link is read', { skip: NO_LINKS }, async (t) => {
  const real = folder(t, { 'a.md': 'a' });
  const named = path.join(folder(t), 'named');
  fs.symlinkSync(real, named);

  assert.deepEqual(await createFolderReader(named).list(), { paths: ['a.md'], truncated: false });
  assert.deepEqual(await createFolderReader(named).readText('a.md'), { kind: 'ok', text: 'a' });
});

test('a path that is not a plain one below the folder is refused', async (t) => {
  const parent = folder(t, { 'secret.md': 'secret', 'rules/a.md': 'a', 'rules/.hidden.md': 'h' });
  const reader = createFolderReader(path.join(parent, 'rules'));

  for (const bad of ['../secret.md', 'x/../../secret.md', '..\\secret.md', path.join(parent, 'secret.md'), '/etc/hosts', 'C:\\secret.md', '', '.', './a.md', 'a.md/', '.hidden.md', 'a\0.md']) {
    assert.deepEqual(await reader.readText(bad), { kind: 'refused' }, JSON.stringify(bad));
  }
  assert.deepEqual(await reader.readText('a.md'), { kind: 'ok', text: 'a' });
});

test('something that is not a regular file is refused', async (t) => {
  const dir = folder(t, { 'sub/a.md': 'a' });
  assert.deepEqual(await createFolderReader(dir).readText('sub'), { kind: 'refused' });
});

test('a folder that is not there is missing', async (t) => {
  const dir = folder(t, { 'a.md': 'a' });
  for (const gone of [path.join(dir, 'none'), path.join(dir, 'a.md'), path.join(dir, 'a.md', 'below')]) {
    assert.deepEqual(await createFolderReader(gone).list(), { missing: true }, gone);
    assert.deepEqual(await createFolderReader(gone).readText('a.md'), { kind: 'missing' }, gone);
  }
  assert.deepEqual(await createFolderReader(folder(t)).list(), { paths: [], truncated: false });
});

test('more entries than the limit are reported as truncated', async (t) => {
  const dir = folder(t);
  for (let at = 0; at < BUNDLE_MAX_ENTRIES; at += 1) fs.writeFileSync(path.join(dir, `f${at}.md`), '');

  const full = await createFolderReader(dir).list();
  assert.ok('paths' in full);
  assert.equal(full.paths.length, BUNDLE_MAX_ENTRIES);
  assert.equal(full.truncated, false);

  fs.writeFileSync(path.join(dir, 'one-more.md'), '');
  const over = await createFolderReader(dir).list();
  assert.ok('paths' in over);
  assert.equal(over.paths.length, BUNDLE_MAX_ENTRIES);
  assert.equal(over.truncated, true);
});

test('more levels than the limit are reported as truncated', async (t) => {
  const deepest = `${'d/'.repeat(BUNDLE_MAX_LEVELS - 1)}a.md`;
  const dir = folder(t, { [deepest]: 'a' });
  assert.deepEqual(await createFolderReader(dir).list(), { paths: [deepest], truncated: false });

  write(dir, `${'d/'.repeat(BUNDLE_MAX_LEVELS)}b.md`, 'b');
  assert.deepEqual(await createFolderReader(dir).list(), { paths: [deepest], truncated: true });
});

test('a folder that cannot be opened makes the listing incomplete', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'permissions do not apply' }, async (t) => {
  const dir = folder(t, { 'a.md': 'a', 'closed/b.md': 'b' });
  fs.chmodSync(path.join(dir, 'closed'), 0o000);
  try {
    assert.deepEqual(await createFolderReader(dir).list(), { paths: ['a.md'], truncated: true });
  } finally {
    // Before the folder is removed: hooks of `t.after` run in the order they were added.
    fs.chmodSync(path.join(dir, 'closed'), 0o700);
  }
});

test('a file larger than a concept is refused', async (t) => {
  const dir = folder(t, { 'fits.md': 'a'.repeat(CONCEPT_MAX_BYTES), 'large.md': 'a'.repeat(CONCEPT_MAX_BYTES + 1) });
  const reader = createFolderReader(dir);

  const fits = await reader.readText('fits.md');
  assert.equal(fits.kind === 'ok' && fits.text.length, CONCEPT_MAX_BYTES);
  assert.deepEqual(await reader.readText('large.md'), { kind: 'refused' });
});

test('texts given in memory read as a folder does', async () => {
  const reader = createTextsReader(
    new Map([
      ['z.md', 'z'],
      ['a/b.md', 'b'],
      ['large.md', 'é'.repeat(CONCEPT_MAX_BYTES / 2 + 1)],
    ]),
  );

  assert.deepEqual(await reader.list(), { paths: ['a/b.md', 'large.md', 'z.md'], truncated: false });
  assert.deepEqual(await reader.readText('a/b.md'), { kind: 'ok', text: 'b' });
  assert.deepEqual(await reader.readText('none.md'), { kind: 'missing' });
  assert.deepEqual(await reader.readText('large.md'), { kind: 'refused' });
});
