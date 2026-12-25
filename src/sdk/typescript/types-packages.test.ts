import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { createInstalledPackages } from './installed.ts';
import type { InstalledPackages } from './installed.ts';
import { readTypesPackages } from './types-packages.ts';
import type { TypesFacts } from './types-packages.ts';

// Every package and declaration below is invented. The files are written at test time: none is committed.
type Files = Readonly<Record<string, string>>;

function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-types-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root: string, files: Files): void {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
}

/** The files of one `@types` package, with a `package.json` unless one is given. */
function pkg(name: string, files: Files, version = '1.2.3'): Record<string, string> {
  const all: Files = { 'package.json': JSON.stringify({ name: `@types/${name}`, version }), ...files };
  return Object.fromEntries(Object.entries(all).map(([file, text]) => [`node_modules/@types/${name}/${file}`, text]));
}

function project(t: TestContext, ...packages: Files[]): string {
  const root = tempDir(t);
  for (const files of packages) write(root, files);
  return root;
}

const readIn = (root: string): Promise<readonly TypesFacts[]> => readTypesPackages({ installed: createInstalledPackages(root) });
const rowsIn = (facts: readonly TypesFacts[]): SdkSymbolRow[] => facts.flatMap((entry) => entry.symbols);
const byKey = (facts: readonly TypesFacts[]): Map<string, SdkSymbolRow> => new Map(rowsIn(facts).map((row) => [row.key, row]));
const marked = (facts: readonly TypesFacts[]): string[] => rowsIn(facts).filter((row) => row.stability === '0').map((row) => row.key);

const SPIN = `/** @deprecated Use spinFast */
export function spin(): void;
export function spinFast(): void;
`;

test('a marked export is a fact of its package and version', async (t) => {
  const facts = await readIn(project(t, pkg('widgets', { 'index.d.ts': SPIN })));
  assert.equal(facts.length, 1);
  const [{ sdk, unread }] = facts as [TypesFacts];
  assert.deepEqual(
    { id: sdk.id, platform: sdk.platform, version: sdk.version, url: sdk.sourceUrl, unread },
    { id: 'types/widgets:1.2.3', platform: 'types/widgets', version: '1.2.3', url: 'npm:@types/widgets@1.2.3', unread: 0 },
  );
  const row = byKey(facts).get('widgets#spin');
  assert.equal(row?.stability, '0');
  assert.equal(row?.note, 'Use spinFast');
  assert.equal(row?.replacement, 'widgets#spinFast');
  assert.equal(row?.declaration, 'export function spin(): void;');
  assert.equal(row?.sourceUrl, 'npm:@types/widgets@1.2.3/index.d.ts');
  assert.equal(byKey(facts).get('widgets')?.kind, 'module');
});

test('a scoped package keeps its specifier', async (t) => {
  const root = project(
    t,
    pkg('acme__gears', {
      'package.json': JSON.stringify({ version: '2.0.0', types: './types/main.d.ts' }),
      'types/main.d.ts': '/** @deprecated */\nexport declare const turn: () => void;\n',
    }),
  );
  const facts = await readIn(root);
  assert.equal(facts[0]?.sdk.id, 'types/acme__gears:2.0.0');
  assert.deepEqual(marked(facts), ['@acme/gears#turn']);
});

test('a Node module is keyed as Node data keys it', async (t) => {
  const root = project(
    t,
    pkg(
      'node',
      {
        'index.d.ts': '/// <reference path="widgets.d.ts" />\n/// <reference path="./runner.d.ts" />\ndeclare var knob: string;\n',
        'widgets.d.ts': `declare module "widgets" {
    /** @deprecated */
    export function old(): void;
}
declare module "node:widgets" {
    export * from "widgets";
}
declare module "node:gears" {
    /** @deprecated */
    export class Gear {
        static make(): Gear;
        /** @deprecated */
        turn(): void;
    }
}
/** @deprecated */
declare module "cogs" {
    export function mesh(): void;
}
declare module "node:cogs" {
    export * from "cogs";
}
`,
        'runner.d.ts': `declare module "runner" {
    global {
        var runner: NodeJS.Runner;
        namespace NodeJS {
            interface Runner {
                /** @deprecated */
                nap(): void;
            }
        }
    }
    export = runner;
}
declare module "node:runner" {
    import runner = require("runner");
    export = runner;
}
`,
      },
      '24.0.0',
    ),
  );
  const facts = await readIn(root);
  assert.equal(facts[0]?.sdk.id, 'types/node:24.0.0');
  const rows = byKey(facts);
  assert.equal(rows.get('node:widgets#old')?.stability, '0');
  assert.equal(rows.get('node:gears#Gear')?.stability, '0');
  assert.equal(rows.get('node:gears#Gear.make')?.kind, 'method');
  assert.equal(rows.get('node:gears#Gear.turn')?.kind, 'instance_method');
  assert.equal(rows.get('node:runner#nap')?.stability, '0');
  assert.equal(rows.get('node:cogs')?.stability, '0');
  assert.ok(rows.has('global#knob'));
  assert.ok(rows.has('global#runner.nap'));
  assert.deepEqual([...rows.keys()].filter((key) => /^(widgets|gears|cogs|runner)\b/.test(key)), []);
});

test('export = with a namespace is followed', async (t) => {
  const root = project(
    t,
    pkg('widgets', {
      'index.d.ts': `declare function widgets(): void;
declare namespace widgets {
    /** @deprecated */
    function spin(): void;
    namespace deep {
        /** @deprecated */
        const knob: string;
    }
}
export = widgets;
`,
    }),
  );
  const facts = await readIn(root);
  assert.deepEqual(marked(facts), ['widgets#deep.knob', 'widgets#spin']);
  assert.equal(byKey(facts).get('widgets')?.kind, 'function');
});

test('re-exported files of the package are followed', async (t) => {
  const root = project(
    t,
    pkg('widgets', {
      'index.d.ts': `export * from './parts';
export { turn as rotate } from './lib/gear.js';
export * as tools from './tools';
import inner = require('./inner');
export { inner };
import { lever } from './levers';
export { lever as handle };
`,
      'parts.d.ts': '/** @deprecated */\nexport function bolt(): void;\n',
      'lib/gear.d.ts': '/** @deprecated */\nexport function turn(): void;\n',
      'tools/index.d.ts': '/** @deprecated */\nexport function saw(): void;\n',
      'inner.d.ts': 'declare namespace inner {\n    /** @deprecated */\n    function nut(): void;\n}\nexport = inner;\n',
      'levers.d.ts': '/** @deprecated */\nexport declare function lever(): void;\n',
    }),
  );
  const facts = await readIn(root);
  assert.deepEqual(marked(facts), ['widgets#bolt', 'widgets#handle', 'widgets#inner.nut', 'widgets#rotate', 'widgets#tools.saw']);
  assert.equal(facts[0]?.unread, 0);
});

test('a path that leaves the package is not followed', async (t) => {
  const root = project(
    t,
    pkg('widgets', {
      'index.d.ts': `/// <reference path="../gadgets/index.d.ts" />
export * from '../gadgets/index';
export function kept(): void;
`,
    }),
    { 'node_modules/@types/gadgets/index.d.ts': '/** @deprecated */\nexport function outside(): void;\n' },
  );
  const facts = await readIn(root);
  assert.deepEqual(facts.map((entry) => entry.sdk.id), ['types/widgets:1.2.3']);
  assert.ok(byKey(facts).has('widgets#kept'));
  assert.ok(!byKey(facts).has('widgets#outside'));
  assert.equal(facts[0]?.unread, 2);
});

test('one unreadable package does not stop the others', async (t) => {
  const root = project(
    t,
    pkg('broken', { 'index.d.ts': 'export function (((;\n' }),
    pkg('empty', {}),
    pkg('widgets', { 'index.d.ts': SPIN }),
    { 'node_modules/@types/versionless/package.json': '{}', 'node_modules/@types/.cache/index.d.ts': SPIN },
  );
  const facts = await readIn(root);
  assert.deepEqual(
    facts.map((entry) => [entry.sdk.id, entry.unread, entry.symbols.length > 0]),
    [
      ['types/broken:1.2.3', 1, false],
      ['types/empty:1.2.3', 1, false],
      ['types/widgets:1.2.3', 0, true],
    ],
  );
});

test('packages and rows are ordered by name, whatever the folder order is', async (t) => {
  const root = project(t, pkg('zeta', { 'index.d.ts': SPIN }), pkg('alpha', { 'index.d.ts': SPIN }), pkg('mid', { 'index.d.ts': SPIN }));
  const installed = createInstalledPackages(root);
  assert.deepEqual(installed.list('@types'), ['alpha', 'mid', 'zeta']);
  assert.deepEqual(installed.list('../node_modules'), []);
  const reversed: InstalledPackages = { ...installed, list: (dir) => [...installed.list(dir)].reverse() };
  const facts = await readTypesPackages({ installed: reversed });
  assert.deepEqual(facts.map((entry) => entry.sdk.platform), ['types/alpha', 'types/mid', 'types/zeta']);
  for (const { symbols } of facts) {
    assert.deepEqual(symbols.map((row) => row.key), symbols.map((row) => row.key).sort());
  }
});

test('a package whose exports multiply costs only its own facts', async (t) => {
  // Each file hands out the next one twice, so 22 files would hand out millions of names.
  const chain = Object.fromEntries(
    Array.from({ length: 22 }, (_, index) => [
      index === 0 ? 'index.d.ts' : `f${index}.d.ts`,
      index === 21 ? SPIN : `export * from './f${index + 1}';\nexport * from './f${index + 1}';\n`,
    ]),
  );
  const circle = { 'index.d.ts': "export * from './other';\n", 'other.d.ts': `export * from './index';\n${SPIN}` };
  const facts = await readIn(project(t, pkg('chain', chain), pkg('circle', circle)));
  assert.deepEqual(
    facts.map((entry) => [entry.sdk.platform, entry.unread, entry.symbols.length]),
    [
      ['types/chain', 1, 0],
      ['types/circle', 0, 3],
    ],
  );
});

test('at most 200 packages are read', async () => {
  const names = Array.from({ length: 205 }, (_, index) => `p${String(index).padStart(3, '0')}`);
  const installed: InstalledPackages = {
    find: (name) => ({ dir: name, version: '1.0.0' }),
    list: () => names,
    readText: (_dir, file) => (file === 'index.d.ts' ? SPIN : null),
  };
  const facts = await readTypesPackages({ installed });
  assert.equal(facts.length, 200);
  assert.equal(facts.at(-1)?.sdk.platform, 'types/p199');
});

test('a file that many spellings name is looked for once', async () => {
  const spellings = Array.from({ length: 500 }, (_, index) => `export * from './p${String(index)}/../big';`).join('\n');
  let reads = 0;
  const installed: InstalledPackages = {
    find: () => ({ dir: 'x', version: '1.0.0' }),
    list: () => ['x'],
    readText: (_dir, file) => {
      if (file === 'big.d.ts') reads += 1;
      return file === 'index.d.ts' ? spellings : file === 'big.d.ts' ? SPIN : null;
    },
  };
  await readTypesPackages({ installed });
  // Once to find it, and once to read its declarations.
  assert.equal(reads, 2);
});
