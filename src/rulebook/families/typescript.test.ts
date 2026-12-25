/**
 * The marks of the installed TypeScript library and type packages in the judge (SDK-02, D-08, D-05; plan 05-23). Every
 * package, declaration and Node fact here is invented and written at test time. The declarations are read into a real
 * catalog, the real built-in grammars parse the code, and nothing else runs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { openCatalog } from '../../fact-store/index.ts';
import type { Catalog } from '../../fact-store/index.ts';
import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { buildTypescriptFacts } from '../../sdk/index.ts';
import { FakeClock, makeTempDir } from '../../test-kit/index.ts';
import { judge } from '../judge.ts';
import type { Finding, Judgement } from '../judge.ts';
import { createUseAnalyser } from '../uses/analyse.ts';
import type { ApiFacts, FactsPort } from './index.ts';
import { withTypeFacts } from './typescript.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });

const LIBRARY = `/** @deprecated Use frobOther */
declare function frobText(text: string): string;
declare function frobOther(text: string): string;
/** @deprecated This one goes away. */
declare function frobGone(): void;
/** @deprecated Use frobGone */
declare function frobChain(): void;
interface Gear {
    /** @deprecated Use turn */
    spin(): void;
    turn(): void;
}
interface GearConstructor {
    /** @deprecated Use build */
    make(): Gear;
    build(): Gear;
}
declare var Gear: GearConstructor;
`;
const DOM = `/** @deprecated Use frobPaintNew */
declare function frobPaint(): void;
declare function frobPaintNew(): void;
`;
const WIDGETS = `/** @deprecated Use spinFast */
export function spin(): void;
export function spinFast(): void;
`;
const NODE_TYPES = `declare module 'gears' {
    /** @deprecated Use turnFast */
    export function turn(): void;
    export function turnFast(): void;
    /** @deprecated Use turnFast */
    export function grind(): void;
}
`;

const tmp = makeTempDir();
let catalog: Catalog;
let installed: readonly string[];

before(async () => {
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(tmp.path, 'project', file)), { recursive: true });
    fs.writeFileSync(path.join(tmp.path, 'project', file), text);
  };
  write('node_modules/typescript/package.json', JSON.stringify({ name: 'typescript', version: '6.0.9' }));
  write('node_modules/typescript/lib/lib.es5.d.ts', LIBRARY);
  write('node_modules/typescript/lib/lib.dom.d.ts', DOM);
  for (const [name, version, text] of [['widgets', '1.2.3', WIDGETS], ['node', '24.9.9', NODE_TYPES]] as const) {
    write(`node_modules/@types/${name}/package.json`, JSON.stringify({ name: `@types/${name}`, version }));
    write(`node_modules/@types/${name}/index.d.ts`, text);
  }
  catalog = tmp.adopt(await openCatalog({ file: path.join(tmp.path, 'catalog.db') }));
  const built = await buildTypescriptFacts({ catalog, projectRoot: path.join(tmp.path, 'project'), lib: ['ES5', 'DOM'], target: null, clock: new FakeClock(0) });
  assert.deepEqual(built.failed, []);
  installed = built.sdks;
});

after(async () => {
  tmp.cleanup();
  await analyser.dispose();
  await engine.dispose();
});

/** A stable API of Node, but for what a test says of it. */
const api = (over: Partial<ApiFacts> = {}): ApiFacts => ({
  added: ['22.0.0'],
  removed: [],
  stability: '2',
  stability_from: 'own',
  note: null,
  replacement: null,
  version: '24.99.0',
  source: 'https://docs.example.invalid/api/gears.json',
  read_at: '2026-12-23T08:00:00.000Z',
  lower_bound: false,
  ...over,
});

/** What Node's data says: the APIs of a test, and the globals among them. */
function nodeFacts(apis: Readonly<Record<string, ApiFacts>>): FactsPort {
  return {
    ready: [22, 24],
    needed: [22, 24],
    api: (key) => (Object.hasOwn(apis, key) ? (apis[key] as ApiFacts) : null),
    isNodeModule: (specifier) => specifier.replace(/^node:/, '') === 'gears',
    isGlobal: (name) => Object.hasOwn(apis, `global#${name}`),
  };
}

interface Asked {
  readonly apis?: Readonly<Record<string, ApiFacts>>;
  /** The SDKs of the project. Null: no type facts at all. */
  readonly sdks?: readonly string[] | null;
}

function judged(code: string, { apis = {}, sdks = installed }: Asked = {}): Promise<Judgement> {
  const node = nodeFacts(apis);
  const facts = sdks === null ? node : withTypeFacts(node, catalog, sdks);
  return judge({ lane: 'fast', enforcing: true, changes: [{ path: 'src/x.ts', before: null, after: code }], platform: 'node', engines: '>=22.0.0' }, { facts, analyser });
}

const short = ({ rule, key, approved_way }: Finding): string => `${rule.id.replace('atlas/', '')} ${key} ${approved_way.text}`;
const told = async (code: string, asked: Asked = {}) => {
  const { breaks, advice } = await judged(code, asked);
  return { breaks: breaks.map(short), advice: advice.map(short) };
};
const NOTHING = { breaks: [], advice: [] };
const NOT_MARKED = 'Use an API that is not marked as deprecated.';
const MISSING = { rule_id: 'atlas/deprecated-api', reason: 'typescript_facts_missing' };

test('a deprecated library global with a replacement is a break that cites the library file and the compiler version', async () => {
  const { breaks, advice } = await judged("frobText('x');\n");
  assert.deepEqual(breaks.map(short), ['deprecated-api lib#frobText Use lib#frobOther instead.']);
  assert.deepEqual(advice, []);
  assert.equal(breaks[0]?.rule.title, 'No deprecated API that has a replacement');
  assert.deepEqual(breaks[0]?.facts.map((fact) => fact.statement), [
    'lib#frobText is marked deprecated in the installed declarations of version 6.0.9.',
    'The note on it reads: Use frobOther',
  ]);
  assert.deepEqual(breaks[0]?.facts[0]?.citation, {
    source: 'npm:typescript@6.0.9/lib/lib.es5.d.ts',
    url: 'npm:typescript@6.0.9/lib/lib.es5.d.ts',
    read_at_version: '6.0.9',
    read_at: '1970-01-01',
  });
});

test('without a replacement, or with one that is marked too, the finding is advice', async () => {
  assert.deepEqual(await told('frobGone();\n'), { breaks: [], advice: [`deprecated-api lib#frobGone ${NOT_MARKED}`] });
  assert.deepEqual(await told('frobChain();\n'), { breaks: [], advice: [`deprecated-api lib#frobChain ${NOT_MARKED}`] });
  assert.deepEqual(await told('frobOther("x");\n'), NOTHING);
});

test('a deprecated export of a type package, imported by name, is a break', async () => {
  const { breaks } = await judged("import { spin } from 'widgets';\nspin();\n");
  assert.deepEqual(breaks.map(short), ['deprecated-api widgets#spin Use widgets#spinFast instead.']);
  assert.equal(breaks[0]?.facts[0]?.citation.source, 'npm:@types/widgets@1.2.3/index.d.ts');
});

test("Node's own data wins over its type package", async () => {
  const code = "import { turn } from 'node:gears';\nturn();\n";
  assert.deepEqual(await told(code, { apis: { 'node:gears#turn': api(), 'node:gears#turnFast': api() } }), NOTHING);

  // What Node's data does not document at all is judged by the mark.
  assert.deepEqual(await told("import { grind } from 'node:gears';\ngrind();\n", { apis: {} }), {
    breaks: ['deprecated-api node:gears#grind Use node:gears#turnFast instead.'],
    advice: [],
  });
  // Where both say deprecated, there is one finding, and it is Node's.
  const both = { 'node:gears#turn': api({ stability: '0', replacement: 'node:gears#turnFast' }), 'node:gears#turnFast': api() };
  const { breaks, advice } = await judged(code, { apis: both });
  assert.deepEqual([breaks.length, advice.length], [1, 0]);
  assert.match(breaks[0]?.facts[0]?.statement ?? '', /is deprecated in Node 24\.99\.0\.$/);
});

test('a replacement that Node’s data speaks against is not recommended', async () => {
  const code = "import { grind } from 'node:gears';\ngrind();\n";
  assert.deepEqual(await told(code, { apis: { 'node:gears#turnFast': api({ stability: '1' }) } }), {
    breaks: [],
    advice: [`deprecated-api node:gears#grind ${NOT_MARKED}`],
  });
});

test('a global with the same name in Node’s data and in the library is Node’s to decide', async () => {
  assert.deepEqual(await told("frobText('x');\n", { apis: { 'global#frobText': api() } }), NOTHING);
});

test('an instance member is not a finding', async () => {
  assert.deepEqual(await told('Gear.spin();\n'), NOTHING);
  assert.deepEqual(await told('new Gear().spin();\n'), NOTHING);
  // A member of the value itself is one.
  assert.deepEqual(await told('Gear.make();\n'), { breaks: ['deprecated-api lib#Gear.make Use lib#Gear.build instead.'], advice: [] });
});

test('a name a file declares, and a module that is only called lib, are not the library', async () => {
  assert.deepEqual(await told("function frobText(): void {}\nfrobText();\n"), NOTHING);
  assert.deepEqual(await told("import { frobText } from 'lib';\nfrobText('x');\n"), NOTHING);
});

test('without type facts the family is unchecked, and Node’s part still decides', async () => {
  const apis = { 'node:gears#turn': api({ stability: '0', replacement: 'node:gears#turnFast' }), 'node:gears#turnFast': api() };
  const code = "import { turn } from 'node:gears';\nimport { spin } from 'widgets';\nturn();\nspin();\n";
  for (const sdks of [null, [] as string[]]) {
    const { breaks, unchecked, checked } = await judged(code, { apis, sdks });
    assert.deepEqual(breaks.map((found) => found.key), ['node:gears#turn']);
    assert.deepEqual(unchecked, [MISSING]);
    assert.equal(checked.includes('atlas/deprecated-api'), true);
  }
});

test('without an installed compiler the part is unchecked, and ids the catalog lacks count for nothing', async () => {
  const packages = installed.filter((id) => !id.startsWith('typescript:'));
  for (const sdks of [packages, ['typescript:0.0.0~gone', ...packages]]) {
    const { breaks, unchecked } = await judged("import { spin } from 'widgets';\nspin();\n", { sdks });
    assert.deepEqual(breaks, []);
    assert.deepEqual(unchecked, [MISSING]);
  }
  assert.deepEqual((await judged('export {};\n')).unchecked, []);
});

test('a mark on a global that browsers have too is advice in a file that loads no Node module', async () => {
  const inBrowser = await judged('frobPaint();\n');
  assert.deepEqual([inBrowser.breaks, inBrowser.advice.map((found) => [found.key, found.shared])], [[], [['lib#frobPaint', true]]]);
  assert.deepEqual((await told("import 'gears';\nfrobPaint();\n")).breaks, ['deprecated-api lib#frobPaint Use lib#frobPaintNew instead.']);
  // A library global that Node's data documents under a member of the name is one Node has too.
  const apis = { 'global#Gear': api() };
  assert.deepEqual((await told('Gear.make();\n', { apis })).breaks, []);
  assert.deepEqual((await told("import 'gears';\nGear.make();\n", { apis })).breaks, ['deprecated-api lib#Gear.make Use lib#Gear.build instead.']);
});
