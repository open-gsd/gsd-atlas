/**
 * The patch reader against patches written for this test: what Codex would apply is read, and what it would refuse is
 * not. Every change it gives passes the published event schema.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fileChangeSchema } from '../host-client/index.ts';
import type { FileChangeInput } from '../host-client/index.ts';
import { PATCH_MAX_BYTES, parsePatch } from './patch.ts';

const patch = (...body: readonly string[]): string => ['*** Begin Patch', ...body, '*** End Patch', ''].join('\n');

/** The changes of a text that is a patch, each accepted by the published schema. */
function changes(text: string): readonly FileChangeInput[] {
  const parsed = parsePatch(text);
  assert.ok(parsed.ok, 'the text is a patch');
  for (const change of parsed.changes) assert.deepEqual(fileChangeSchema.parse(change), change);
  return parsed.changes;
}

const refused = (text: string, why: string): void => assert.deepEqual(parsePatch(text), { ok: false }, why);

const ADD = ['*** Add File: src/widgets.ts', '+export const widget = 1;', '+', '+// end'];
const ADDED: FileChangeInput = { path: 'src/widgets.ts', operation: 'write', content: 'export const widget = 1;\n\n// end\n' };

describe('what each part of a patch says', () => {
  it('a new file is a write of its plus lines', () => {
    assert.deepEqual(changes(patch(...ADD)), [ADDED]);
  });

  it('a removed file is a delete', () => {
    assert.deepEqual(changes(patch('*** Delete File: src/old.ts')), [{ path: 'src/old.ts', operation: 'delete' }]);
  });

  it('an update is an edit with its parts in order, the line after @@ and the end of file', () => {
    const text = patch(
      '*** Update File: src/widgets.ts',
      '@@ function make()',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '',
      '@@',
      '+// last',
      '*** End of File',
    );
    assert.deepEqual(changes(text), [
      {
        path: 'src/widgets.ts',
        operation: 'edit',
        hunks: [
          { context: 'function make()', before: ['const a = 1;', 'const b = 2;', ''], after: ['const a = 1;', 'const b = 3;', ''] },
          { before: [], after: ['// last'], at_end: true },
        ],
      },
    ]);
  });

  it('the first part of an update needs no @@ line', () => {
    assert.deepEqual(changes(patch('*** Update File: a.ts', ' one', '+two')), [{ path: 'a.ts', operation: 'edit', hunks: [{ before: ['one'], after: ['one', 'two'] }] }]);
  });

  it('an update that names a new path is a move with its parts', () => {
    assert.deepEqual(changes(patch('*** Update File: src/a.ts', '*** Move to: src/b.ts', '@@', '-x', '+y')), [
      { path: 'src/a.ts', operation: 'move', to: 'src/b.ts', hunks: [{ before: ['x'], after: ['y'] }] },
    ]);
  });

  it('a patch over three files keeps its order', () => {
    const text = patch(...ADD, '*** Delete File: src/old.ts', '*** Update File: src/c.ts', '@@', '-x', '+y');
    assert.deepEqual(changes(text), [
      ADDED,
      { path: 'src/old.ts', operation: 'delete' },
      { path: 'src/c.ts', operation: 'edit', hunks: [{ before: ['x'], after: ['y'] }] },
    ]);
  });
});

describe('the leniency Codex has', () => {
  it('takes white space around the markers', () => {
    const text = '\n  *** Begin Patch  \n   *** Delete File: a.ts   \n  *** End Patch  \n\n';
    assert.deepEqual(changes(text), [{ path: 'a.ts', operation: 'delete' }]);
  });

  it('takes a heredoc wrapper around the patch', () => {
    for (const open of ['<<EOF', "<<'EOF'", '<<"EOF"']) {
      assert.deepEqual(changes(`${open}\n${patch(...ADD)}EOF\n`), [ADDED], open);
    }
  });

  it('takes an environment id line before the first file', () => {
    assert.deepEqual(changes(patch('*** Environment ID: remote', ...ADD)), [ADDED]);
  });

  it('takes Windows line endings', () => {
    const text = patch(...ADD, '*** Update File: a.ts', '@@', '-x', '+y').replaceAll('\n', '\r\n');
    assert.deepEqual(changes(text), [ADDED, { path: 'a.ts', operation: 'edit', hunks: [{ before: ['x'], after: ['y'] }] }]);
  });

  it('reads a marker that starts with a space as a line of the file, inside an update', () => {
    assert.deepEqual(changes(patch('*** Update File: a.ts', '@@', ' *** End Patch', '+x')), [
      { path: 'a.ts', operation: 'edit', hunks: [{ before: ['*** End Patch'], after: ['*** End Patch', 'x'] }] },
    ]);
  });
});

describe('a text Codex would refuse', () => {
  it('a text that is no patch is not one', () => {
    refused('', 'an empty text');
    refused('   \n\n', 'only white space');
    refused('const a = 1;\n', 'source code');
    refused('*** Add File: a.ts\n+x\n*** End Patch\n', 'no begin marker');
    refused('*** Begin Patch\n*** Add File: a.ts\n+x\n', 'no end marker');
    refused(patch(), 'a patch that changes no file');
    refused(`<<EOF\n${patch(...ADD)}`, 'a heredoc that never ends');
    refused(patch('*** Rename File: a.ts'), 'an unknown header');
    refused(patch('*** Delete File: a.ts', '*** End Patch', '*** Delete File: b.ts'), 'files after the end marker');
  });

  it('an update with nothing to change is refused, with a move or without', () => {
    refused(patch('*** Update File: a.ts'), 'no part');
    refused(patch('*** Update File: a.ts', '*** Delete File: b.ts'), 'no part before the next file');
    refused(patch('*** Update File: a.ts', '*** Move to: b.ts'), 'a move alone');
    refused(patch('*** Update File: a.ts', '@@'), 'a part with no line');
    refused(patch('*** Update File: a.ts', '@@', '@@', '+x'), 'a part with no line before the next');
    refused(patch('*** Update File: a.ts', '@@', '*** End of File'), 'an end of file with no line');
  });

  it('a line with an unknown prefix is refused', () => {
    refused(patch('*** Update File: a.ts', '@@', ' x', 'y'), 'inside a part');
    refused(patch('*** Update File: a.ts', 'y'), 'at the start of an update');
    refused(patch('*** Add File: a.ts', '+x', 'y'), 'inside a new file');
    refused(patch('*** Delete File: a.ts', '-x'), 'after a delete');
    refused(patch('*** Update File: a.ts', '@@', '+x', '*** End of File', '+y'), 'after the end of the file');
  });

  it('a second environment id, an empty one and a late one are refused', () => {
    refused(patch('*** Environment ID: a', '*** Environment ID: b', ...ADD), 'twice');
    refused(patch('*** Environment ID:   ', ...ADD), 'empty');
    refused(patch(...ADD, '*** Environment ID: a'), 'after a file');
  });

  it('two changes of one file are refused', () => {
    refused(patch('*** Delete File: a.ts', '*** Add File: a.ts', '+x'), 'the same path');
    refused(patch('*** Delete File: src/a.ts', '*** Add File: ./src/b/../a.ts', '+x'), 'the same file, spelled two ways');
  });

  it('a text over the cap is refused', () => {
    const at = (bytes: number): string => {
      const empty = patch('*** Add File: a.ts', '+');
      return patch('*** Add File: a.ts', `+${'x'.repeat(bytes - Buffer.byteLength(empty))}`);
    };
    assert.equal(Buffer.byteLength(at(PATCH_MAX_BYTES)), PATCH_MAX_BYTES);
    assert.equal(changes(at(PATCH_MAX_BYTES)).length, 1);
    refused(at(PATCH_MAX_BYTES + 1), 'one byte over');
    refused(patch('*** Add File: a.ts', `+${'é'.repeat(PATCH_MAX_BYTES / 2)}`), 'under the cap in characters, over it in bytes');
  });
});
