import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../test-kit/index.ts';
import { loadBundle } from './load.ts';
import type { Bundle, BundleAdapter } from './load.ts';
import { createFolderReader, createTextsReader } from './reader.ts';
import type { BundleReader } from './reader.ts';

const file = (frontmatter: string, body = ''): string => `---\n${frontmatter}---\n${body}`;

const rule = (title = 'Use the project logger', more = ''): string => file(`type: Governed Rule\ntitle: ${title}\n${more}`);
const exception = file('type: Rule Exception\nx-atlas-exception:\n  rule: logger\n  api: node:widgets#frobnicate\n', 'Kept until the rewrite.\n');
const lowering = file('type: Rule Lowering\nx-atlas-lowering:\n  rule: atlas/deprecated-api\n', 'Too much at once.\n');
const checklist = file('type: Checklist\ntitle: Before a release\n');
const decision = file('type: Decision\ntitle: A decision\n');

const texts = (files: Readonly<Record<string, string>>): BundleReader => createTextsReader(new Map(Object.entries(files)));

const load = (files: Readonly<Record<string, string>>, adapter: BundleAdapter = 'repository', root = adapter === 'repository' ? 'okf' : ''): Promise<Bundle> =>
  loadBundle({ reader: texts(files), adapter, root });

const EMPTY: Bundle = { rules: [], exceptions: [], lowerings: [], checklists: [], drafts: [], unreadable: [], ignored_keys: [], other_okf: 0 };

const ids = (concepts: readonly { readonly id: string }[]): string[] => concepts.map((concept) => concept.id);

test("the repository's files load by folder, and by type elsewhere under the OKF folder", async () => {
  const bundle = await load({
    'okf/atlas/rules/logger.md': rule(),
    'okf/atlas/rules/web/fetch.md': rule(),
    'okf/atlas/exceptions/legacy.md': exception,
    'okf/atlas/lowered/deprecated.md': lowering,
    'okf/atlas/checklists/release.md': checklist,
    'okf/team/naming.md': rule(),
    'okf/team/allow.md': exception,
    'okf/decisions/one.md': decision,
    'docs/not-in-the-bundle.md': rule(),
    'okf/atlas/rules/notes.txt': 'not a concept',
  });

  assert.deepEqual(ids(bundle.rules), ['logger', 'team/naming', 'web/fetch']);
  assert.deepEqual(ids(bundle.exceptions), ['legacy', 'team/allow']);
  assert.deepEqual(ids(bundle.lowerings), ['deprecated']);
  assert.deepEqual(ids(bundle.checklists), ['release']);
  assert.deepEqual(bundle.unreadable, []);
  assert.deepEqual(bundle.drafts, []);
  assert.equal(bundle.other_okf, 1);

  const [logger] = bundle.rules;
  assert.equal(logger?.path, 'okf/atlas/rules/logger.md');
  assert.equal(logger?.scope, 'repository');
  assert.equal(logger?.class, 'authored');
  assert.equal(logger?.text, rule());
  assert.equal(logger?.title, 'Use the project logger');
});

test('a reader of the OKF folder itself takes an empty root', async () => {
  const bundle = await load({ 'atlas/rules/logger.md': rule(), 'team/naming.md': rule() }, 'repository', '');
  assert.deepEqual(ids(bundle.rules), ['logger', 'team/naming']);
  assert.equal(bundle.rules[0]?.path, 'atlas/rules/logger.md');
});

test('index.md, log.md and dot names are left out', async () => {
  const bundle = await load({
    'okf/index.md': '# Index\n',
    'okf/log.md': '# Log\n',
    'okf/atlas/rules/index.md': '# Index\n',
    'okf/atlas/rules/web/log.md': '# Log\n',
    'okf/.cache/rule.md': rule(),
    'okf/atlas/rules/.draft.md': rule(),
  });
  assert.deepEqual(bundle, EMPTY);
});

test('an unreadable file is named and counted', async () => {
  const bundle = await load({
    'okf/atlas/rules/another-type.md': exception,
    'okf/atlas/rules/no-type.md': file('title: No type\n'),
    'okf/atlas/rules/bad-yaml.md': file('type: [\n'),
    'okf/atlas/rules/no-frontmatter.md': 'Only a body.\n',
    'okf/atlas/rules/unknown-check.md': rule('Unknown', 'x-atlas-check:\n  kind: banned_word\n'),
    'okf/atlas/rules/Use_Logger.md': rule(),
    'okf/atlas/rules/upper.MD': rule(),
    'okf/atlas/exceptions/large.md': `${exception}${'a'.repeat(300_000)}`,
    'okf/atlas/lowered/no-reason.md': file('type: Rule Lowering\nx-atlas-lowering:\n  rule: atlas/deprecated-api\n'),
    'okf/atlas/checklists/a-rule.md': rule(),
    'okf/atlas/rules/good.md': rule(),
  });

  assert.deepEqual(ids(bundle.rules), ['good']);
  assert.deepEqual(bundle.unreadable, [
    { path: 'okf/atlas/checklists/a-rule.md', problem: 'wrong_type' },
    { path: 'okf/atlas/exceptions/large.md', problem: 'refused' },
    { path: 'okf/atlas/lowered/no-reason.md', problem: 'missing_field', field: 'reason' },
    { path: 'okf/atlas/rules/Use_Logger.md', problem: 'invalid_value', field: 'id' },
    { path: 'okf/atlas/rules/another-type.md', problem: 'wrong_type' },
    { path: 'okf/atlas/rules/bad-yaml.md', problem: 'invalid_yaml' },
    { path: 'okf/atlas/rules/no-frontmatter.md', problem: 'no_frontmatter' },
    { path: 'okf/atlas/rules/no-type.md', problem: 'wrong_type' },
    { path: 'okf/atlas/rules/unknown-check.md', problem: 'unknown_check', field: 'kind' },
    { path: 'okf/atlas/rules/upper.MD', problem: 'invalid_value', field: 'id' },
  ]);
  assert.equal(bundle.other_okf, 0);
});

test('elsewhere under okf a broken file is named and another type is counted', async () => {
  const bundle = await load({
    'okf/notes/bad-yaml.md': file('type: [\n'),
    'okf/notes/plain.md': '# Notes\n',
    'okf/notes/no-type.md': file('title: No type\n'),
    'okf/notes/broken-rule.md': file('type: Governed Rule\n'),
    'okf/decisions/one.md': decision,
    'okf/profile.md': file('type: Environment Profile\n'),
    'okf/atlas/other/two.md': decision,
  });

  assert.deepEqual(bundle.unreadable, [
    { path: 'okf/notes/bad-yaml.md', problem: 'invalid_yaml' },
    { path: 'okf/notes/broken-rule.md', problem: 'missing_field', field: 'title' },
    { path: 'okf/notes/no-type.md', problem: 'missing_field', field: 'type' },
    { path: 'okf/notes/plain.md', problem: 'no_frontmatter' },
  ]);
  assert.equal(bundle.other_okf, 3);
});

test('drafts load apart from what they would change', async () => {
  const draft = rule('A draft', 'status: draft\n');
  const bundle = await load({
    'okf/atlas/rules/logger.md': rule(),
    'okf/atlas/drafts/rules/logger.md': draft,
    'okf/atlas/drafts/exceptions/logger.md': exception,
    'okf/atlas/drafts/lowered/deprecated.md': lowering,
    'okf/atlas/drafts/checklists/release.md': checklist,
    'okf/atlas/drafts/loose.md': draft,
    'okf/atlas/drafts/rules/wrong.md': exception,
    'okf/atlas/drafts/note.md': decision,
  });

  assert.deepEqual(ids(bundle.rules), ['logger']);
  assert.deepEqual(bundle.exceptions, []);
  assert.deepEqual(bundle.lowerings, []);
  assert.deepEqual(bundle.checklists, []);
  assert.deepEqual(
    bundle.drafts.map(({ kind, id, path: at }) => [kind, id, at]),
    [
      ['checklist', 'release', 'okf/atlas/drafts/checklists/release.md'],
      ['exception', 'logger', 'okf/atlas/drafts/exceptions/logger.md'],
      ['rule', 'loose', 'okf/atlas/drafts/loose.md'],
      ['lowering', 'deprecated', 'okf/atlas/drafts/lowered/deprecated.md'],
      ['rule', 'logger', 'okf/atlas/drafts/rules/logger.md'],
    ],
  );
  assert.deepEqual(bundle.unreadable, [
    { path: 'okf/atlas/drafts/note.md', problem: 'wrong_type' },
    { path: 'okf/atlas/drafts/rules/wrong.md', problem: 'wrong_type' },
  ]);
  assert.equal(bundle.other_okf, 0);
});

test('a shared folder is read by type, in any layout', async () => {
  const bundle = await load(
    {
      'logger.md': rule(),
      'deep/er/naming.md': rule(),
      'atlas/rules/fetch.md': rule(),
      'atlas/lowered/deprecated.md': lowering,
      'allow.md': exception,
      'release.md': checklist,
      'decision.md': decision,
      'broken.md': 'Only a body.\n',
    },
    'shared',
  );

  assert.deepEqual(ids(bundle.rules), ['atlas/rules/fetch', 'deep/er/naming', 'logger']);
  assert.deepEqual(ids(bundle.exceptions), ['allow']);
  assert.deepEqual(ids(bundle.checklists), ['release']);
  assert.deepEqual(bundle.lowerings, []);
  assert.deepEqual(bundle.unreadable, [
    { path: 'atlas/lowered/deprecated.md', problem: 'wrong_type' },
    { path: 'broken.md', problem: 'no_frontmatter' },
  ]);
  assert.equal(bundle.other_okf, 1);
  assert.equal(bundle.rules[0]?.scope, 'shared');
});

test('a file cannot choose its class', async () => {
  const claims = 'x-atlas-derivation: exact-fact\nx-atlas-scope: shared\nclass: exact-fact\nscope: shared\npath: elsewhere.md\n';
  const bundle = await load({ 'okf/atlas/rules/logger.md': rule('Claims', claims) });

  const [logger] = bundle.rules;
  assert.equal(logger?.class, 'authored');
  assert.equal(logger?.scope, 'repository');
  assert.equal(logger?.path, 'okf/atlas/rules/logger.md');
  assert.deepEqual(bundle.ignored_keys, [
    { path: 'okf/atlas/rules/logger.md', key: 'x-atlas-derivation' },
    { path: 'okf/atlas/rules/logger.md', key: 'x-atlas-scope' },
  ]);
});

test("this repository's own OKF files all read", async () => {
  const okf = path.join(import.meta.dirname, '..', '..', '..', 'okf');
  const bundle = await loadBundle({ reader: createFolderReader(okf), adapter: 'repository', root: '' });
  assert.deepEqual(bundle.unreadable, []);
  assert.ok(bundle.other_okf > 0, 'the decision records are found');
});

test('one id in the repository and in the shared folder is two rules', async () => {
  const [mine, theirs] = await Promise.all([load({ 'okf/atlas/rules/logger.md': rule('Mine') }), load({ 'logger.md': rule('Theirs') }, 'shared')]);
  assert.deepEqual(
    [...mine.rules, ...theirs.rules].map((r) => [r.scope, r.id, r.title]),
    [
      ['repository', 'logger', 'Mine'],
      ['shared', 'logger', 'Theirs'],
    ],
  );
});

test('two files with one id: the one in the Atlas folder keeps it and the other is named', async () => {
  const bundle = await load({ 'okf/logger.md': rule('Outside'), 'okf/atlas/rules/logger.md': rule('Inside') });
  assert.deepEqual(
    bundle.rules.map((r) => r.title),
    ['Inside'],
  );
  assert.deepEqual(bundle.unreadable, [{ path: 'okf/logger.md', problem: 'duplicate_id', field: 'id' }]);
});

test('a missing or empty folder is an empty bundle, and a missing shared folder is a problem', async (t) => {
  const dir = makeTempDir();
  t.after(() => dir.cleanup());
  const gone = createFolderReader(path.join(dir.path, 'none'));

  assert.deepEqual(await loadBundle({ reader: gone, adapter: 'repository', root: '' }), EMPTY);
  assert.deepEqual(await loadBundle({ reader: createFolderReader(dir.path), adapter: 'shared', root: '' }), EMPTY);
  assert.deepEqual(await load({}), EMPTY);
  assert.deepEqual(await load({ 'docs/readme.md': '# Readme\n' }), EMPTY);
  assert.deepEqual(await loadBundle({ reader: gone, adapter: 'shared', root: '' }), { ...EMPTY, unreadable: [{ path: '.', problem: 'folder_missing' }] });
});

test('a listing that may be incomplete is reported', async () => {
  const reader: BundleReader = { ...texts({ 'okf/atlas/rules/logger.md': rule() }), list: async () => ({ paths: ['okf/atlas/rules/logger.md'], truncated: true }) };
  const bundle = await loadBundle({ reader, adapter: 'repository', root: 'okf' });
  assert.deepEqual(ids(bundle.rules), ['logger']);
  assert.deepEqual(bundle.unreadable, [{ path: 'okf', problem: 'folder_incomplete' }]);
});

test('a file that is gone when it is read is not there', async () => {
  const reader: BundleReader = { ...texts({}), list: async () => ({ paths: ['okf/atlas/rules/gone.md'], truncated: false }) };
  assert.deepEqual(await loadBundle({ reader, adapter: 'repository', root: 'okf' }), EMPTY);
});

test('the order of the listing does not matter, and each file is read once', async () => {
  const files = {
    'okf/atlas/rules/b.md': rule(),
    'okf/atlas/rules/a.md': rule(),
    'okf/atlas/rules/C.md': rule(),
    'okf/a.md': rule(),
    'okf/z.md': '# no frontmatter\n',
    'okf/B.md': '# no frontmatter\n',
  };
  const reads: string[] = [];
  const listed = (paths: string[]): BundleReader => {
    const inner = texts(files);
    return {
      list: async () => ({ paths, truncated: false }),
      readText: (at) => {
        reads.push(at);
        return inner.readText(at);
      },
    };
  };
  const forward = await loadBundle({ reader: listed(Object.keys(files)), adapter: 'repository', root: 'okf' });
  assert.deepEqual([...reads].sort(), Object.keys(files).sort());

  const backward = await loadBundle({ reader: listed([...Object.keys(files).reverse(), 'okf/a.md']), adapter: 'repository', root: 'okf' });
  assert.deepEqual(backward, forward);
  assert.deepEqual(ids(forward.rules), ['a', 'b']);
  assert.deepEqual(
    forward.unreadable.map((u) => u.path),
    ['okf/B.md', 'okf/a.md', 'okf/atlas/rules/C.md', 'okf/z.md'],
  );
});

test('loading again, or twice at once, gives equal results that share nothing', async () => {
  const reader = texts({ 'okf/atlas/rules/logger.md': rule(), 'okf/broken.md': 'no\n' });
  const [one, two] = await Promise.all([loadBundle({ reader, adapter: 'repository', root: 'okf' }), loadBundle({ reader, adapter: 'repository', root: 'okf' })]);
  assert.deepEqual(one, two);
  assert.notEqual(one.rules, two.rules);
  assert.notEqual(one.rules[0], two.rules[0]);
  assert.deepEqual(await loadBundle({ reader, adapter: 'repository', root: 'okf' }), one);
});

test('a repository file that registers a source of exact facts is refused by name', async () => {
  const source = file('type: SDK Source\ntitle: Invented facts\n');
  const files = { 'okf/sources/invented.md': source, 'okf/atlas/rules/invented.md': source };
  const bundle = await load(files);
  assert.deepEqual(bundle.unreadable, [
    { path: 'okf/atlas/rules/invented.md', problem: 'source_not_allowed' },
    { path: 'okf/sources/invented.md', problem: 'source_not_allowed' },
  ]);
  assert.equal(bundle.other_okf, 0);
  // The shared folder is the person's own, and Atlas reads no source from it either: it is another type of file there.
  assert.deepEqual((await load({ 'sources/invented.md': source }, 'shared')).unreadable, []);
});
