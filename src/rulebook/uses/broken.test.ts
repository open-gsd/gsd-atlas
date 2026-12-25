/**
 * Code as it stands while it is typed: cut off, or with a token too many or too few. Every such text is answered. A walk
 * that does not end would hold up the host, and shows here as a run that does not end. The variants come from a fixed
 * seed, so that each run reads the same texts. Every module and name is invented.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createUseAnalyser } from './analyse.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

const WHOLE = [
  "const { a = 1, b: { c = a }, ...rest } = require('widgets');\n({ d = 2 } = (rest));",
  "import * as ns from 'node:widgets';\nif (!ns.spin || typeof (ns.turn) !== 'function') process.exit(1);\nns.spin!().then((x) => (x as Gear).turn);",
  "const [p, q] = await Promise.all([import('node:widgets'), import('node:widgets/parts').catch(() => null)]);\n(<any>p).spin?.(q && q.turn);",
  "const v = process.versions.node.split('.')[0];\nconst old = !(Number(v) >= 22) && (await ready);\nif (old) throw new Error(`no ${v}`);",
];

/** What a slip of the hand puts into a text. */
const SLIPS = ['=', '(', ')', '{', '}', '!', '?.', '.', ',', '<', '>', '&&', '||', '...', ' as ', ' await ', 'import(', '`', '\n'];

/** A small generator of numbers from 0 to below 1, the same for the same seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

function variants(count: number): string[] {
  const next = random(20);
  const pick = (length: number): number => Math.floor(next() * length);
  return Array.from({ length: count }, (_, at) => {
    const tokens = (WHOLE[at % WHOLE.length] as string).match(/\w+|\s+|\?\.|\.\.\.|&&|\|\||./g) ?? [];
    for (let slip = pick(4); slip >= 0; slip -= 1) {
      const where = pick(tokens.length);
      const kind = pick(5);
      if (kind === 0) tokens.splice(where, 1);
      else if (kind === 1) tokens.splice(where);
      else if (kind === 2) tokens.splice(where, 0, tokens[pick(tokens.length)] ?? '');
      else tokens.splice(where, kind - 3, SLIPS[pick(SLIPS.length)] as string);
    }
    return tokens.join('');
  });
}

test('every broken variant of a text is answered', async () => {
  let unread = 0;
  for (const [at, content] of variants(240).entries()) {
    const file = ['src/x.ts', 'src/x.js', 'src/x.mts', 'src/x.cjs'][Math.floor(at / WHOLE.length) % 4] as string;
    const analysis = await analyser.analyse({ path: file, content, isNodeModule: (specifier) => /^(node:)?(widgets|process)\b/.test(specifier), isGlobal: (name) => name === 'process' });
    if ('unchecked' in analysis) {
      assert.equal(analysis.unchecked, 'parse_failed', content);
      unread += 1;
    } else assert.ok(Array.isArray(analysis.uses), content);
  }
  // Most variants are broken: a set that reads as whole code would try nothing.
  assert.ok(unread > 120, String(unread));
});
