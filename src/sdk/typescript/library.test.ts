import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { createInstalledPackages } from './installed.ts';
import { libraryFile, readTypescriptLib } from './library.ts';
import type { TypescriptLibInput } from './library.ts';

// Every declaration below is invented. The files are written at test time: none is committed.
const ES5 = `/// <reference no-default-lib="true"/>
interface Gear {
    spin(): void;
}
interface GearConstructor {
    make(): Gear;
}
declare var Gear: GearConstructor;
/**
 * @deprecated Use frobOther
 */
declare function frobText(text: string): string;
declare function frobOther(text: string): string;
`;
const ES2015 = `/// <reference lib="es5" />
/** @deprecated Use frobNothing */
declare function frobOld(): void;
`;
const DOM = `declare function domOnly(): void;
`;
const ES6 = `/// <reference lib="es2015" />
/// <reference lib="dom" />
`;
const LIBS = { 'lib.es5.d.ts': ES5, 'lib.es2015.d.ts': ES2015, 'lib.dom.d.ts': DOM, 'lib.es6.d.ts': ES6 };

const PLATFORM = '@typescript/typescript-testos-testarch';
const manifest = (name: string, version: string): string => JSON.stringify({ name, version });

function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
}

const under = (dir: string, files: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text]));

function six(t: TestContext, libs: Readonly<Record<string, string>> = LIBS): string {
  const root = tempDir(t);
  write(root, { 'node_modules/typescript/package.json': manifest('typescript', '6.0.9'), ...under('node_modules/typescript/lib', libs) });
  return root;
}

async function read(root: string, options: Partial<TypescriptLibInput> = {}) {
  const facts = await readTypescriptLib({
    installed: createInstalledPackages(root),
    lib: ['ES2015'],
    target: null,
    platform: 'testos',
    arch: 'testarch',
    ...options,
  });
  assert.ok(!('missing' in facts), 'expected facts, not a reason');
  return facts;
}

const byKey = (symbols: readonly SdkSymbolRow[]): Map<string, SdkSymbolRow> => new Map(symbols.map((row) => [row.key, row]));
const keys = (symbols: readonly SdkSymbolRow[]): string[] => symbols.map((row) => row.key);

test('reads the TypeScript 6 layout', async (t) => {
  const facts = await read(six(t));
  assert.equal(facts.sdk.version, '6.0.9');
  assert.equal(facts.sdk.platform, 'typescript');
  assert.match(facts.sdk.id, /^typescript:6\.0\.9~lib-[0-9a-f]{8}$/);
  assert.equal(facts.sdk.sourceUrl, 'npm:typescript@6.0.9');
  assert.equal(facts.unread, 0);
  const rows = byKey(facts.symbols);
  assert.equal(rows.get('lib#frobText')?.declaration, 'declare function frobText(text: string): string;');
  assert.equal(rows.get('lib#frobText')?.sourceUrl, 'npm:typescript@6.0.9/lib/lib.es5.d.ts');
  assert.equal(rows.get('lib#Gear.make')?.declaration, 'make(): Gear;');
  assert.equal(rows.get('lib#Gear.make')?.kind, 'method');
  assert.equal(rows.get('lib#Gear.spin')?.kind, 'instance_method');
  assert.deepEqual(keys(facts.symbols), [...keys(facts.symbols)].sort());
});

test('reads the platform-package layout', async (t) => {
  const root = tempDir(t);
  write(root, {
    'node_modules/typescript/package.json': manifest('typescript', '7.9.9'),
    [`node_modules/${PLATFORM}/package.json`]: manifest(PLATFORM, '7.9.9'),
    ...under(`node_modules/${PLATFORM}/lib`, LIBS),
  });
  const facts = await read(root);
  const same = await read(six(t));
  assert.equal(facts.sdk.version, '7.9.9');
  assert.deepEqual(keys(facts.symbols), keys(same.symbols));
  assert.equal(facts.symbols[0]?.sourceUrl.startsWith(`npm:${PLATFORM}@7.9.9/lib/`), true);
});

test('finds the platform package beside a linked compiler', async (t) => {
  const root = tempDir(t);
  const store = 'node_modules/.store/typescript@7.9.9/node_modules';
  write(root, {
    [`${store}/typescript/package.json`]: manifest('typescript', '7.9.9'),
    [`${store}/${PLATFORM}/package.json`]: manifest(PLATFORM, '7.9.9'),
    ...under(`${store}/${PLATFORM}/lib`, LIBS),
  });
  fs.symlinkSync(path.join(root, store, 'typescript'), path.join(root, 'node_modules/typescript'), 'dir');
  assert.ok(byKey((await read(root)).symbols).has('lib#frobText'));
});

test('no compiler is a reason, not a fact', async (t) => {
  const missing = { missing: 'typescript_facts_missing' };
  const ask = (root: string) =>
    readTypescriptLib({ installed: createInstalledPackages(root), lib: ['ES2015'], target: null, platform: 'testos', arch: 'testarch' });
  assert.deepEqual(await ask(tempDir(t)), missing);

  const unknownLayout = tempDir(t);
  write(unknownLayout, { 'node_modules/typescript/package.json': manifest('typescript', '8.0.0'), 'node_modules/typescript/dist/lib.es5.d.ts': ES5 });
  assert.deepEqual(await ask(unknownLayout), missing);

  const otherVersion = tempDir(t);
  write(otherVersion, {
    'node_modules/typescript/package.json': manifest('typescript', '7.9.9'),
    [`node_modules/${PLATFORM}/package.json`]: manifest(PLATFORM, '7.0.0'),
    ...under(`node_modules/${PLATFORM}/lib`, LIBS),
  });
  assert.deepEqual(await ask(otherVersion), missing);
});

test('a named library brings the files it refers to and no other', async (t) => {
  const root = six(t);
  const facts = await read(root, { lib: ['ES2015'] });
  assert.deepEqual(
    [...byKey(facts.symbols).keys()].filter((key) => /#(frobOld|frobText|domOnly)$/.test(key)),
    ['lib#frobOld', 'lib#frobText'],
  );
  const dom = await read(root, { lib: ['dom'] });
  assert.deepEqual(keys(dom.symbols), ['lib#domOnly']);
  assert.notEqual(dom.sdk.id, facts.sdk.id);
  const unknown = await read(root, { lib: ['ES2015', 'Nowhere', '../escape'] });
  assert.equal(unknown.unread, 2);
  assert.deepEqual(keys(unknown.symbols), keys(facts.symbols));
});

test('a name that TypeScript reads from another file is read from that file', async (t) => {
  const ES2016 = '/** @deprecated */\ndeclare function sixteen(): void;\n';
  const BIGINT = 'declare function big(): void;\n';
  const root = six(t, { ...LIBS, 'lib.es2016.d.ts': ES2016, 'lib.es2020.bigint.d.ts': BIGINT });
  const facts = await read(root, { lib: ['ES7', 'esnext.bigint'] });
  assert.equal(facts.unread, 0);
  assert.deepEqual(keys(facts.symbols), ['lib#big', 'lib#sixteen']);
  // `es6` in `lib` is the ES2015 library, not the whole default of the target, which also brings the DOM.
  assert.deepEqual(keys((await read(root, { lib: ['es6'] })).symbols), keys((await read(root, { lib: ['es2015'] })).symbols));
});

test('every library name of the installed compiler leads to the file that compiler reads', () => {
  const require = createRequire(import.meta.url);
  const { libMap } = require('typescript') as { readonly libMap: ReadonlyMap<string, string> };
  const folder = path.dirname(require.resolve('typescript'));
  const has = (file: string): boolean => fs.existsSync(path.join(folder, file));
  assert.ok(libMap.size > 50, 'the compiler gave its map');
  for (const [name, file] of libMap) assert.equal(libraryFile(name, has), file, name);
});

test('without a library list the target decides', async (t) => {
  const root = six(t);
  const facts = await read(root, { lib: null, target: 'ES2015' });
  assert.ok(byKey(facts.symbols).has('lib#domOnly'));
  assert.ok(byKey(facts.symbols).has('lib#frobText'));
  assert.equal(facts.unread, 0);
});

test('a mark gives a note, and a replacement only when the named API is declared', async (t) => {
  const rows = byKey((await read(six(t))).symbols);
  const marked = rows.get('lib#frobText');
  assert.equal(marked?.stability, '0');
  assert.equal(marked?.stabilityFrom, 'own');
  assert.equal(marked?.note, 'Use frobOther');
  assert.equal(marked?.replacement, 'lib#frobOther');
  assert.equal(rows.get('lib#frobOld')?.note, 'Use frobNothing');
  assert.equal(rows.get('lib#frobOld')?.replacement, null);
  assert.equal(rows.get('lib#frobOther')?.stability, null);
  assert.equal(rows.get('lib#frobOther')?.note, null);
});

test('a replacement is read from a link, a code span or a sibling, not from ordinary prose', async (t) => {
  const es5 = `interface Gear {
    /** @deprecated Use {@link turn} instead. */
    spin(): void;
    turn(): void;
}
declare var Gear: Gear;
declare var event: string;
declare var knob: string;
/** @deprecated Please use \`Gear.turn()\` instead,
 * which is the newer
 * way.
 */
declare function whirl(): void;
/** @deprecated Do not use knob. */
declare function twist(): void;
/** @deprecated Use event listeners. */
declare function poke(): void;
/**
 * @deprecated
 */
declare function bare(): void;
`;
  const rows = byKey((await read(six(t, { 'lib.es5.d.ts': es5 }), { lib: ['es5'] })).symbols);
  assert.equal(rows.get('lib#Gear.spin')?.replacement, 'lib#Gear.turn');
  assert.equal(rows.get('lib#Gear.spin')?.note, 'Use turn instead.');
  assert.equal(rows.get('lib#whirl')?.replacement, 'lib#Gear.turn');
  assert.equal(rows.get('lib#whirl')?.note, 'Please use Gear.turn() instead, which is the newer way.');
  assert.equal(rows.get('lib#twist')?.replacement, null);
  assert.equal(rows.get('lib#poke')?.replacement, null);
  assert.equal(rows.get('lib#bare')?.stability, '0');
  assert.equal(rows.get('lib#bare')?.note, null);
});

test('a replacement is read with a leading dot, after "check … instead" and after the kind of thing it is', async (t) => {
  const es5 = `declare function setUp(): void;
declare function isFirst(): boolean;
declare function turn(): void;
declare function knob(): void;
/** @deprecated Use .setUp() instead. */
declare function setUpOld(): void;
/** @deprecated Check \`isFirst\` instead. */
declare function isOld(): void;
/** @deprecated Prefer the new method \`turn\`. */
declare function spinOld(): void;
/** @deprecated Check knob before calling this. */
declare function twist(): void;
`;
  const rows = byKey((await read(six(t, { 'lib.es5.d.ts': es5 }), { lib: ['es5'] })).symbols);
  assert.equal(rows.get('lib#setUpOld')?.replacement, 'lib#setUp');
  assert.equal(rows.get('lib#isOld')?.replacement, 'lib#isFirst');
  assert.equal(rows.get('lib#spinOld')?.replacement, 'lib#turn');
  assert.equal(rows.get('lib#twist')?.replacement, null);
});

test('one marked overload does not mark the whole API', async (t) => {
  const rows = byKey(
    (
      await read(
        six(t, {
          'lib.es5.d.ts': `interface Box {
    /** @deprecated */
    open(key: string): void;
    open(): void;
}
declare var box: Box;
/** @deprecated */
declare function grind(a: string): void;
/** @deprecated */
declare function mill(a: string): void;
`,
          'lib.es2015.d.ts': `/// <reference lib="es5" />
declare function grind(a: number): void;
/** @deprecated */
declare function mill(a: number): void;
`,
        }),
      )
    ).symbols,
  );
  assert.equal(rows.get('lib#box.open')?.stability, null);
  assert.equal(rows.get('lib#grind')?.stability, null);
  assert.equal(rows.get('lib#mill')?.stability, '0');
});

test('a link to a package elsewhere is followed and a file outside it is not read', async (t) => {
  const root = tempDir(t);
  const elsewhere = tempDir(t);
  write(elsewhere, {
    'compiler/package.json': manifest('typescript', '6.0.9'),
    'compiler/lib/lib.es5.d.ts': ES5,
    'secret.d.ts': 'declare function outside(): void;\n',
    'compiler/notes.txt': 'declare function notADeclarationFile(): void;\n',
  });
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(elsewhere, 'compiler'), path.join(root, 'node_modules/typescript'), 'dir');
  fs.symlinkSync(path.join(elsewhere, 'secret.d.ts'), path.join(elsewhere, 'compiler/lib/lib.dom.d.ts'), 'file');
  const facts = await read(root, { lib: ['es5', 'dom'] });
  assert.ok(byKey(facts.symbols).has('lib#frobText'));
  assert.ok(!byKey(facts.symbols).has('lib#outside'));
  assert.equal(facts.unread, 1);

  const installed = createInstalledPackages(root);
  const found = installed.find('typescript');
  assert.ok(found);
  assert.equal(installed.readText(found.dir, 'notes.txt'), null);
  assert.equal(installed.readText(found.dir, '../secret.d.ts'), null);
  assert.equal(installed.find('../typescript'), null);
});

test('a file that does not parse is counted and the others are read', async (t) => {
  const facts = await read(six(t, { 'lib.es5.d.ts': ES5, 'lib.es2015.d.ts': 'declare function (((;\n' }), { lib: ['es5', 'es2015'] });
  assert.equal(facts.unread, 1);
  assert.ok(byKey(facts.symbols).has('lib#frobText'));
});

test('the event loop gets a turn between files', async (t) => {
  const root = six(t);
  let turned = false;
  setImmediate(() => {
    turned = true;
  });
  await read(root);
  assert.equal(turned, true);
});
