/**
 * The file a described change would leave behind, for texts written for this test. A change that does not fit the file
 * is not worked out: the agent's own tool fails on it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { FileChangeInput } from '../guide/index.ts';
import { applyChange } from './changes.ts';
import type { AppliedChange } from './changes.ts';

type Edit = NonNullable<FileChangeInput['edits']>[number];
type Hunk = NonNullable<FileChangeInput['hunks']>[number];

const FILE = 'src/widgets.ts';
const edit = (old_text: string, new_text: string, replace_all?: boolean): Edit => ({ old_text, new_text, ...(replace_all === undefined ? {} : { replace_all }) });
const edited = (current: string | null, ...edits: Edit[]): AppliedChange => applyChange(current, { path: FILE, operation: 'edit', edits });
const patched = (current: string | null, ...hunks: Hunk[]): AppliedChange => applyChange(current, { path: FILE, operation: 'edit', hunks });
const hunk = (before: string[], after: string[], more: Partial<Hunk> = {}): Hunk => ({ before, after, ...more });

const gives = (after: string): AppliedChange => ({ ok: true, path: FILE, after });
const NO_MATCH: AppliedChange = { ok: false, reason: 'no_match' };
const AMBIGUOUS: AppliedChange = { ok: false, reason: 'ambiguous' };
const NOT_APPLICABLE: AppliedChange = { ok: false, reason: 'not_applicable' };

describe('edits', () => {
  it('one edit replaces its old text', () => {
    assert.deepEqual(edited('a = 1;\nb = 2;\n', edit('b = 2', 'b = 3')), gives('a = 1;\nb = 3;\n'));
    assert.deepEqual(edited('a = 1;\nb = 2;\n', edit('a = 1;\n', '')), gives('b = 2;\n'));
  });

  it('an old text that is not there is no match', () => {
    assert.deepEqual(edited('a = 1;\n', edit('b = 2', 'b = 3')), NO_MATCH);
    assert.deepEqual(edited('a = 1;\n', edit('b = 2', 'b = 3', true)), NO_MATCH);
  });

  it('an old text that occurs twice is ambiguous, unless all are replaced', () => {
    assert.deepEqual(edited('x\ny\nx\n', edit('x', 'z')), AMBIGUOUS);
    assert.deepEqual(edited('x\ny\nx\n', edit('x', 'z', true)), gives('z\ny\nz\n'));
  });

  it('edits apply in order', () => {
    assert.deepEqual(edited('one\n', edit('one', 'two'), edit('two', 'three')), gives('three\n'));
    assert.deepEqual(edited('one\n', edit('one', 'two'), edit('one', 'three')), NO_MATCH);
    assert.deepEqual(edited('one\n', edit('one', 'x x'), edit('x', 'y')), AMBIGUOUS);
  });

  it('takes replacement patterns in a new text as plain text', () => {
    const literal = "$& $1 $$ $` $'";
    assert.deepEqual(edited('a-b-c\n', edit('b', literal)), gives(`a-${literal}-c\n`));
    assert.deepEqual(edited('a b a\n', edit('a', literal, true)), gives(`${literal} b ${literal}\n`));
    assert.deepEqual(patched('a\n', hunk(['a'], [literal])), gives(`${literal}\n`));
  });
});

describe('the parts of a patch', () => {
  it('replaces the lines of each part, each searched after the one before', () => {
    const current = 'start\nx\nmiddle\nx\nend\n';
    assert.deepEqual(patched(current, hunk(['x'], ['first']), hunk(['x'], ['second'])), gives('start\nfirst\nmiddle\nsecond\nend\n'));
    assert.deepEqual(patched(current, hunk(['end'], ['END']), hunk(['start'], ['START'])), NO_MATCH);
  });

  it('starts after the line that says where the part is', () => {
    const current = 'function a\n  x\nfunction b\n  x\n';
    assert.deepEqual(patched(current, hunk(['  x'], ['  y'], { context: 'function b' })), gives('function a\n  x\nfunction b\n  y\n'));
    assert.deepEqual(patched(current, hunk(['  x'], ['  y'], { context: 'function c' })), NO_MATCH);
  });

  it('matches exactly first, then ignoring white space at the end, then at both ends', () => {
    assert.deepEqual(patched('  a \na  \na\n', hunk(['a'], ['z'])), gives('  a \na  \nz\n'));
    assert.deepEqual(patched('  a \na  \n', hunk(['a'], ['z'])), gives('  a \nz\n'));
    assert.deepEqual(patched('b\n  a \n', hunk(['a'], ['z'])), gives('b\nz\n'));
  });

  it('matches typographic quotes, dashes and spaces as plain ones, last', () => {
    const current = 'say(‘hi’, “there”) — 1 − 2\u00a0;\n';
    assert.deepEqual(patched(current, hunk(['say(\'hi\', "there") - 1 - 2 ;'], ['done();'])), gives('done();\n'));
  });

  it('keeps the file’s own text for the lines a part leaves alone', () => {
    const current = '\tone  \ntwo\n  three\n';
    const after = patched(current, hunk(['one', 'two', 'three'], ['one', 'TWO', 'three']));
    assert.deepEqual(after, gives('\tone  \nTWO\n  three\n'));
  });

  it('adds the lines of a part with no old lines at the end of the file', () => {
    assert.deepEqual(patched('a\nb\n', hunk([], ['c']), hunk(['a'], ['A'])), gives('A\nb\nc\n'));
    assert.deepEqual(patched('', hunk([], ['c'])), gives('c\n'));
  });

  it('`at_end` matches at the end of the file and nowhere else, as Codex does', () => {
    assert.deepEqual(patched('x\ny\nx\n', hunk(['x'], ['z'], { at_end: true })), gives('x\ny\nz\n'));
    assert.deepEqual(patched('x\ny\n', hunk(['x'], ['z'], { at_end: true })), NO_MATCH);
  });

  it('drops an empty last line that stands for the end of the file', () => {
    assert.deepEqual(patched('a\nb\n', hunk(['b', ''], ['c', ''])), gives('a\nc\n'));
  });

  it('ends the last line, as Codex does', () => {
    assert.deepEqual(patched('a\nb', hunk(['a'], ['z'])), gives('z\nb\n'));
    assert.deepEqual(patched('a\n', hunk(['a'], [])), gives(''));
  });

  it('a part that does not match is no match', () => {
    assert.deepEqual(patched('a\n', hunk(['b'], ['c'])), NO_MATCH);
    assert.deepEqual(patched('a\n', hunk(['a', 'a'], ['c'])), NO_MATCH);
  });

  it('gives up on a patch built for slow matching', () => {
    const lines = (count: number): string[] => new Array<string>(count).fill('a');
    const current = `${lines(20_000).join('\n')}\n`;
    assert.deepEqual(patched(current, hunk([...lines(10_000), 'b'], ['c'])), NOT_APPLICABLE);
    assert.equal(patched(`${current}end\n`, hunk(['end'], ['END'])).ok, true, 'a long file alone is no reason to give up');
  });
});

describe('line endings and the byte order mark', () => {
  it('line endings stay as they are', () => {
    const current = '\ufeffa\r\nb\r\nc\r\n';
    assert.deepEqual(edited(current, edit('b', 'b\nB')), gives('\ufeffa\r\nb\r\nB\r\nc\r\n'));
    assert.deepEqual(edited(current, edit('b\nc\n', 'd\n')), gives('\ufeffa\r\nd\r\n'));
    assert.deepEqual(edited(current, edit('\nb', '\nd')), gives('\ufeffa\r\nd\r\nc\r\n'));
    assert.deepEqual(patched(current, hunk(['b', 'c'], ['b', 'd', 'e'])), gives('\ufeffa\r\nb\r\nd\r\ne\r\n'));
  });

  it('keeps the endings of a file that mixes them', () => {
    assert.deepEqual(patched('a\r\nb\nc\r\n', hunk(['b', 'c'], ['b', 'd'])), gives('a\r\nb\nd\r\n'));
    assert.deepEqual(edited('a\r\nb\nc\n', edit('b\nc', 'b\nd')), gives('a\r\nb\nd\n'));
  });

  it('reads a byte order mark as part of the first line in a patch, as Codex does', () => {
    assert.deepEqual(patched('\ufeffa\nb\n', hunk(['a'], ['z'])), NO_MATCH);
    assert.deepEqual(patched('\ufeffa\nb\n', hunk(['b'], ['z'])), gives('\ufeffa\nz\n'));
  });
});

describe('each operation', () => {
  it('a write gives its content, over a file or none', () => {
    const change: FileChangeInput = { path: FILE, operation: 'write', content: 'new\n' };
    assert.deepEqual(applyChange(null, change), gives('new\n'));
    assert.deepEqual(applyChange('old\r\n', change), gives('new\n'));
  });

  it('a delete leaves no file', () => {
    assert.deepEqual(applyChange('old\n', { path: FILE, operation: 'delete' }), { ok: true, path: FILE, after: null });
  });

  it('a move gives the new path, the old one and the changed text', () => {
    const move: FileChangeInput = { path: FILE, operation: 'move', to: 'src/gadgets.ts' };
    const moved = { ok: true, path: 'src/gadgets.ts', moved_from: FILE } as const;
    assert.deepEqual(applyChange('a\r\n', move), { ...moved, after: 'a\r\n' });
    assert.deepEqual(applyChange('a\n', { ...move, hunks: [hunk(['a'], ['b'])] }), { ...moved, after: 'b\n' });
    assert.deepEqual(applyChange('a\n', { ...move, edits: [edit('a', 'c')] }), { ...moved, after: 'c\n' });
    assert.deepEqual(applyChange('a\n', { ...move, hunks: [hunk(['x'], ['b'])] }), NO_MATCH);
  });

  it('a change that cannot be made of the file as it stands is not applicable', () => {
    const cases: readonly [string, string | null, FileChangeInput][] = [
      ['an edit of a missing file', null, { path: FILE, operation: 'edit', edits: [edit('a', 'b')] }],
      ['a patch of a missing file', null, { path: FILE, operation: 'edit', hunks: [hunk([], ['b'])] }],
      ['a delete of a missing file', null, { path: FILE, operation: 'delete' }],
      ['a move of a missing file', null, { path: FILE, operation: 'move', to: 'b.ts' }],
      ['a move without a new path', 'a', { path: FILE, operation: 'move' }],
      ['edits on a delete', 'a', { path: FILE, operation: 'delete', edits: [edit('a', 'b')] }],
      ['parts on a delete', 'a', { path: FILE, operation: 'delete', hunks: [hunk(['a'], ['b'])] }],
      ['edits on a write', 'a', { path: FILE, operation: 'write', content: 'b', edits: [edit('a', 'b')] }],
      ['a write without content', 'a', { path: FILE, operation: 'write' }],
      ['an edit that says nothing', 'a', { path: FILE, operation: 'edit' }],
      ['an edit with an empty list', 'a', { path: FILE, operation: 'edit', edits: [] }],
      ['an edit with both kinds', 'a', { path: FILE, operation: 'edit', edits: [edit('a', 'b')], hunks: [hunk(['a'], ['b'])] }],
    ];
    for (const [why, current, change] of cases) assert.deepEqual(applyChange(current, change), NOT_APPLICABLE, why);
  });

  it('gives up on a text that would grow without end, and never throws', () => {
    const big = 'b'.repeat(1_048_576);
    assert.deepEqual(edited('a'.repeat(2000), edit('a', big, true)), NOT_APPLICABLE);
    const doubling = Array.from({ length: 40 }, () => edit('a', 'aa', true));
    assert.deepEqual(edited('a', ...doubling), NOT_APPLICABLE);
    const many = Array.from({ length: 2000 }, () => edit('b', 'b'));
    assert.deepEqual(edited(`b${'c'.repeat(1_048_576)}`, ...many), NOT_APPLICABLE);
  });
});
