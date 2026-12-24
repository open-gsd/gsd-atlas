import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseJsonc } from './jsonc.ts';

test('a text nested too deep to parse is not a document', () => {
  for (const open of ['[', '{"a":']) assert.deepEqual(parseJsonc(open.repeat(100_000)), { ok: false });
});
