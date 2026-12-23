/**
 * The judge and the built-in families (RULE-01, RULE-03, RULE-05, RULE-06, PROF-06; plan 05-20). Every module, API,
 * version and address here is invented. The facts are plain values, the real built-in grammars parse the text, and nothing
 * else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../grammar-engine/index.ts';
import { FAMILIES } from './families/index.ts';
import type { ApiFacts, FactsPort } from './families/index.ts';
import { BUILTIN_FAMILIES, WORDING } from './families/wording.ts';
import { judge } from './judge.ts';
import type { FileChange, Finding, Judgement } from './judge.ts';
import { createUseAnalyser } from './uses/analyse.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

const VERSION = '24.99.0';
const SOURCE = 'https://docs.example.invalid/api/widgets.json';
const READ_AT = '2026-12-23T08:00:00.000Z';
const ANY_WAY = 'Use a stable API, or ask a person to allow this one by name.';
/** The `engines` range of a test, and the lines it reaches. */
const RANGE = '>=22.0.0';
const LINES = [22, 23, 24];

/** A stable API that every line of the range has, but for what a test says of it. */
const api = (over: Partial<ApiFacts> = {}): ApiFacts => ({
  added: ['22.0.0'],
  removed: [],
  stability: '2',
  stability_from: 'own',
  note: null,
  replacement: null,
  version: VERSION,
  source: SOURCE,
  read_at: READ_AT,
  lower_bound: false,
  ...over,
});

/** Not in line 22 before 22.12.0, in line 23 before 23.4.0: missing in part of the range. */
const NEW = ['24.0.0', '23.4.0', '22.12.0'];
const LACKING = '>=22.0.0 <22.12.0, >=23.0.0 <23.4.0';

interface World {
  readonly ready?: readonly number[];
  readonly needed?: readonly number[];
  readonly globals?: readonly string[];
}

function factsOf(apis: Readonly<Record<string, ApiFacts>>, { ready = LINES, needed = LINES, globals = [] }: World = {}): FactsPort {
  const modules = new Set(['widgets', 'gears', 'process']);
  return {
    ready,
    needed,
    api: (key) => (Object.hasOwn(apis, key) ? (apis[key] as ApiFacts) : null),
    isNodeModule: (specifier) => modules.has(specifier.replace(/^node:/, '')),
    isGlobal: (name) => globals.includes(name),
  };
}

const added = (code: string, file = 'src/x.ts'): FileChange => ({ path: file, before: null, after: code });

interface Asked {
  readonly engines?: string | null;
  readonly enforcing?: boolean;
  readonly facts?: FactsPort | undefined;
}

const judged = (apis: Readonly<Record<string, ApiFacts>>, changes: readonly FileChange[], asked: Asked = {}): Promise<Judgement> => {
  const { engines = RANGE, enforcing = true } = asked;
  const facts = 'facts' in asked ? asked.facts : factsOf(apis);
  return judge({ lane: 'fast', enforcing, changes, engines }, { facts, analyser });
};

/** What a finding says in short: the rule's own name, the key and the approved way. */
const short = ({ rule, key, approved_way }: Finding): string => `${rule.id.replace('atlas/', '')} ${key} ${approved_way.text}`;
const told = async (apis: Readonly<Record<string, ApiFacts>>, code: string, asked: Asked = {}) => {
  const { breaks, advice } = await judged(apis, [added(code)], asked);
  return { breaks: breaks.map(short), advice: advice.map(short) };
};
const NOTHING = { breaks: [], advice: [] };

const NS = "import * as widgets from 'node:widgets';\n";
const SPIN = 'node:widgets#spin';
const REQUIRE = "const widgets = require('node:widgets');\n";

test('an experimental API is a break at every sub-level, and the fact names level and version', async () => {
  for (const stability of ['1', '1.0', '1.1', '1.2']) {
    const { breaks } = await judged({ [SPIN]: api({ stability }) }, [added(`import { spin } from 'node:widgets';\nspin();\n`)]);
    assert.deepEqual(breaks.map(short), [`experimental-api ${SPIN} ${ANY_WAY}`], stability);
    assert.deepEqual(
      breaks[0]?.facts.map((fact) => fact.statement),
      [`${SPIN} has stability ${stability} (experimental) in Node ${VERSION}.`],
    );
    assert.deepEqual(breaks[0]?.facts[0]?.citation, { source: SOURCE, url: SOURCE, read_at_version: VERSION, read_at: '2026-12-23' });
  }
});

test('a level of the page is one finding for the whole module', async () => {
  const page = api({ stability: '1', stability_from: 'page' });
  const apis = { 'node:widgets': page, [SPIN]: page, 'node:widgets#stop': page };
  const { breaks, advice } = await judged(apis, [added(`${NS}widgets.spin();\nwidgets.stop();\n`)]);
  assert.deepEqual(breaks.map(short), [`experimental-api node:widgets ${ANY_WAY}`]);
  assert.deepEqual(advice, []);
  assert.equal(breaks[0]?.allow, `gsd-atlas rules allow atlas/experimental-api 'node:widgets'`);
});

test('a guard does not excuse an experimental API', async () => {
  const apis = { [SPIN]: api({ stability: '1.1' }) };
  for (const code of [`${NS}if (typeof widgets.spin === 'function') widgets.spin();\n`, `${NS}try { widgets.spin(); } catch {}\n`]) {
    const { breaks } = await judged(apis, [added(code)]);
    assert.deepEqual(breaks.map(short), [`experimental-api ${SPIN} ${ANY_WAY}`], code);
  }
});

test('an API missing in part of the range is a break that names what lacks it', async () => {
  const { breaks } = await judged({ [SPIN]: api({ added: NEW }) }, [added(`${NS}widgets.spin();\n`)]);
  assert.deepEqual(breaks.map((found) => [found.rule.id, found.key]), [['atlas/api-availability', SPIN]]);
  assert.deepEqual(
    breaks[0]?.facts.map((fact) => fact.statement),
    [`${SPIN} is not in every Node version that \`engines\` allows. It is missing in ${LACKING}.`],
  );
});

test('a proven guard passes, and one that cannot be read is advice', async () => {
  const apis = { [SPIN]: api({ added: NEW }) };
  const passing = [
    "if (typeof widgets.spin === 'function') widgets.spin();",
    'widgets.spin?.();',
    "import semver from 'semver';\nif (semver.gte(process.versions.node, '24.0.0')) widgets.spin();",
    // No version that the range allows passes this test, so nothing is reached that lacks the API.
    "import semver from 'semver';\nif (semver.satisfies(process.versions.node, '<20.0.0')) widgets.spin();",
  ];
  for (const code of passing) assert.deepEqual(await told(apis, `${NS}${code}\n`), NOTHING, code);

  const short_ = `${NS}import semver from 'semver';\nif (semver.gte(process.versions.node, '23.0.0')) widgets.spin();\n`;
  const { breaks } = await judged(apis, [added(short_)]);
  assert.deepEqual(breaks.map((found) => found.key), [SPIN]);
  assert.match(breaks[0]?.facts[0]?.statement ?? '', /missing in >=23\.0\.0 <23\.4\.0\.$/);

  for (const code of ['if (canSpin(widgets.spin)) widgets.spin();', 'try { widgets.spin(); } catch {}']) {
    const found = await told(apis, `${NS}${code}\n`);
    assert.deepEqual([found.breaks, found.advice.length], [[], 1], code);
  }
});

test('a static import is a break whose approved way is to import the module and test the member', async () => {
  const apis = { [SPIN]: api({ added: NEW }) };
  const { breaks } = await judged(apis, [added("import { spin } from 'node:widgets';\nif (typeof spin === 'function') spin();\n")]);
  assert.equal(breaks.length, 1);
  assert.equal(breaks[0]?.approved_way.text, 'Import the module as a whole and test for the member before you use it.');
  assert.equal(breaks[0]?.approved_way.example, "import * as api from 'node:widgets';\nif (typeof api.spin !== 'undefined') api.spin;");
});

test('a deprecated API with a replacement that passes is a break', async () => {
  const note = 'Deprecated: an invented note.';
  const apis = {
    [SPIN]: api({ stability: '0', replacement: 'node:widgets#turn', note }),
    'node:widgets#turn': api(),
  };
  const { breaks } = await judged(apis, [added(`${NS}widgets.spin();\n`)]);
  assert.deepEqual(breaks.map(short), [`deprecated-api ${SPIN} Use node:widgets#turn instead.`]);
  assert.deepEqual(
    breaks[0]?.facts.map((fact) => fact.statement),
    [`${SPIN} is deprecated in Node ${VERSION}.`, `The note on it reads: ${note}`],
  );
});

test('a replacement the target lacks is never recommended', async () => {
  const bad: Readonly<Record<string, ApiFacts | null>> = {
    experimental: api({ stability: '1.0' }),
    deprecated: api({ stability: '0' }),
    legacy: api({ stability: '3' }),
    'missing in the range': api({ added: NEW }),
    'not known': null,
  };
  for (const [name, turn] of Object.entries(bad)) {
    const apis = {
      [SPIN]: api({ stability: '0', replacement: 'node:widgets#turn' }),
      ...(turn === null ? {} : { 'node:widgets#turn': turn }),
    };
    const { breaks, advice } = await judged(apis, [added(`${NS}widgets.spin();\n`)]);
    assert.deepEqual(breaks, [], name);
    assert.deepEqual(advice.map(short), [`deprecated-api ${SPIN} Use an API that Node does not mark as deprecated.`], name);
    // The experimental one still blocks, with the general way instead.
    const experimental = { ...apis, [SPIN]: api({ stability: '1', replacement: 'node:widgets#turn' }) };
    assert.deepEqual((await told(experimental, `${NS}widgets.spin();\n`)).breaks, [`experimental-api ${SPIN} ${ANY_WAY}`], name);
  }
  // Two that name each other are no way out either, and asking ends.
  const round = {
    [SPIN]: api({ stability: '0', replacement: 'node:widgets#turn' }),
    'node:widgets#turn': api({ stability: '0', replacement: SPIN }),
  };
  assert.deepEqual((await told(round, `${NS}widgets.spin();\n`)).breaks, []);
});

test('a deprecated API without a replacement and a Legacy API are advice', async () => {
  const gone = await told({ [SPIN]: api({ stability: '0' }) }, `${NS}widgets.spin();\n`);
  assert.deepEqual(gone, { breaks: [], advice: [`deprecated-api ${SPIN} Use an API that Node does not mark as deprecated.`] });
  const legacy = await told({ [SPIN]: api({ stability: '3', replacement: 'node:widgets#turn' }), 'node:widgets#turn': api() }, `${NS}widgets.spin();\n`);
  assert.deepEqual(legacy, { breaks: [], advice: [`deprecated-api ${SPIN} Prefer a newer API for new code. This one keeps working.`] });
});

test('unknown stability and unknown versions are never a finding', async () => {
  const unknown = [
    api({ stability: null, stability_from: null }),
    api({ added: [] }),
    api({ added: ['not a version'] }),
    api({ stability: null, stability_from: null, added: [] }),
  ];
  for (const facts of unknown) assert.deepEqual(await told({ [SPIN]: facts }, `${NS}widgets.spin();\n`), NOTHING);
  assert.deepEqual(await told({}, `${NS}widgets.spin();\n`), NOTHING);
});

test('what holds a member proves only where the member is missing', async () => {
  const gear = 'node:widgets#Gear.make';
  const code = `${NS}widgets.Gear.make();\n`;
  const below = await judged({ [gear]: api({ added: NEW, lower_bound: true }) }, [added(code)]);
  assert.deepEqual(below.breaks.map((found) => found.key), [gear]);
  assert.equal(below.breaks[0]?.facts[0]?.statement, `${gear} is held by something that is missing in ${LACKING}, so it is missing there too.`);
  assert.deepEqual(await told({ [gear]: api({ added: ['22.0.0'], lower_bound: true }) }, code), NOTHING);
});

test('one API that is experimental and missing gives one finding for each rule', async () => {
  const { breaks } = await judged({ [SPIN]: api({ stability: '1', added: NEW }) }, [added(`${NS}widgets.spin();\n`)]);
  assert.deepEqual(breaks.map((found) => found.rule.id).sort(), ['atlas/api-availability', 'atlas/experimental-api']);
});

test('a require and a global are judged like an import', async () => {
  const apis = { [SPIN]: api({ stability: '1' }), 'global#FrobSignal': api({ stability: '1' }) };
  assert.equal((await told(apis, `${REQUIRE}widgets.spin();\n`)).breaks.length, 1);
  const facts = factsOf(apis, { globals: ['FrobSignal'] });
  assert.deepEqual((await told(apis, 'new FrobSignal();\n', { facts })).breaks, [`experimental-api global#FrobSignal ${ANY_WAY}`]);
});

test('the required-reason family is listed and applies to no node platform', () => {
  const required = BUILTIN_FAMILIES.find((family) => family.id === 'atlas/required-reason-api');
  assert.ok(required !== undefined);
  assert.ok(required.platforms.length > 0 && !required.platforms.includes('node'));
  assert.deepEqual(
    BUILTIN_FAMILIES.map((family) => [family.id, family.class]),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api', 'atlas/required-reason-api'].map((id) => [id, 'exact_fact']),
  );
  assert.deepEqual(
    FAMILIES.filter((family) => family.platforms.includes('node')).map((family) => family.id),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api'],
  );
});

test('built-in wording quotes nothing', () => {
  const texts: string[] = [...Object.values(WORDING)];
  for (const { title, approved_way } of BUILTIN_FAMILIES) texts.push(title, approved_way?.text ?? '', approved_way?.example ?? '');
  assert.ok(texts.length > 10);
  for (const text of texts) {
    assert.doesNotMatch(text, /\d\./, text);
    assert.doesNotMatch(text, /node:/, text);
    assert.doesNotMatch(text, /["“”«»]/, text);
  }
});
