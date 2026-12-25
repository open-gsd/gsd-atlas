/**
 * The judge and the built-in families (RULE-01, RULE-03, RULE-05, RULE-06, PROF-06; plan 05-20). Every module, API,
 * version and address here is invented. The facts are plain values, the real built-in grammars parse the text, and nothing
 * else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../grammar-engine/index.ts';
import { readExceptionConcept, readRuleConcept } from './bundle/concepts.ts';
import { FAMILIES } from './families/index.ts';
import type { ApiFacts, FactsPort } from './families/index.ts';
import { BUILTIN_FAMILIES, WORDING } from './families/wording.ts';
import { exceptionFileName, judge } from './judge.ts';
import type { FileChange, Finding, Judgement } from './judge.ts';
import type { LintRequest } from './linter/findings.ts';
import { emptyRuleSet } from './precedence.ts';
import { createUseAnalyser, USE_MAX_BYTES } from './uses/analyse.ts';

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
  const modules = new Set(['widgets', 'gears', 'process', 'module']);
  return {
    ready,
    needed,
    api: (key) => (Object.hasOwn(apis, key) ? (apis[key] as ApiFacts) : null),
    isNodeModule: (specifier) => modules.has(specifier.replace(/^node:/, '')),
    isGlobal: (name) => globals.includes(name),
    // A project whose installed library marks nothing; the marks themselves are tested beside their family.
    types: { sdks: ['typescript:0.0.0'], deprecated: () => null },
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
  return judge({ lane: 'fast', enforcing, changes, platform: 'node', engines }, { facts, analyser });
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

test('an API that is gone is a break that names what Node names instead', async () => {
  const gone = api({ added: ['0.0.0'], removed: ['22.0.0'], stability: null, stability_from: null, replacement: 'node:widgets#turn', gone: true });
  const code = `${NS}widgets.spin();\n`;
  const { breaks, advice } = await judged({ [SPIN]: gone, 'node:widgets#turn': api() }, [added(code)]);
  assert.deepEqual(breaks.map(short), [`api-availability ${SPIN} Use node:widgets#turn instead.`]);
  assert.deepEqual(advice, []);
  assert.deepEqual(
    breaks[0]?.facts.map((fact) => fact.statement),
    [`Node no longer has ${SPIN} since 22.0.0. Of what \`engines\` allows, it is missing in >=22.0.0.`],
  );

  const way = 'Node removed this API. Use one that every Node version in the `engines` range has.';
  // The range lacks a part of what Node names instead, so it is not named.
  const lacked = await told({ [SPIN]: gone, 'node:widgets#turn': api({ added: NEW }) }, code);
  assert.deepEqual(lacked, { breaks: [`api-availability ${SPIN} ${way}`], advice: [] });
  const nameless = await told({ [SPIN]: { ...gone, replacement: null } }, `import { spin } from 'node:widgets';\nspin();\n`);
  assert.deepEqual(nameless, { breaks: [`api-availability ${SPIN} ${way}`], advice: [] });
});

test('a static import is a break whose approved way is to import the module and test the member', async () => {
  const apis = { [SPIN]: api({ added: NEW }) };
  const { breaks } = await judged(apis, [added("import { spin } from 'node:widgets';\nif (typeof spin === 'function') spin();\n")]);
  assert.equal(breaks.length, 1);
  assert.equal(breaks[0]?.approved_way.text, 'Import the module as a whole and test for the member before you use it.');
  assert.equal(breaks[0]?.approved_way.example, "import * as api from 'node:widgets';\nif (typeof api.spin !== 'undefined') api.spin;");
});

test('a member of a module that the range lacks is not sent to a static import', async () => {
  const apis = {
    'node:gears': api({ added: NEW }),
    'node:gears#turn': api({ added: NEW }),
    'node:gears#late': api({ added: ['24.5.0'] }),
    'node:gears#spun': api({ added: NEW, removed: ['24.0.0'], replacement: 'node:widgets#turn' }),
    'node:widgets': api(),
    'node:widgets#turn': api(),
    'node:widgets#newer': api({ added: NEW }),
    'global#FrobSignal': api({ added: NEW }),
  };
  const ways = async (known: Readonly<Record<string, ApiFacts>>, code: string) => {
    const { breaks } = await judged(known, [added(code)], { facts: factsOf(known, { globals: ['FrobSignal'] }) });
    return breaks.map(({ rule, key, approved_way }) => ({ rule: rule.id, key, ...approved_way }));
  };
  const way = (key: string, text: string, example?: string) => ({
    rule: 'atlas/api-availability',
    key,
    text,
    ...(example === undefined ? {} : { example }),
  });
  const importThenTest = (module: string, member: string) =>
    way(`${module}#${member}`, WORDING.importThenTest, `import * as api from '${module}';\nif (typeof api.${member} !== 'undefined') api.${member};`);

  // No test for a member helps where the module itself is not there, however the module was loaded.
  const member = way('node:gears#turn', WORDING.loadThenTest);
  const both = [way('node:gears', WORDING.loadThenTest), member];
  // A load that binds no name is a use of the member alone.
  for (const [code, found] of [
    ["import { turn } from 'node:gears';\nturn();", [member]],
    ["import * as gears from 'node:gears';\ngears.turn();", both],
    ["require('node:gears').turn();", [member]],
    ["const gears = require('node:gears');\ngears.turn();", both],
    ["(await import('node:gears')).turn();", [member]],
    ["const gears = await import('node:gears');\ngears.turn();", both],
  ] as const) {
    assert.deepEqual(await ways(apis, `${code}\n`), found, code);
  }

  // A member that came later than its module keeps its way.
  assert.deepEqual(await ways(apis, "import { newer } from 'node:widgets';\nnewer();\n"), [importThenTest('node:widgets', 'newer')]);
  // Where no fact knows the module, the way is that of today.
  const { 'node:gears': _unknown, ...unnamed } = apis;
  assert.deepEqual(await ways(unnamed, "import { turn } from 'node:gears';\nturn();\n"), [importThenTest('node:gears', 'turn')]);
  assert.deepEqual(await ways(unnamed, "require('node:gears').turn();\n"), [way('node:gears#turn', WORDING.availability)]);
  // A global has no module.
  assert.deepEqual(await ways(apis, `${LOADS}FrobSignal();\n`), [way('global#FrobSignal', WORDING.availability)]);
  // A removed member still names what Node names instead.
  assert.deepEqual(await ways(apis, "require('node:gears').spun();\n"), [way('node:gears#spun', 'Use node:widgets#turn instead.')]);
  // The module is asked about in the range that the use is judged with.
  const tested = (code: string): string => `import semver from 'semver';\nif (semver.gte(process.versions.node, '24.0.0')) {\n  ${code}\n}\n`;
  assert.deepEqual(await ways(apis, tested("(await import('node:gears')).late();")), [way('node:gears#late', WORDING.availability)]);

  // The printed way, written back, passes.
  assert.deepEqual(await ways(apis, tested("const gears = await import('node:gears');\n  gears.turn();")), []);
  const [printed] = await ways(apis, "import { newer } from 'node:widgets';\nnewer();\n");
  assert.deepEqual(await ways(apis, `${printed?.example}\n`), []);
});

test('a missing member names the level of the module that its way loads', async () => {
  // Only a line above the range's lowest documents these members, and no line of the range gives them a level.
  const late = api({ added: ['24.5.0'], stability: null, stability_from: null });
  const gears = api({ stability: '1', version: '24.50.0', source: 'https://docs.example.invalid/api/gears.json' });
  const apis = {
    'node:gears': gears,
    'node:gears#late': late,
    'node:gears#later': late,
    'node:gears#marked': api({ added: ['24.5.0'], stability: '1.1' }),
    'node:gears#paged': api({ added: ['24.5.0'], stability: '1', stability_from: 'page' }),
    'node:gears#bright': api({ stability: '1.1' }),
    'node:widgets#marked': api({ added: ['24.5.0'], stability: '1.1' }),
    'node:gears#spun': api({ added: NEW, removed: ['24.0.0'], stability: null, stability_from: null, replacement: 'node:widgets#turn' }),
    'node:gears#lost': api({ added: ['0.0.0'], removed: ['22.0.0'], stability: null, stability_from: null, gone: true }),
    'node:widgets': api(),
    'node:widgets#turn': api(),
    'node:widgets#late': late,
    'global#FrobSignal.late': late,
  };
  const said = async (code: string, asked: Asked = {}, known: Readonly<Record<string, ApiFacts>> = apis) =>
    told(known, code, { facts: factsOf(known, { globals: ['FrobSignal'] }), ...asked });
  const unsaid = (key: string): string => `api-availability ${key} ${WORDING.availability}`;
  const tested = `api-availability node:gears#late ${WORDING.importThenTest}`;
  const module = `experimental-api node:gears ${ANY_WAY}`;

  // Every way that keeps the member loads the module, so both are told at once.
  for (const [code, way] of [
    ["import { late } from 'node:gears';\nlate();", tested],
    ["export { late } from 'node:gears';", tested],
    ["const { late } = require('node:gears');\nlate();", unsaid('node:gears#late')],
    ["const { late } = await import('node:gears');\nlate();", unsaid('node:gears#late')],
    ["require('node:gears').late();", unsaid('node:gears#late')],
    ["(await import('node:gears')).late();", unsaid('node:gears#late')],
  ] as const) {
    assert.deepEqual(await said(`${code}\n`), { breaks: [way, module], advice: [] }, code);
  }
  const { breaks } = await judged(apis, [added("import { late } from 'node:gears';\nlate();\n")]);
  assert.deepEqual(breaks[1]?.facts, [
    {
      statement: 'node:gears has stability 1 (experimental) in Node 24.50.0.',
      citation: { source: gears.source, url: gears.source, read_at_version: '24.50.0', read_at: '2026-12-23' },
    },
  ]);

  // The printed way, written back, is refused by what the first refusal named and by nothing else.
  const printed = `${breaks[0]?.approved_way.example ?? ''}\n`;
  assert.deepEqual(await said(printed), { breaks: [module], advice: [] });
  const read = readExceptionConcept(
    'gears',
    '---\ntype: Rule Exception\nx-atlas-exception:\n  rule: atlas/experimental-api\n  api: "node:gears"\ngenerated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\nverified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n---\nUntil the rewrite.\n',
  );
  assert.ok(read.ok, JSON.stringify(read));
  const rules = { ...emptyRuleSet(), exceptions: [{ id: 'gears', scope: 'repository' as const, concept: read.value }] };
  const input = { lane: 'fast', enforcing: true, changes: [added(printed)], platform: 'node', engines: RANGE, rules, today: '2026-12-24' } as const;
  const excused = await judge(input, { facts: factsOf(apis), analyser });
  assert.deepEqual([excused.breaks, excused.advice, excused.allowed.length], [[], [], 1]);

  // One finding for the module, whichever member comes first, and beside the module's own import.
  for (const code of [
    "import { late, later } from 'node:gears';\nlate();\nlater();",
    "import { later, late } from 'node:gears';\nlater();\nlate();",
    "import * as gears from 'node:gears';\ngears.late();",
    "const gears = require('node:gears');\ngears.late();",
  ]) {
    const { breaks } = await said(`${code}\n`);
    assert.deepEqual(breaks.filter((each) => each.startsWith('experimental')), [module], code);
  }

  // A member with a level of its own is told with it and with its module's: the way loads the module all the same.
  const marked = `experimental-api node:gears#marked ${ANY_WAY}`;
  const gone = `api-availability node:gears#marked ${WORDING.importThenTest}`;
  const taken = await judged(apis, [added("import { marked } from 'node:gears';\nmarked();\n")]);
  assert.deepEqual(taken.breaks.map(short), [gone, module, marked]);
  assert.deepEqual(await said(`${taken.breaks[0]?.approved_way.example ?? ''}\n`), { breaks: [module, marked], advice: [] });
  // Where the member's level is its module's page's, that is the one finding about the module, and it counts one use.
  const paged = await judged(apis, [added("require('node:gears').paged();\n")]);
  assert.deepEqual(paged.breaks.map(short), [unsaid('node:gears#paged'), module]);
  assert.equal(paged.breaks[1]?.uses, 1);
  assert.deepEqual(await said("const { marked = other } = require('node:gears');\n"), {
    breaks: [marked],
    advice: [unsaid('node:gears#marked'), module],
  });
  const same = "require('node:gears').marked();\n";
  const stood = await judged(apis, [{ path: 'src/x.ts', before: same, after: `${same}export const n = 1;\n` }]);
  assert.deepEqual([stood.breaks, stood.advice.map(short)], [[], [unsaid('node:gears#marked'), module, marked]]);
  // A member that the range has, or that a test keeps to the versions that have it, keeps its own level alone.
  assert.deepEqual(await said("require('node:gears').bright();\n"), { breaks: [`experimental-api node:gears#bright ${ANY_WAY}`], advice: [] });
  const kept = "import semver from 'semver';\nif (semver.gte(process.versions.node, '24.5.0')) require('node:gears').marked();\n";
  assert.deepEqual(await said(kept), { breaks: [marked], advice: [] });
  assert.deepEqual(await said("require('node:widgets').marked();\n"), {
    breaks: [unsaid('node:widgets#marked'), `experimental-api node:widgets#marked ${ANY_WAY}`],
    advice: [],
  });
  // A way that loads nothing of the module gains nothing.
  assert.deepEqual(await said("require('node:gears').spun();\n"), { breaks: ['api-availability node:gears#spun Use node:widgets#turn instead.'], advice: [] });
  assert.deepEqual(await said("require('node:gears').lost();\n"), { breaks: [`api-availability node:gears#lost ${WORDING.gone}`], advice: [] });
  // Neither does a member of a module that is stable or that no fact knows, nor one of a global.
  assert.deepEqual(await said("require('node:widgets').late();\n"), { breaks: [unsaid('node:widgets#late')], advice: [] });
  const { 'node:gears': _unknown, ...unnamed } = apis;
  assert.deepEqual(await said("require('node:gears').late();\n", {}, unnamed), { breaks: [unsaid('node:gears#late')], advice: [] });
  assert.deepEqual(await said(`${LOADS}FrobSignal.late();\n`), { breaks: [unsaid('global#FrobSignal.late')], advice: [] });

  // Where availability is only advice, so is what stands beside it.
  for (const code of [
    "const { late = other } = require('node:gears');",
    "require('node:gears').late?.fast;",
    "require('node:gears').late = other;",
  ]) {
    assert.deepEqual(await said(`${code}\n`), { breaks: [], advice: [unsaid('node:gears#late'), module] }, code);
  }
  // Where availability finds nothing or can not be judged, nothing is added.
  const guarded = "import semver from 'semver';\nif (semver.gte(process.versions.node, '24.5.0')) require('node:gears').late();\n";
  assert.deepEqual(await said(guarded), NOTHING);
  assert.deepEqual(await said("require('node:gears').late();\n", { facts: factsOf(apis, { ready: [22, 23] }) }), NOTHING);
  assert.deepEqual(await said("require('node:gears').late();\n", { engines: null }), NOTHING);
});

test("a member that no line of the range describes is told with its module's level", async () => {
  const none = { stability: null, stability_from: null, undescribed: true } as const;
  const gears = api({ stability: '1', version: '24.50.0' });
  const apis = {
    'node:gears': gears,
    'node:gears#fresh': api(none),
    'node:gears#late': api({ ...none, added: NEW }),
    'node:gears#spun': api({ ...none, added: NEW, removed: ['24.0.0'], replacement: 'node:widgets#turn' }),
    'node:gears#unread': api({ stability: null, stability_from: null }),
    'node:widgets': api(),
    'node:widgets#fresh': api(none),
    'node:widgets#turn': api(),
    'node:widgets#old': api({ stability: '0', replacement: 'node:gears#fresh' }),
  };
  const said = (code: string, asked: Asked = {}) => told(apis, code, asked);
  const module = `experimental-api node:gears ${ANY_WAY}`;
  const taken = "const { fresh } = require('node:gears');\nfresh();\n";

  // No guard excuses it, as none excuses a level of its own.
  for (const code of [
    "import { fresh } from 'node:gears';\nfresh();",
    "export { fresh } from 'node:gears';",
    "require('node:gears').fresh();",
    "import semver from 'semver';\nif (semver.gte(process.versions.node, '22.0.0')) require('node:gears').fresh();",
    "const gears = require('node:gears');\nif (gears.fresh) gears.fresh();",
    "try { require('node:gears').fresh(); } catch {}",
  ]) {
    assert.deepEqual(await said(`${code}\n`), { breaks: [module], advice: [] }, code);
  }
  const { breaks } = await judged(apis, [added(taken)]);
  assert.deepEqual(breaks[0]?.facts.map((fact) => fact.statement), ['node:gears has stability 1 (experimental) in Node 24.50.0.']);

  // A member that is missing on the range: the two findings it had, and the module once.
  assert.deepEqual(await said("require('node:gears').late();\n"), { breaks: [`api-availability node:gears#late ${WORDING.availability}`, module], advice: [] });
  assert.deepEqual(await said("require('node:gears').late?.fast;\n"), {
    breaks: [],
    advice: [`api-availability node:gears#late ${WORDING.availability}`, module],
  });
  // A stable module, a member that a line of the range describes, and a removed API with a way elsewhere gain nothing.
  assert.deepEqual(await said("require('node:widgets').fresh();\n"), NOTHING);
  assert.deepEqual(await said("require('node:gears').unread();\n"), NOTHING);
  assert.deepEqual(await said("require('node:gears').spun();\n"), { breaks: ['api-availability node:gears#spun Use node:widgets#turn instead.'], advice: [] });
  // It is no replacement to send an agent to.
  assert.deepEqual(await said("require('node:widgets').old();\n"), { breaks: [], advice: [`deprecated-api node:widgets#old ${WORDING.notDeprecated}`] });

  // Newer lines that are not held take nothing from it; without a line of the range nothing says that none describes it.
  const some = (ready: readonly number[], reached: readonly number[]): Asked => ({ facts: { ...factsOf(apis, { ready }), reached } });
  assert.deepEqual(await said(taken, some([22], [22])), { breaks: [module], advice: [] });
  assert.deepEqual(await said(taken, some([23, 24], [22, 23])), NOTHING);

  const read = readExceptionConcept(
    'gears',
    '---\ntype: Rule Exception\nx-atlas-exception:\n  rule: atlas/experimental-api\n  api: "node:gears"\ngenerated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\nverified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n---\nUntil the rewrite.\n',
  );
  assert.ok(read.ok, JSON.stringify(read));
  const rules = { ...emptyRuleSet(), exceptions: [{ id: 'gears', scope: 'repository' as const, concept: read.value }] };
  const input = { lane: 'fast', enforcing: true, changes: [added(taken)], platform: 'node', engines: RANGE, rules, today: '2026-12-24' } as const;
  const excused = await judge(input, { facts: factsOf(apis), analyser });
  assert.deepEqual([excused.breaks, excused.advice, excused.allowed.length], [[], [], 1]);
});

test('a name that the facts do not know has the level of its experimental module', async () => {
  const gears = api({ stability: '1', version: '24.50.0' });
  const apis = {
    'node:gears': gears,
    'node:gears#fresh': api({ stability: null, stability_from: null, undescribed: true }),
    'node:gears#bright': api(),
    'node:gears#dim': api({ stability: null, stability_from: null }),
    'node:widgets': api(),
    'node:process': api({ stability: null, stability_from: null }),
  };
  const found = async (code: string) => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`)]);
    return [...breaks, ...advice].map(({ rule, key, uses, approved_way, facts }) => ({ rule: rule.id, key, uses, approved_way, facts }));
  };
  const module = `experimental-api node:gears ${ANY_WAY}`;

  // It is answered as a member of the module that the facts know: the same finding, the same count, the same way.
  for (const code of [
    "import { NAME } from 'node:gears';\nNAME();",
    "import { NAME } from 'node:gears';\nnew NAME();",
    "import { NAME } from 'node:gears';\nNAME.from([]);",
    "const { NAME } = require('node:gears');\nNAME();",
    "const { NAME } = await import('node:gears');\nNAME();",
    "require('node:gears').NAME();",
    "require('node:gears').NAME.deep.er();",
    "new (require('node:gears').NAME)();",
    "const gears = require('node:gears');\nif (gears.NAME) gears.NAME();",
    "const gears = require('node:gears');\nif (typeof gears.NAME === 'function') gears.NAME();",
    "const gears = require('node:gears');\nif ('NAME' in gears) gears.NAME();",
    "const gears = require('node:gears');\ngears.NAME?.();",
    "try { require('node:gears').NAME(); } catch {}",
    "import semver from 'semver';\nif (semver.gte(process.versions.node, '24.0.0')) require('node:gears').NAME();",
  ]) {
    const known = await found(code.replaceAll('NAME', 'fresh'));
    assert.deepEqual(await found(code.replaceAll('NAME', 'nope')), known, code);
    assert.deepEqual(known.map(({ rule, key }) => `${rule} ${key}`), ['atlas/experimental-api node:gears'], code);
  }
  assert.deepEqual((await found("require('node:gears').nope();")).map(({ uses }) => uses), [1]);
  const { breaks } = await judged(apis, [added("require('node:gears').nope();\n")]);
  assert.deepEqual(breaks[0]?.facts.map((fact) => fact.statement), ['node:gears has stability 1 (experimental) in Node 24.50.0.']);

  // A member with a level of its own, or whose level is not read, keeps it, and so does what is below it.
  for (const code of [
    "require('node:gears').bright();",
    "require('node:gears').bright.deeper();",
    "new (require('node:gears').bright)();",
    "require('node:gears').dim.deeper();",
    // Neither a stable module, one without a level, nor one that no fact knows gives a name anything.
    "require('node:widgets').nope();",
    "require('node:process').nope();",
    "require('node:unheard').nope();",
    'process.nope();',
  ]) {
    assert.deepEqual(await told(apis, `${code}\n`), NOTHING, code);
  }
  const { 'node:gears': _unknown, ...unnamed } = apis;
  assert.deepEqual(await told(unnamed, "require('node:gears').nope();\n"), NOTHING);
  assert.deepEqual(await told(apis, `${LOADS}FrobSignal.nope();\n`, { facts: factsOf(apis, { globals: ['FrobSignal'] }) }), NOTHING);
  // A type loads nothing.
  for (const code of ["import type { nope } from 'node:gears';", "import { type nope } from 'node:gears';\nlet n: nope;"]) {
    assert.deepEqual(await told(apis, `${code}\n`), NOTHING, code);
  }
  // Without a range, or without a line of it, nothing says that the module's level is the name's.
  assert.deepEqual(await told(apis, "require('node:gears').nope();\n", { engines: null, facts: factsOf(apis, { needed: [] }) }), NOTHING);
  assert.deepEqual(await told(apis, "require('node:gears').nope();\n", { facts: factsOf(apis, { ready: [22, 23] }) }), NOTHING);

  // An installed mark says what it said, and the module's level stands beside it. Below a member with a level of its own
  // the mark is alone.
  const marking = (marked: string): Asked => ({
    facts: { ...factsOf(apis), types: { sdks: ['typescript:0.0.0'], deprecated: (key) => (key === marked ? api({ stability: '0' }) : null) } },
  });
  const mark = (key: string): string => `deprecated-api ${key} ${WORDING.notMarked}`;
  assert.deepEqual(await told(apis, "require('node:gears').nope();\n", marking('node:gears#nope')), {
    breaks: [module],
    advice: [mark('node:gears#nope')],
  });
  assert.deepEqual(await told(apis, "require('node:gears').bright.old();\n", marking('node:gears#bright.old')), {
    breaks: [],
    advice: [mark('node:gears#bright.old')],
  });
});

test('a name without an entry blocks only as a value', async () => {
  const gears = api({ stability: '1', version: '24.50.0' });
  const apis = {
    'node:gears': gears,
    'node:gears#Wheel': api(),
    'node:gears#fresh': api({ stability: null, stability_from: null, undescribed: true }),
  };
  const module = `experimental-api node:gears ${ANY_WAY}`;
  const said = async (code: string, file: string) => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`, file)]);
    return { breaks: breaks.map(short), advice: advice.map(short) };
  };
  const typed = ['src/x.ts', 'src/x.mts', 'src/x.cts'];
  const plain = ['src/x.js', 'src/x.mjs'];
  const taken = (code: string): string => `import { spin } from 'node:gears';\n${code}`;

  // `Options` has no entry and may be a type: the import is advice.
  for (const code of [
    'const o: Options = {}; new Wheel(o);',
    'interface Wide extends Options {}',
    'export class Frame implements Options {}',
    'const all: Array<Options> = [];',
    'let kind: typeof Options;',
    'const o = {} as Options;',
    'const o = {} satisfies Options;',
    'function f(o?: Options): Options { return o!; }',
    'export type Wider = Options & { teeth: number };',
    'export type { Options };',
  ]) {
    for (const file of typed) {
      assert.deepEqual(await said(`import { Wheel, Options } from 'node:gears';\n${code}`, file), { breaks: [], advice: [module] }, `${file} ${code}`);
    }
  }

  // Never used, only handed on, or shadowed where it is used: nothing shows a value.
  for (const code of [
    "import { spin } from 'node:gears';",
    "export { spin } from 'node:gears';",
    taken('export { spin };'),
    taken('export { spin as whirl };'),
    taken('export default spin;'),
    taken('export = spin;'),
    taken('import whirl = spin;'),
    taken('export declare class Fast extends spin {}'),
    taken('declare abstract class Fast extends spin {}'),
    taken('export function f(spin: () => void) { spin(); }'),
    taken('{ const spin = 1; run(spin); }'),
    taken('try { run(); } catch (spin) { run(spin); }'),
  ]) {
    for (const file of typed) assert.deepEqual(await said(code, file), { breaks: [], advice: [module] }, `${file} ${code}`);
  }

  // Where only a value can stand, it is one.
  for (const code of [
    'spin();',
    'spin.x();',
    'new spin();',
    'const f = spin;',
    'run(spin);',
    'export class Fast extends spin {}',
    'spin`teeth`;',
    'export const all = { spin };',
    '@spin class Frame {}',
    "if (typeof spin === 'function') run();",
    'const f = spin as unknown;',
    'export default spin();',
  ]) {
    for (const file of typed) assert.deepEqual(await said(taken(code), file), { breaks: [module], advice: [] }, `${file} ${code}`);
  }

  // JavaScript has no types, a load takes values, and a name with an entry is judged as before.
  for (const file of plain) {
    for (const code of ["import { spin } from 'node:gears';", "export { spin } from 'node:gears';"]) {
      assert.deepEqual(await said(code, file), { breaks: [module], advice: [] }, `${file} ${code}`);
    }
  }
  for (const file of [...typed, ...plain]) {
    for (const code of ["const { spin } = require('node:gears');", "const { spin } = await import('node:gears');", "import { fresh } from 'node:gears';"]) {
      assert.deepEqual(await said(code, file), { breaks: [module], advice: [] }, `${file} ${code}`);
    }
  }
  assert.deepEqual(await said("import { Wheel } from 'node:gears';\nnew Wheel();", 'src/x.ts'), NOTHING);

  // The first use as a value is a new one, though the import stood before.
  const before = "import { spin } from 'node:gears';\n";
  const { breaks } = await judged(apis, [{ path: 'src/x.ts', before, after: `${before}spin();\n` }]);
  assert.deepEqual(breaks.map(short), [module]);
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

test('a constructor with two replacements names both', async () => {
  const [made, from, alloc] = ['global#Buffer.new', 'global#Buffer.from', 'global#Buffer.alloc'];
  const apis = { [made]: api({ stability: '0', replacement: from }), [from]: api(), [alloc]: api() };
  const said = (over: Readonly<Record<string, ApiFacts>>, code: string) => told(over, code, { facts: factsOf(over, { globals: ['Buffer'] }) });
  const broken = (key: string, way: string) => ({ breaks: [`deprecated-api ${key} ${way}`], advice: [] });

  assert.deepEqual(await said(apis, 'new Buffer(5);\n'), broken(made, `Use ${from} instead, or ${alloc} for a size.`));
  // What makes one of a size is named only where the range has it.
  assert.deepEqual(await said({ ...apis, [alloc]: api({ added: NEW }) }, 'new Buffer(5);\n'), broken(made, `Use ${from} instead.`));
  // And only where the finding is about making one.
  const other = { 'global#Buffer.slow': api({ stability: '0', replacement: from }), [from]: api(), [alloc]: api() };
  assert.deepEqual(await said(other, 'Buffer.slow(5);\n'), broken('global#Buffer.slow', `Use ${from} instead.`));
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

test('a JavaScript built-in is the approved way where every allowed Node has it', async () => {
  const IS_LIST = 'node:widgets#isCogList';
  const IS_JAM = 'node:widgets#isJam';
  const IS_ODD = 'node:widgets#isOdd';
  const apis = {
    [IS_LIST]: api({ stability: '0', replacement: 'global#Array.isArray' }),
    [IS_JAM]: api({ stability: '0', replacement: 'global#Error.isError' }),
    // Neither a row nor a built-in of the table stands for this one.
    [IS_ODD]: api({ stability: '0', replacement: 'global#Array.sorted' }),
  };
  const since = new Map([
    ['global#Array.isArray', '0.1.14'],
    ['global#Error.isError', '24.0.0'],
  ]);
  const facts: FactsPort = { ...factsOf(apis), builtinSince: (key) => since.get(key) ?? null };
  const advised = (key: string) => ({ breaks: [], advice: [`deprecated-api ${key} Use an API that Node does not mark as deprecated.`] });
  const denied = (key: string, way: string) => ({ breaks: [`deprecated-api ${key} Use ${way} instead.`], advice: [] });
  const code = (name: string): string => `${NS}widgets.${name}(x);\n`;

  for (const engines of ['>=22.0.0', '>=24.0.0', null]) {
    const asked = { facts, engines };
    assert.deepEqual(await told(apis, code('isCogList'), asked), denied(IS_LIST, 'global#Array.isArray'), String(engines));
    const jam = engines === '>=22.0.0' ? advised(IS_JAM) : denied(IS_JAM, 'global#Error.isError');
    assert.deepEqual(await told(apis, code('isJam'), asked), jam, String(engines));
    assert.deepEqual(await told(apis, code('isOdd'), asked), advised(IS_ODD), String(engines));
    // The built-in itself is no API of Node's, so its use is never judged.
    assert.deepEqual(await told(apis, 'Array.isArray(x);\n', asked), NOTHING);
  }

  // A use that was there before the change stays advice (D-02).
  const before = code('isCogList');
  const older = await judged(apis, [{ path: 'src/x.ts', before, after: `${before}export const n = 1;\n` }], { facts });
  assert.deepEqual(older.breaks, []);
  assert.deepEqual(older.advice.map(short), [`deprecated-api ${IS_LIST} Use global#Array.isArray instead.`]);
  assert.equal(older.advice[0]?.already_there, true);

  // Facts that say nothing of built-ins behave as before.
  assert.deepEqual(await told(apis, before), advised(IS_LIST));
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
  const { breaks } = await told(apis, "import 'node:widgets';\nnew FrobSignal();\n", { facts });
  assert.deepEqual(breaks, [`experimental-api global#FrobSignal ${ANY_WAY}`]);
});

const SIGNAL = 'global#FrobSignal';
const NEW_SIGNAL = 'new FrobSignal();\n';
const LOADS = "import 'node:widgets';\n";
const BROWSERS = 'In a file that loads no Node module this is only advice: browsers have this global too.';

/** A global that is no stable API, one of Node's own, and a stable function of a Node module. */
const SHARED = { [SIGNAL]: api({ stability: '1' }), 'global#Buffer.frob': api({ stability: '1' }), [SPIN]: api() };
const GLOBALS = ['FrobSignal', 'Buffer'];
const shared = (apis: Readonly<Record<string, ApiFacts>> = SHARED): Asked => ({ facts: factsOf(apis, { globals: GLOBALS }) });

test('a global that browsers have too blocks only where a Node module is loaded', async () => {
  const alone = await told(SHARED, NEW_SIGNAL, shared());
  assert.deepEqual(alone, { breaks: [], advice: [`experimental-api ${SIGNAL} ${ANY_WAY} ${BROWSERS}`] });

  for (const load of [
    LOADS,
    "import { spin } from 'widgets';\n",
    "export * from 'node:widgets';\n",
    "const w = require('node:widgets');\n",
    "await import('node:widgets');\n",
    "import('node:widgets').then(run);\n",
  ]) {
    const found = await told(SHARED, `${load}${NEW_SIGNAL}`, shared());
    assert.deepEqual(found, { breaks: [`experimental-api ${SIGNAL} ${ANY_WAY}`], advice: [] }, load);
  }
  // A type, a member of `process` and a module that is not Node's load no Node module.
  for (const other of ["import type { Spin } from 'node:widgets';\n", 'process.version;\n', "import ui from 'example-ui';\n"]) {
    assert.deepEqual(await told(SHARED, `${other}${NEW_SIGNAL}`, shared()), alone, other);
  }

  // The same for a missing API, for a deprecated one with a replacement and for a member of the global.
  const others: readonly { readonly rule: string; readonly key: string; readonly code: string; readonly apis: Readonly<Record<string, ApiFacts>> }[] = [
    { rule: 'api-availability', key: SIGNAL, code: NEW_SIGNAL, apis: { [SIGNAL]: api({ added: NEW }) } },
    { rule: 'deprecated-api', key: SIGNAL, code: NEW_SIGNAL, apis: { ...SHARED, [SIGNAL]: api({ stability: '0', replacement: SPIN }) } },
    { rule: 'experimental-api', key: `${SIGNAL}.parse`, code: 'FrobSignal.parse(x);\n', apis: { [`${SIGNAL}.parse`]: api({ stability: '1' }) } },
  ];
  for (const { rule, key, code, apis } of others) {
    const front = await judged(apis, [added(code)], shared(apis));
    assert.deepEqual(front.breaks, [], rule);
    assert.deepEqual(front.advice.map((found) => [found.rule.id, found.key]), [[`atlas/${rule}`, key]], rule);
    assert.ok(front.advice[0]?.approved_way.text.endsWith(` ${BROWSERS}`), rule);
    const server = await judged(apis, [added(`${LOADS}${code}`)], shared(apis));
    assert.deepEqual(server.breaks.map((found) => [found.rule.id, found.key]), [[`atlas/${rule}`, key]], rule);
  }

  // Node's own globals are judged in every file.
  assert.deepEqual((await told(SHARED, 'Buffer.frob();\n', shared())).breaks, [`experimental-api global#Buffer.frob ${ANY_WAY}`]);

  // A finding that would block on its own says how many uses it stands for.
  const twice = await judged(SHARED, [added(`${LOADS}${NEW_SIGNAL}${NEW_SIGNAL}`)], shared());
  assert.deepEqual(twice.breaks.map((found) => found.uses), [2]);
  const front = await judged(SHARED, [added(`${NEW_SIGNAL}${NEW_SIGNAL}`)], shared());
  assert.deepEqual(front.advice.map((found) => [found.uses, found.shared]), [[2, true]]);

  // Judgements that run together each answer for their own text.
  const together = await Promise.all([NEW_SIGNAL, `${LOADS}${NEW_SIGNAL}`, NEW_SIGNAL].map((code) => judged(SHARED, [added(code)], shared())));
  assert.deepEqual(together.map((found) => [found.breaks.length, found.advice.length]), [[0, 1], [1, 0], [0, 1]]);
});

const META = 'In a file that loads no Node module this is only advice: browsers and bundlers have `import.meta` too.';

test('import.meta blocks where a Node module is loaded, and what no browser has blocks everywhere', async () => {
  const meta = (name: string): string => `global#import.meta.${name}`;
  const experimental = api({ stability: '1' });
  const apis = {
    [meta('spin')]: experimental,
    [meta('main')]: experimental,
    [meta('dirname')]: experimental,
    [meta('filename')]: experimental,
    [meta('turn')]: api({ added: NEW }),
  };
  const asked: Asked = { facts: factsOf(apis, { globals: ['import.meta'] }) };
  const found = (name: string, ...more: string[]): string => [`experimental-api ${meta(name)} ${ANY_WAY}`, ...more].join(' ');

  assert.deepEqual(await told(apis, 'import.meta.spin;\n', asked), { breaks: [], advice: [found('spin', META)] });
  assert.deepEqual(await told(apis, `${LOADS}import.meta.spin;\n`, asked), { breaks: [found('spin')], advice: [] });
  // No browser has these three, so they are judged in every file (D-56).
  for (const name of ['main', 'dirname', 'filename']) {
    assert.deepEqual(await told(apis, `import.meta.${name};\n`, asked), { breaks: [found(name)], advice: [] }, name);
  }
  assert.deepEqual(await told(apis, `${LOADS}if (import.meta.turn) import.meta.turn();\n`, asked), NOTHING);
});

test('a member below a known API is a use of that API', async () => {
  const turn = 'node:widgets#turn';
  const gone = api({ stability: '0', replacement: turn });
  const apis = { [SPIN]: gone, [turn]: api() };
  const denied = `deprecated-api ${SPIN} Use ${turn} instead.`;
  const counted = async (code: string): Promise<unknown> =>
    (await judged(apis, [added(`${NS}${code}\n`)])).breaks.map((found) => [found.rule.id, found.key, found.uses]);
  const once = [['atlas/deprecated-api', SPIN, 1]];

  assert.deepEqual(await told(apis, `${NS}widgets.spin.fast;\n`), { breaks: [denied], advice: [] });
  // Several members that one expression reads are one use, in whatever order they stand.
  assert.deepEqual(await counted('const { spin: { fast, slow } } = widgets;'), once);
  assert.deepEqual(await counted('const { spin: { slow, fast } } = widgets;'), once);
  assert.deepEqual(await counted('widgets.spin.fast;\nwidgets.spin.slow;'), [['atlas/deprecated-api', SPIN, 2]]);
  // A key that has facts is judged by them and never by what stands above it.
  const fast = 'node:widgets#spin.fast';
  assert.deepEqual(await told({ ...apis, [fast]: api() }, `${NS}widgets.spin.fast;\n`), NOTHING);
  assert.deepEqual(await told({ ...apis, [fast]: api({ stability: '1' }) }, `${NS}widgets.spin.fast;\n`), {
    breaks: [`experimental-api ${fast} ${ANY_WAY}`],
    advice: [],
  });
  // An installed mark knows a key as Node's data does.
  const marking = (marked: string): FactsPort => ({
    ...factsOf({ [turn]: api() }),
    types: { sdks: ['typescript:0.0.0'], deprecated: (key) => (key === marked ? gone : null) },
  });
  assert.deepEqual(await told(apis, `${NS}widgets.spin.fast;\n`, { facts: marking(SPIN) }), { breaks: [denied], advice: [] });

  // A guard of the API that is judged excuses a missing one as elsewhere.
  const newer = { [SPIN]: api({ added: NEW }) };
  const lacking = await judged(newer, [added(`${NS}widgets.spin.fast;\n`)]);
  assert.deepEqual(lacking.breaks.map((found) => [found.rule.id, found.key]), [['atlas/api-availability', SPIN]]);
  assert.deepEqual(await told(newer, `${NS}if (widgets.spin) widgets.spin.fast;\n`), NOTHING);
  const optional = await told(newer, `${NS}widgets.spin?.fast;\n`);
  assert.deepEqual([optional.breaks, optional.advice.length], [[], 1]);
  // A test of the member below says the API is there, so what it guards is no break.
  assert.deepEqual((await told(newer, `${NS}if (widgets.spin?.fast) widgets.spin.fast();\n`)).breaks, []);

  // Files that are judged together do not share which expressions were read.
  const code = `${NS}widgets.spin.fast;\n`;
  const both = await judged(apis, [added(code, 'src/a.ts'), added(code, 'src/b.ts')]);
  assert.deepEqual(placed(both.breaks), [`src/a.ts deprecated-api ${SPIN}`, `src/b.ts deprecated-api ${SPIN}`]);
});

test('a Node module that is loaded later makes no older use new', async () => {
  const loaded = await judged(SHARED, [{ path: 'src/x.ts', before: NEW_SIGNAL, after: `${LOADS}${NEW_SIGNAL}` }], shared());
  assert.deepEqual(loaded.breaks, []);
  assert.deepEqual(placed(loaded.advice), [`src/x.ts experimental-api ${SIGNAL} (already there)`]);
  const more = await judged(SHARED, [{ path: 'src/x.ts', before: NEW_SIGNAL, after: `${LOADS}${NEW_SIGNAL}${NEW_SIGNAL}` }], shared());
  assert.deepEqual(placed(more.breaks), [`src/x.ts experimental-api ${SIGNAL}`]);

  // One change of a front-end file and a server file: the server's use alone is a break.
  const both = await judged(SHARED, [added(NEW_SIGNAL, 'src/page.ts'), added(`${LOADS}${NEW_SIGNAL}`, 'src/server.ts')], shared());
  assert.deepEqual(placed(both.breaks), [`src/server.ts experimental-api ${SIGNAL}`]);
  assert.deepEqual(placed(both.advice), [`src/page.ts experimental-api ${SIGNAL}`]);
});

test('the required-reason family is listed and applies to no node platform', () => {
  const required = BUILTIN_FAMILIES.find((family) => family.id === 'atlas/required-reason-api');
  assert.ok(required !== undefined);
  assert.ok(required.platforms.length > 0 && !required.platforms.includes('node'));
  assert.deepEqual(
    BUILTIN_FAMILIES.map((family) => [family.id, family.class]),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api', 'atlas/required-reason-api'].map((id) => [id, 'exact_fact']),
  );
  // The deprecated rule has a part for Node's data and one for the installed declarations.
  assert.deepEqual(
    FAMILIES.filter((family) => family.platforms.includes('node')).map((family) => family.id),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api', 'atlas/deprecated-api'],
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

/** Line numbers aside, what a finding is: its rule, key and file, and whether it was there before. */
const placed = (findings: readonly Finding[]): string[] =>
  findings.map(({ rule, key, path: file, already_there }) =>
    `${file} ${rule.id.replace('atlas/', '')} ${key}${already_there === true ? ' (already there)' : ''}`);

const EXPERIMENTAL = { [SPIN]: api({ stability: '1' }) };
const USES = `${NS}widgets.spin();\n`;
const held = (file: string, before: string | null, after: string | null): FileChange => ({ path: file, before, after });
const UNCHECKED = (reason: string, ...rules: string[]) => rules.map((rule) => ({ rule_id: `atlas/${rule}`, reason }));
const EVERY = ['api-availability', 'deprecated-api', 'experimental-api'];
const ALL_CHECKED = EVERY.map((rule) => `atlas/${rule}`);
/** What a judgement says of exceptions and lowered rules when there are none. */
const UNTOUCHED = { allowed: [], review: [], ended: [], refused: [] };

test('a moved file brings no new break', async () => {
  const moved = await judged(EXPERIMENTAL, [held('src/a.ts', USES, null), held('src/b.ts', null, USES)]);
  assert.deepEqual(placed(moved.breaks), []);
  assert.deepEqual(placed(moved.advice), [`src/b.ts experimental-api ${SPIN} (already there)`]);
  // A use taken from one file into another is not new either.
  const carried = await judged(EXPERIMENTAL, [held('src/a.ts', USES, NS), held('src/b.ts', NS, USES)]);
  assert.deepEqual(placed(carried.breaks), []);
  // One more than there was is new, in the file that gained it.
  const more = await judged(EXPERIMENTAL, [held('src/a.ts', USES, null), held('src/b.ts', null, `${USES}widgets.spin();\n`)]);
  assert.deepEqual(placed(more.breaks), [`src/b.ts experimental-api ${SPIN}`]);
});

test('what was there already is advice, and one more use of it is a break', async () => {
  const kept = await judged(EXPERIMENTAL, [held('src/a.ts', USES, `${USES}export const n = 1;\n`)]);
  assert.deepEqual(placed(kept.breaks), []);
  assert.deepEqual(placed(kept.advice), [`src/a.ts experimental-api ${SPIN} (already there)`]);
  const both = await judged(EXPERIMENTAL, [held('src/a.ts', USES, `${USES}widgets.spin();\n`), held('src/b.ts', USES, USES)]);
  assert.deepEqual(placed(both.breaks), [`src/a.ts experimental-api ${SPIN}`]);
  assert.deepEqual(placed(both.advice), [`src/b.ts experimental-api ${SPIN} (already there)`]);
});

test('a use in code that does not parse is advice, and each rule says it could not be checked', async () => {
  const found = await judged(EXPERIMENTAL, [added(`${USES}const = ;\n`)]);
  assert.deepEqual(placed(found.breaks), []);
  assert.deepEqual(placed(found.advice), [`src/x.ts experimental-api ${SPIN}`]);
  assert.deepEqual(found.unchecked, UNCHECKED('parse_failed', ...EVERY));
  assert.deepEqual(found.checked, []);
  // It was broken before: what is new in it cannot be told, so it stays advice.
  const fixed = await judged(EXPERIMENTAL, [held('src/x.ts', `${NS}const = ;\n`, USES)]);
  assert.deepEqual([fixed.breaks.length, fixed.advice.length, fixed.unchecked], [0, 1, UNCHECKED('parse_failed', ...EVERY)]);
});

test('an unconfirmed profile turns breaks into advice', async () => {
  const found = await judged(EXPERIMENTAL, [added(USES)], { enforcing: false });
  assert.deepEqual(placed(found.breaks), []);
  assert.deepEqual(placed(found.advice), [`src/x.ts experimental-api ${SPIN}`]);
  assert.equal(found.advice[0]?.draft, undefined);
  assert.deepEqual(found.checked, ALL_CHECKED);
});

test('without facts every family is unchecked and nothing is a break', async () => {
  const none = { breaks: [], advice: [], checked: [], ...UNTOUCHED };
  assert.deepEqual(await judged({}, [added(USES)], { facts: factsOf(EXPERIMENTAL, { ready: [] }) }), {
    ...none,
    unchecked: UNCHECKED('sdk_facts_missing', ...EVERY),
  });
  assert.deepEqual(await judged({}, [added(USES)], { facts: undefined }), { ...none, unchecked: UNCHECKED('catalog_unavailable', ...EVERY) });
});

test('one missing line leaves availability unchecked', async () => {
  const apis = { [SPIN]: api({ stability: '1', added: NEW }) };
  const found = await judged(apis, [added(USES)], { facts: factsOf(apis, { ready: [23, 24] }) });
  assert.deepEqual(placed(found.breaks), [`src/x.ts experimental-api ${SPIN}`]);
  assert.deepEqual(found.unchecked, UNCHECKED('sdk_facts_missing', 'api-availability'));
  assert.deepEqual(found.checked, ['atlas/deprecated-api', 'atlas/experimental-api']);
  const unbounded = await judged(apis, [added(USES)], { engines: null });
  assert.deepEqual(unbounded.unchecked, UNCHECKED('engines_range_missing', 'api-availability'));
});

test('a file that cannot be read is named for each rule, and the others are still decided', async () => {
  const unread = [
    [held('src/view.tsx', null, USES), 'language_not_supported'],
    [held('src/big.ts', null, `${USES}// ${'x'.repeat(USE_MAX_BYTES)}\n`), 'file_too_large'],
  ] as const;
  for (const [change, reason] of unread) {
    const found = await judged(EXPERIMENTAL, [change, added(USES)]);
    assert.deepEqual(found.unchecked, UNCHECKED(reason, ...EVERY), reason);
    assert.deepEqual(found.checked, ALL_CHECKED, reason);
    assert.deepEqual(placed(found.breaks), [`src/x.ts experimental-api ${SPIN}`], reason);
  }
});

test('a file that no rule is about, and a deleted one, make no rule apply', async () => {
  const none = { breaks: [], advice: [], unchecked: [], checked: [], ...UNTOUCHED };
  const changes = [held('README.md', null, USES), held('src/gone.ts', USES, null), held('notes', 'a', 'b')];
  for (const facts of [factsOf(EXPERIMENTAL), factsOf({}, { ready: [] }), undefined]) {
    assert.deepEqual(await judged(EXPERIMENTAL, changes, { facts }), none);
  }
  assert.deepEqual(await judged(EXPERIMENTAL, []), none);
});

test('several uses of one API in a file are one break', async () => {
  const twice = `${USES}widgets.spin();\nwidgets.spin();\n`;
  const found = await judged(EXPERIMENTAL, [held('src/a.ts', null, twice), held('src/b.ts', null, USES)]);
  assert.deepEqual(placed(found.breaks), [`src/a.ts experimental-api ${SPIN}`, `src/b.ts experimental-api ${SPIN}`]);
  assert.deepEqual(found.advice, []);
});

test('the order of the files does not change the order of the breaks', async () => {
  const apis = {
    [SPIN]: api({ stability: '1', added: NEW }),
    'node:widgets#stop': api({ stability: '1' }),
  };
  const code = `${NS}widgets.stop();\nwidgets.spin();\n`;
  const changes = ['src/b.ts', 'src/a.ts', 'src/C.ts'].map((file) => added(code, file));
  const expected = ['src/C.ts', 'src/a.ts', 'src/b.ts'].flatMap((file) => [
    `${file} api-availability ${SPIN}`,
    `${file} experimental-api ${SPIN}`,
    `${file} experimental-api node:widgets#stop`,
  ]);
  assert.deepEqual(placed((await judged(apis, changes)).breaks), expected);
  assert.deepEqual(placed((await judged(apis, [...changes].reverse())).breaks), expected);
  // A byte order mark and Windows line ends change nothing.
  const windows = changes.map((change) => ({ ...change, after: `\uFEFF${code.replaceAll('\n', '\r\n')}` }));
  assert.deepEqual(placed((await judged(apis, windows)).breaks), expected);
});

test('a break says what rule it is, where each fact was read and where an exception would be drafted', async () => {
  const [found] = (await judged(EXPERIMENTAL, [added(USES)])).breaks;
  assert.deepEqual(found?.rule, {
    id: 'atlas/experimental-api',
    title: 'No experimental Node API',
    source: 'a built-in rule of gsd-atlas',
    status: 'stable',
    enforced_as: 'exact_fact',
    applies_to: ['node'],
    verified_by: 'gsd-atlas',
  });
  assert.deepEqual(found?.facts[0]?.citation, { source: SOURCE, url: SOURCE, read_at_version: VERSION, read_at: '2026-12-23' });
  assert.equal(found?.allow, `gsd-atlas rules allow atlas/experimental-api '${SPIN}'`);
  assert.equal(found?.draft, `okf/atlas/drafts/exceptions/${exceptionFileName('atlas/experimental-api', SPIN)}.md`);
});

test('an exception has one file name for each rule and key', () => {
  const rule = 'atlas/experimental-api';
  const names = [
    exceptionFileName(rule, 'node:widgets#Gear'),
    exceptionFileName(rule, 'node:widgets#gear'),
    exceptionFileName(rule, 'node:widgets#Gear.make'),
    exceptionFileName(rule, 'node:widgets#Gear#make'),
    exceptionFileName('atlas/deprecated-api', 'node:widgets#Gear'),
    exceptionFileName(rule, `node:widgets#${'x'.repeat(300)}`),
    exceptionFileName(rule, `node:widgets#${'x'.repeat(301)}`),
    exceptionFileName(rule, "node:widgets#../..\\'"),
  ];
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.match(name, /^[a-z0-9][a-z0-9.-]{0,119}$/);
  assert.equal(exceptionFileName(rule, 'node:widgets#Gear'), names[0]);
});

test('the fast lane never starts the linter', async () => {
  const read = readRuleConcept('vars', '---\ntype: Governed Rule\ntitle: No var\nx-atlas-check: {kind: required_lint_rule, linter_rule: no-var}\n---\n');
  assert.ok(read.ok, JSON.stringify(read));
  const rules = { ...emptyRuleSet(), rules: [{ id: 'vars', scope: 'repository' as const, concept: read.value, enforced: false }] };
  const asked: LintRequest[] = [];
  const lint = (request: LintRequest) => {
    asked.push(request);
    return Promise.resolve({ ok: false as const, reason: 'linter_disabled' as const });
  };
  const own = ({ unchecked }: Judgement) => unchecked.filter((each) => each.rule_id === 'repo/vars').map((each) => each.reason);
  const ask = (lane: 'fast' | 'full') =>
    judge({ lane, enforcing: true, changes: [added('var a = 1;\n')], platform: 'node', engines: RANGE, rules }, { facts: factsOf({}), analyser, lint });

  assert.deepEqual(own(await ask('fast')), ['full_lane_only']);
  assert.equal(asked.length, 0);
  // Control: the same port is asked in the full lane.
  assert.deepEqual(own(await ask('full')), ['linter_disabled']);
  assert.equal(asked.length, 1);
});

test('a deprecated use that was there before is not new while both parts of the rule are active', async () => {
  const apis = { 'node:widgets#old': api({ stability: '0', replacement: 'node:widgets#fresh' }), 'node:widgets#fresh': api() };
  const code = "import { old } from 'node:widgets';\nold();\n";

  const touched = await judged(apis, [{ path: 'a.ts', before: code, after: `// a comment\n${code}` }]);
  assert.deepEqual(touched.breaks, []);
  assert.deepEqual(touched.advice.map(({ key, already_there }) => [key, already_there]), [['node:widgets#old', true]]);

  const moved = await judged(apis, [{ path: 'a.ts', before: code, after: null }, { path: 'b.ts', before: null, after: code }]);
  assert.deepEqual(moved.breaks, []);

  // One more use is still a break: what was there is counted once.
  const two = "import * as widgets from 'node:widgets';\nwidgets.old();\n";
  const grown = await judged(apis, [
    { path: 'a.ts', before: two, after: two },
    { path: 'b.ts', before: null, after: two },
  ]);
  assert.deepEqual(grown.breaks.map(({ path: file, key }) => [file, key]), [['b.ts', 'node:widgets#old']]);
});

test('the then of an import() is the promise’s own, and a load that is handed on is judged whole (D-63)', async () => {
  const apis = { 'node:widgets': api({ stability: '1' }), 'node:widgets#then': api({ stability: '1' }) };
  for (const code of ["import('node:widgets').then((m) => m);", "export const load = () => import('node:widgets');"]) {
    assert.deepEqual(await told(apis, `${code}\n`), { breaks: [`experimental-api node:widgets ${ANY_WAY}`], advice: [] }, code);
  }
});

test('no agent is sent to an API that is gone, also where the project names no range', async () => {
  const code = `${NS}widgets.spin();\n`;
  const gone = api({ removed: ['22.0.0'], gone: true });
  const apis = { [SPIN]: api({ stability: '0', replacement: 'node:widgets#turn' }), 'node:widgets#turn': gone };
  assert.deepEqual(await told(apis, code, { engines: null }), { breaks: [], advice: [`deprecated-api ${SPIN} Use an API that Node does not mark as deprecated.`] });
});

test("an assigned global of Node's own is the file's for the built-in rules, and a person's ban still sees it", async () => {
  const apis = { 'global#Buffer.slow': api({ stability: '1' }), 'global#frobFetch': api({ stability: '1' }) };
  const facts = factsOf(apis, { globals: ['Buffer', 'frobFetch'] });
  const ban = (symbol: string) => {
    const read = readRuleConcept('ban', `---\ntype: Governed Rule\ntitle: Banned\nx-atlas-check: {kind: banned_symbol, symbol: '${symbol}'}\n---\n`);
    assert.ok(read.ok, JSON.stringify(read));
    return { ...emptyRuleSet(), rules: [{ id: 'ban', scope: 'repository' as const, concept: read.value, enforced: false }] };
  };
  const found = async (code: string, symbol: string): Promise<string[]> => {
    const rules = ban(symbol);
    const { breaks, advice } = await judge({ lane: 'fast', enforcing: true, changes: [added(code)], platform: 'node', engines: RANGE, rules }, { facts, analyser });
    return [...breaks, ...advice].map(({ rule, key }) => `${rule.id.replace('atlas/', '')} ${key}`).sort();
  };
  // Node's own name: the built-in rules say nothing of it.
  assert.deepEqual(await found('Buffer = mine;\nBuffer.slow();\n', 'global#Buffer'), ['repo/ban global#Buffer', 'repo/ban global#Buffer.slow']);
  // Any other global is judged as before, whatever the file gives it.
  assert.deepEqual(await found('globalThis.frobFetch = mine;\nfrobFetch();\n', 'global#frobFetch'), ['experimental-api global#frobFetch', 'repo/ban global#frobFetch']);
});

/**
 * Code that asks whether `spin` is there before it uses it, in the idioms people write (plan 05-62). `widgets` is imported
 * whole, `spin` and `turn` are missing in part of the range, and `gears` is another module. Each line says what Atlas may
 * say of it. Every line with no finding, or with advice, runs on a Node without the API.
 */
const ASKED: Readonly<Record<'nothing' | 'advice' | 'break', readonly string[]>> = {
  nothing: [
    // A read that only asks, wherever the value goes.
    'export const has = !widgets.spin;',
    'export const has = !!widgets.spin;',
    'export const has = Boolean(widgets.spin);',
    'export const has = widgets.spin === undefined;',
    'export const has = widgets.spin !== undefined;',
    'export const has = undefined === widgets.spin;',
    'export const has = undefined !== widgets.spin;',
    'export const has = widgets.spin == null;',
    'export const has = widgets.spin != null;',
    'export const has = null == widgets.spin;',
    'export const has = null != widgets.spin;',
    'export const has = widgets.spin === null;',
    'export const has = widgets.spin === void 0;',
    'export const has = void 0 !== widgets.spin;',
    "export const has = widgets['spin'] !== undefined;",
    'export const kind = typeof widgets.spin;',
    "export const has = typeof widgets.spin === 'object';",
    "export const has = 'function' === typeof widgets.spin;",
    "export const has = 'undefined' !== typeof widgets.spin;",
    'export const has = widgets.spin instanceof Function;',
    "export const has = 'spin' in widgets;",
    "export const has = Object.hasOwn(widgets, 'spin');",
    "export const has = Reflect.has(widgets, 'spin');",
    'export function has() { return !widgets.spin; }',
    'export default { has: !!widgets.spin };',
    'log(Boolean(widgets.spin));',
    'export const list = [widgets.spin !== undefined, !widgets.spin];',
    'export class A { static has = !!widgets.spin; }',
    // `process.exit()` ends a block as `return` does.
    'if (!widgets.spin) process.exit(1);\nwidgets.spin();',
    'if (!widgets.spin) {\n  process.exit(1);\n}\nwidgets.spin();',
    "if (!widgets.spin) {\n  console.error('old');\n  cleanUp();\n  process.exit(1);\n}\nwidgets.spin();",
    'if (!widgets.spin) {\n  process.exit(1); // too old\n}\nwidgets.spin();',
    "if (typeof widgets.spin !== 'function') { process.exit(1); }\nwidgets.spin();",
    "import process from 'node:process';\nif (!widgets.spin) process.exit(1);\nwidgets.spin();",
    "import { exit } from 'node:process';\nif (!widgets.spin) exit(1);\nwidgets.spin();",
    'if (!widgets.spin) process.exit(1); else widgets.spin();',
  ],
  advice: [
    // A flag.
    'const has = !!widgets.spin;\nif (has) widgets.spin();',
    'const has = Boolean(widgets.spin);\nexport const x = has ? widgets.spin() : 0;',
    'const has = widgets.spin !== undefined;\nhas && widgets.spin();',
    "const has = 'spin' in widgets;\nif (!has) throw new Error();\nwidgets.spin();",
    'const has = !!widgets.spin;\nexport function f() { if (!has) return; widgets.spin(); }',
    'const has = !!widgets.spin;\nif (!has) process.exit(1);\nwidgets.spin();',
    'const flags = { spin: !!widgets.spin };\nif (flags.spin) widgets.spin();',
    'const spin = widgets.spin;\nif (spin) spin();',
    'const spin = widgets.spin;\nexport const has = !!spin;',
    'export function f() { const { spin } = widgets; if (!spin) return; spin(); }',
    'const run = widgets.spin ?? other;',
    '(widgets.spin || other)();',
    // A helper that may end the program.
    "if (!widgets.spin) fail('x');\nwidgets.spin();",
    'if (!widgets.spin) { log(); fail(); }\nwidgets.spin();',
    'assert(widgets.spin);\nwidgets.spin();',
    "assert.ok(typeof widgets.spin === 'function');\nwidgets.spin();",
    "test('x', (t) => { if (!widgets.spin) t.skip(); widgets.spin(); });",
    "it('x', function () { if (!widgets.spin) this.skip(); widgets.spin(); });",
    'if (widgets.spin) {} else { process.exit(1); }\nwidgets.spin();',
    'widgets.spin || process.exit(1);\nwidgets.spin();',
    '!widgets.spin && process.exit(1);\nwidgets.spin();',
    'function check() { if (!widgets.spin) process.exit(1); }\ncheck();\nwidgets.spin();',
    // A polyfill gives the member a value where it is missing.
    "const w = require('node:widgets');\nif (!w.spin) w.spin = () => 1;\nw.spin();",
    "const w = require('node:widgets');\nw.spin ??= () => 1;\nw.spin();",
    // A test that is skipped.
    "it('x', { skip: !widgets.spin }, () => { widgets.spin(); });",
    "const skip = !widgets.spin;\nit('x', { skip }, () => { widgets.spin(); });",
    "describe('x', { skip: !widgets.spin && 'old' }, () => { it('y', () => { widgets.spin(); }); });",
    "(widgets.spin ? it : it.skip)('x', () => { widgets.spin(); });",
    "it.skipIf(!widgets.spin)('x', () => { widgets.spin(); });",
    "it.runIf(widgets.spin)('x', () => { widgets.spin(); });",
    "it.skipIf(!widgets.spin).each([1])('x', () => { widgets.spin(); });",
    "const itIf = (on) => (on ? it : it.skip);\nitIf(!!widgets.spin)('x', () => { widgets.spin(); });",
    "itIf(widgets.spin)('x', () => { widgets.spin(); });",
    "const maybe = widgets.spin ? it : it.skip;\nmaybe('x', () => { widgets.spin(); });",
    "import semver from 'semver';\nit('x', { skip: !semver.gte(process.versions.node, '24.0.0') }, () => { widgets.spin(); });",
    "import semver from 'semver';\n(semver.gte(process.versions.node, '24.0.0') ? it : it.skip)('x', () => { widgets.spin(); });",
    "import semver from 'semver';\nit.skipIf(!semver.gte(process.versions.node, '24.0.0'))('x', () => { widgets.spin(); });",
    "const major = Number(process.versions.node.split('.')[0]);\nit.runIf(major >= 24)('x', () => { widgets.spin(); });",
    "const maybe = process.versions.node < '24' ? it.skip : it;\nmaybe('x', () => { widgets.spin(); });",
    // A function declared below or inside a test, or called after it.
    'if (!widgets.spin) process.exit(1);\nfunction main() { widgets.spin(); }\nmain();',
    'if (widgets.spin) { function later() { widgets.spin(); } later(); }',
    'export function f() { if (!widgets.spin) return; function g() { widgets.spin(); } g(); }',
    'function main() { widgets.spin(); }\nif (!widgets.spin) process.exit(1);\nmain();',
    'const main = () => widgets.spin();\nif (!widgets.spin) process.exit(1);\nmain();',
    // An answer kept by assignment, and a question that stops a hook, a constructor, a method or a helper.
    'let has;\nhas = !!widgets.spin;\nif (has) widgets.spin();',
    'class A { constructor() { this.has = !!widgets.spin; } run() { if (this.has) widgets.spin(); } }',
    "before(function () { if (!widgets.spin) this.skip(); });\nit('x', () => { widgets.spin(); });",
    'class A { constructor() { if (!widgets.spin) throw new Error(); } run() { widgets.spin(); } }',
    'const env = { check() { if (!widgets.spin) throw 1; } };\nenv.check();\nwidgets.spin();',
    'async function ensure() { if (!widgets.spin) throw 1; }\nensure().then(() => widgets.spin());',
    // Code elsewhere in the file asks for `spin`, so no use of it is refused (D-59).
    'widgets.spin();\nif (!widgets.spin) process.exit(1);',
    'function list() { if (!widgets.spin) { fallback(); return; } }\nlist();\nwidgets.spin();',
    "it('x', { skip: !widgets.spin }, () => {});\nwidgets.spin();",
    "if (!widgets.spin) console.warn('x');\nwidgets.spin();",
    "if (!widgets.spin) { console.warn('x'); process.stderr.write('y'); }\nwidgets.spin();",
    'if (!widgets.spin) { process.exitCode = 1; }\nwidgets.spin();',
    'if (widgets.spin) widgets.spin();\nwidgets.spin();',
    'if (widgets.spin) log();\nwidgets.spin();',
    'widgets.spin && widgets.spin();\nwidgets.spin();',
    'const has = !!widgets.spin;\nwidgets.spin();',
    'function check() { if (!widgets.spin) process.exit(1); }\nwidgets.spin();',
    'function walk() { widgets.spin(); }\nif (ready) walk();\nif (!widgets.spin) log();',
    'export const size = widgets.spin.length;\nexport const has = !widgets.spin;',
  ],
  break: [
    "if (!widgets.exists('d')) widgets.make('d');\nwidgets.spin();",
    "if (process.versions.node >= '22') enable();\nwidgets.spin();",
    'const find = widgets.spin;\nfind();\nexport const other = (find) => find === undefined;',
    "const io = options.widgets || widgets;\nio.walk('.', () => widgets.spin());",
    'class A { constructor() { if (!widgets.turn) throw 1; } run() { widgets.spin(); } }',
    'if (!widgets.turn) process.exit(1);\nwidgets.spin();',
    "import * as gears from 'node:gears';\nif (!gears.spin) process.exit(1);\nwidgets.spin();",
    "it.skipIf(!widgets.turn)('x', () => { widgets.spin(); });",
    "(widgets.turn ? it : it.skip)('x', () => { widgets.spin(); });",
    "itIf(!widgets.turn)('x', () => { widgets.spin(); });",
    "verify(!widgets.turn)('x', () => { widgets.spin(); });",
    "it('x', { skip: process.platform === 'win32' }, () => { widgets.spin(); });",
    'assert(widgets.turn);\nwidgets.spin();',
    'console.assert(widgets.spin);\nwidgets.spin();',
    'function check() { if (!widgets.turn) process.exit(1); }\ncheck();\nwidgets.spin();',
    'log(widgets.spin);',
    // A test that runs its branch where something is there protects nothing after it, whatever it is named.
    'if (options.spin) usage();\nwidgets.spin();',
    "if (command === 'spin') { usage(); }\nwidgets.spin();",
    'options.spin && usage();\nwidgets.spin();',
    "if ('spin' in options) usage();\nwidgets.spin();",
    "import { spin } from 'node:widgets';\nif (!spin) process.exit(1);\nspin();",
  ],
};

test('correct ways to ask for an API do not block', async () => {
  const late = api({ added: NEW });
  const apis = { [SPIN]: late, 'node:widgets#turn': late, 'node:gears#spin': late };
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  for (const [expected, lines] of Object.entries(ASKED)) {
    for (const code of lines) {
      const { breaks, advice } = await judged(apis, [added(`${NS}${code}\n`)]);
      got[code] = breaks.length > 0 ? 'break' : advice.length > 0 ? 'advice' : 'nothing';
      want[code] = expected;
    }
  }
  assert.deepEqual(got, want);

  // An experimental API and a deprecated one are judged behind every such form.
  const marked = [
    api({ stability: '1' }),
    api({ stability: '0', replacement: 'node:widgets#turn' }),
  ];
  for (const spin of marked) {
    for (const code of [
      'export const has = !!widgets.spin;',
      'if (!widgets.spin) process.exit(1);\nwidgets.spin();',
      "it.skipIf(!widgets.spin)('x', () => { widgets.spin(); });",
    ]) {
      const { breaks } = await judged({ [SPIN]: spin, 'node:widgets#turn': api() }, [added(`${NS}${code}\n`)]);
      assert.equal(breaks.length, 1, `${String(spin.stability)}: ${code}`);
    }
  }
});

test('an import that only types use is advice', async () => {
  const note = { stability: null, stability_from: null, undescribed: true } as const;
  const apis = {
    'node:widgets#Gadget': api({ added: NEW }),
    'node:widgets#Raw': api({ stability: '1.1' }),
    'node:widgets#Old': api({ stability: '0', replacement: 'node:widgets#turn' }),
    'node:widgets#turn': api(),
    'node:gears': api({ stability: '1', version: '24.50.0' }),
    'node:gears#Hook': api(note),
    'node:gears#Late': api({ ...note, added: NEW }),
  };
  // The mark of an installed type package, which Node's data has no entry for.
  const facts: FactsPort = {
    ...factsOf(apis),
    types: { sdks: ['typescript:0.0.0'], deprecated: (key) => (key === 'node:widgets#Marked' ? api({ stability: '0', replacement: 'node:widgets#turn' }) : null) },
  };
  const said = async (code: string, file = 'src/x.ts', before: string | null = null) => {
    const { breaks, advice } = await judged(apis, [{ path: file, before, after: `${code}\n` }], { facts });
    const rules = (found: readonly Finding[]) => found.map(({ rule, key }) => `${rule.id.replace('atlas/', '')} ${key}`).sort();
    return { breaks: rules(breaks), advice: rules(advice) };
  };
  const found = {
    'node:widgets Gadget': ['api-availability node:widgets#Gadget'],
    'node:widgets Raw': ['experimental-api node:widgets#Raw'],
    'node:widgets Old': ['deprecated-api node:widgets#Old'],
    'node:widgets Marked': ['deprecated-api node:widgets#Marked'],
    'node:gears Hook': ['experimental-api node:gears'],
    'node:gears Late': ['api-availability node:gears#Late', 'experimental-api node:gears'],
  };

  for (const [from, rules] of Object.entries(found)) {
    const [module, name] = from.split(' ') as [string, string];
    const taken = `import { ${name} } from '${module}';\n`;
    const block = { breaks: rules, advice: [] };
    const advise = { breaks: [], advice: rules };
    for (const code of [
      `export function f(x: ${name}) { return x; }`,
      `let x: ${name} | undefined;`,
      `const all: Array<${name}> = [];`,
      `export class Frame implements ${name} {}`,
      `export interface Wide extends ${name} {}`,
      `let kind: typeof ${name};`,
      `const x = run() as ${name};`,
      `export type { ${name} };`,
    ]) {
      for (const file of ['src/x.ts', 'src/x.mts', 'src/x.cts']) assert.deepEqual(await said(`${taken}${code}`, file), advise, `${file}: ${from}: ${code}`);
    }
    // Never used, used as a value too, or given on: as before.
    for (const code of [
      '',
      `let x: ${name};\nrun(${name});`,
      `let x: ${name};\nexport { ${name} };`,
      `let x: ${name};\nexport default ${name};`,
    ]) {
      assert.deepEqual(await said(`${taken}${code}`), block, `${from}: ${code}`);
    }
    assert.deepEqual(await said(`export { ${name} } from '${module}';`), block, from);
    // JavaScript has no types.
    assert.deepEqual(await said(taken, 'src/x.js'), block, from);

    // A value use that a later edit adds is a new break.
    const before = `${taken}let x: ${name};\n`;
    assert.deepEqual(await said(before, 'src/x.ts', before), advise, from);
    assert.deepEqual(await said(`${before}run(${name});`, 'src/x.ts', before), block, from);
  }

  // A module that is imported whole for its types alone.
  for (const code of [
    "import * as gears from 'node:gears';\nlet x: gears.Hook;",
    "import gears from 'node:gears';\nexport function f(x: gears.Hook) { return x; }",
    "import gears = require('node:gears');\nlet x: gears.Hook;",
  ]) {
    assert.deepEqual(await said(code), { breaks: [], advice: ['experimental-api node:gears'] }, code);
  }
  assert.deepEqual(await said("import * as gears from 'node:gears';\nlet x: gears.Hook;\nrun(gears);"), { breaks: ['experimental-api node:gears'], advice: [] });
});

test('a whole import passes where only stable members are used', async () => {
  const gears = 'experimental-api node:gears';
  const apis = {
    'node:gears': api({ stability: '1' }),
    'node:gears#Wheel': api(),
    'node:gears#Cog': api(),
    'node:gears#turn': api({ stability: '1', stability_from: 'page' }),
    // A module with no stable member.
    'node:sqlite': api({ stability: '1' }),
    'node:sqlite#open': api({ stability: '1', stability_from: 'page' }),
  };
  const found = async (code: string, file = 'src/x.ts', facts = apis) => {
    const { breaks, advice } = await judged(facts, [added(`${code}\n`, file)]);
    const rules = (list: readonly Finding[]) => list.map(({ rule, key }) => `${rule.id.replace('atlas/', '')} ${key}`);
    return { breaks: rules(breaks), advice: rules(advice) };
  };
  const block = { breaks: [gears], advice: [] };
  const loads = [
    ["import * as g from 'node:gears';", 'src/x.ts'],
    ["import g from 'node:gears';", 'src/x.ts'],
    ["const g = require('node:gears');", 'src/x.js'],
    ["const g = await import('node:gears');", 'src/x.mjs'],
    ["import g = require('node:gears');", 'src/x.ts'],
  ] as const;

  for (const [load, file] of loads) {
    for (const code of [
      'new g.Wheel();',
      "g.Wheel.from(); g['Cog'](); g?.Wheel;",
      'const { Wheel } = g;\nnew Wheel();',
      'const { Wheel: Round, Cog = null } = g;',
      'let Wheel;\n({ Wheel } = g);',
      'export class Fast extends g.Wheel {}',
      // A test with `in` of a literal name reads nothing.
      "new g.Wheel(); if ('turn' in g) run();",
    ]) {
      assert.deepEqual(await found(`${load}\n${code}`, file), NOTHING, `${load} ${code}`);
    }
    // A member that is not stable beside the stable one.
    for (const code of ['new g.Wheel(); g.turn();', 'new g.Wheel(); g.odd;', 'const { Wheel, turn } = g;', 'const { Wheel } = g;\ng.turn();']) {
      assert.deepEqual(await found(`${load}\n${code}`, file), block, `${load} ${code}`);
    }
    // Handed on, so that what is used of it is not in sight, or not used at all.
    for (const code of [
      '',
      'run(g);',
      'new g.Wheel(); run(g);',
      'new g.Wheel(); g[name];',
      'new g.Wheel(); export { g };',
      'new g.Wheel(); export default g;',
      'const all = { ...g }; new g.Wheel();',
      'const all = { g }; new g.Wheel();',
      'const { Wheel, ...rest } = g;',
      'const { Wheel, [name]: other } = g;',
      'const [first] = g; new g.Wheel();',
      'const h = g; new g.Wheel();',
      "if ('turn' in g) run();",
      "new g.Wheel(); if ('turn' in g) g.turn();",
      'new g.Wheel(); if (name in g) run();',
      'for (const k in g) run(k); new g.Wheel();',
    ]) {
      assert.deepEqual(await found(`${load}\n${code}`, file), block, `${load} ${code}`);
    }
  }

  // Without a name for the module, and what was a member of it from the start.
  for (const code of ["export * from 'node:gears';", "import 'node:gears';", "run(require('node:gears'));"]) {
    assert.deepEqual(await found(code), block, code);
  }
  for (const code of ["const { Wheel } = require('node:gears');\nnew Wheel();", "new (require('node:gears').Wheel)();"]) {
    assert.deepEqual(await found(code, 'src/x.js'), NOTHING, code);
  }
  // The name that the module is given is exported, or put where another file reads it.
  for (const code of [
    "export const g = require('node:gears');\nnew g.Wheel();",
    "export var g = require('node:gears');\nnew g.Wheel();",
    "export let g = await import('node:gears');\nnew g.Wheel();",
    "export const g = require('node:gears'), made = new g.Wheel();",
    "const g = require('node:gears');\nnew g.Wheel();\nmodule.exports.g = g;",
    "const g = require('node:gears');\nnew g.Wheel();\nexports.g = g;",
    "const g = require('node:gears');\nnew g.Wheel();\nglobalThis.g = g;",
    "const g = require('node:gears');\nnew g.Wheel();\nmodule.exports = { g };",
  ]) {
    assert.deepEqual(await found(code, 'src/x.mjs'), block, code);
  }

  // A member in a type loads nothing; beside no value it says what the types take.
  for (const code of [
    "import * as g from 'node:gears';\nlet x: g.Wheel;",
    "import * as g from 'node:gears';\nlet x: typeof g.Wheel;",
    "import * as g from 'node:gears';\nlet x: g.Options = new g.Wheel();",
  ]) {
    assert.deepEqual(await found(code), NOTHING, code);
  }
  assert.deepEqual(await found("import * as g from 'node:gears';\nlet x: g.Options;"), { breaks: [], advice: [gears] });

  // Two names of the module, one seen and one handed on.
  assert.deepEqual(await found("import * as g from 'node:gears';\nimport h from 'node:gears';\nnew g.Wheel();\nrun(h);"), block);
  // A shadowed name is another thing.
  assert.deepEqual(await found("import * as g from 'node:gears';\nnew g.Wheel();\nexport function f(g) { g.turn(); run(g); }"), NOTHING);

  // A module with no stable member is as before in every form.
  for (const code of ["import * as s from 'node:sqlite';\ns.open();", "import * as s from 'node:sqlite';\nrun(s);", "import s from 'node:sqlite';"]) {
    assert.deepEqual(await found(code), { breaks: ['experimental-api node:sqlite'], advice: [] }, code);
  }
  // A module that the range does not have at all is missing still, and the finding on its module comes with its member's.
  const late = { ...apis, 'node:gears': api({ stability: '1', added: NEW }), 'node:gears#Wheel': api({ added: NEW }) };
  assert.deepEqual(await found("import * as g from 'node:gears';\nnew g.Wheel();", 'src/x.ts', late), {
    breaks: ['api-availability node:gears', 'api-availability node:gears#Wheel', gears],
    advice: [],
  });
});

test('one test in a file makes the other uses advice', async () => {
  const late = api({ added: NEW });
  const TURN = 'node:widgets#turn';
  const apis = { [SPIN]: late, [TURN]: late, 'node:widgets#Gear': late, 'node:widgets#Gear.make': late };
  const forms: readonly (readonly [string, string])[] = [
    [NS, 'src/x.ts'],
    ["const widgets = require('node:widgets');\n", 'src/x.js'],
  ];
  const said = async (code: string, file: string): Promise<string> => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`, file)]);
    const keys = (found: readonly Finding[]) => found.map(({ key }) => key).sort().join(' ');
    return `break ${keys(breaks)}; advice ${keys(advice)}`;
  };
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  const expect = async (code: string, expected: string): Promise<void> => {
    for (const [preamble, file] of forms) {
      got[`${file}: ${code}`] = await said(`${preamble}${code}`, file);
      want[`${file}: ${code}`] = expected;
    }
  };

  // Each form of a test, wherever it stands: the other use of `spin` is advice, and `turn` stays a break.
  for (const form of [
    'if (widgets.spin) run();',
    'if (!widgets.spin) warn();',
    'export const has = !!widgets.spin;',
    'export const has = Boolean(widgets.spin);',
    'export const has = widgets.spin === undefined;',
    'export const has = null != widgets.spin;',
    'export const has = widgets.spin instanceof Function;',
    "export const has = typeof widgets.spin === 'object';",
    "export const has = 'spin' in widgets;",
    "export const has = Object.hasOwn(widgets, 'spin');",
    "export const has = Reflect.has(widgets, 'spin');",
    'export const x = widgets.spin ? 1 : 2;',
    'while (widgets.spin) run();',
    'for (; widgets.spin; ) run();',
    'switch (widgets.spin) { default: run(); }',
    'widgets.spin && run();',
    'export const one = widgets.spin || other;',
    'export const one = widgets.spin ?? other;',
    'widgets.spin?.();',
    'assert(widgets.spin);',
    'assert.ok(widgets.spin);',
    'widgets.spin ??= own;',
    // A name that is bound to the member counts as the member.
    'const spin = widgets.spin;\nif (spin) run();',
    'const { spin } = widgets;\nif (spin) run();',
    'const { spin: turned } = widgets;\nexport const has = !!turned;',
    'const spin = widgets.spin;\nspin?.();',
    'let spin;\nspin = widgets.spin;\nif (spin) run();',
    // Wherever it is written.
    'export function supported() { return !!widgets.spin; }',
    'class A { run() { if (widgets.spin) go(); } }',
    'before(function () { if (!widgets.spin) this.skip(); });',
    'run(() => { if (widgets.spin) go(); });',
  ]) {
    await expect(`${form}\nwidgets.spin();\nwidgets.turn();`, `break ${TURN}; advice ${SPIN}`);
    await expect(`widgets.spin();\nwidgets.turn();\n${form}`, `break ${TURN}; advice ${SPIN}`);
  }
  await expect('const state = {};\nstate.ok = !!widgets.spin;\nif (res.ok) widgets.turn();', `break ${TURN}; advice `);

  // Nothing here asks for `spin`, however much else the file tests.
  for (const beside of [
    "if (!widgets.existsSync('d')) widgets.make('d');",
    'if (res.ok) run();',
    'if (options.spin) run();',
    'if (seen.has(p)) run();',
    'export function f(spin) { if (spin) run(); }',
    'export function f(widgets) { if (!widgets.spin) return; }',
    'if (widgets) run();',
    'if (widgets.spin.fast) run();',
    'const spin = widgets.spin;\nrun(spin);',
  ]) {
    await expect(`${beside}\nwidgets.spin();`, `break ${SPIN}; advice `);
  }
  // Nor does a test of what stands around the condition help the use inside it.
  await expect('if (options.spin) widgets.spin();', `break ${SPIN}; advice `);
  await expect("import { ready } from './ready.ts';\nif (ready()) widgets.spin();", `break ${SPIN}; advice `);
  // A sibling is another API.
  await expect('if (widgets.turn) widgets.spin();', `break ${SPIN}; advice `);

  // A test of what holds a member counts for the member, and not the other way round.
  await expect('if (widgets.Gear) run();\nwidgets.Gear.make();', 'break ; advice node:widgets#Gear.make');
  await expect('if (widgets.Gear.make) run();\nnew widgets.Gear();', 'break node:widgets#Gear; advice ');

  // A file that only asks has no finding.
  await expect('export const has = !!widgets.spin;', 'break ; advice ');
  assert.deepEqual(got, want);

  // A static import by name fails before any test runs.
  assert.equal(await said("import { spin } from 'node:widgets';\nif (spin) spin();\nspin();", 'src/x.ts'), `break ${SPIN}; advice `);

  // A comparison of the version names no API: it makes advice of the uses that its number covers, wherever it stands.
  const major = "const major = Number(process.versions.node.split('.')[0]);\n";
  const semver = "import semver from 'semver';\n";
  const gapless = { [SPIN]: api({ added: ['22.12.0'] }) };
  const version: Record<string, string> = {};
  const wanted: Record<string, string> = {};
  for (const [expected, codes] of [
    [
      `break ; advice ${SPIN}`,
      [
        `${major}const ok = major >= 22;\nif (ok) widgets.spin();`,
        `${semver}function supported() { return semver.gte(process.versions.node, '22.12.0'); }\nif (supported()) widgets.spin();`,
        `${semver}if (supported()) widgets.spin();\nfunction supported() { return semver.gte(process.versions.node, '22.12.0'); }`,
        `${major}if (major < 22) process.exit(1);\nwidgets.spin();`,
        `${major}if (major < 22) { console.error('old'); process.exit(1); }\nfunction main() { widgets.spin(); }`,
        `${major}assert(major >= 22);\nwidgets.spin();`,
        `${major}major >= 22 || process.exit(1);\nwidgets.spin();`,
        `${major}if (major >= 22) enable();\nwidgets.spin();`,
        `${major}it('x', { skip: major < 22 }, () => { widgets.spin(); });`,
        `${major}switch (major) { case 24: widgets.spin(); }`,
        "import { versions as running } from 'node:process';\nif (running.node > '22') widgets.spin();",
      ],
    ],
    [
      `break ${SPIN}; advice `,
      [
        'const h = { ua: process.version };\nif (!h.auth) login();\nwidgets.spin();',
        'const h = { ua: process.version };\nif (!h.auth) process.exit(1);\nwidgets.spin();',
        'const isBun = !!process.versions.bun;\nif (!isBun) patch();\nwidgets.spin();',
        'if (process.versions.bun > 1) process.exit(1);\nwidgets.spin();',
        'if (process.versions.node) widgets.spin();',
      ],
    ],
  ] as const) {
    for (const code of codes) {
      const { breaks, advice } = await judged(gapless, [added(`${NS}${code}\n`)]);
      const keys = (found: readonly Finding[]) => found.map(({ key }) => key).join(' ');
      version[code] = `break ${keys(breaks)}; advice ${keys(advice)}`;
      wanted[code] = expected;
    }
  }
  // A later line that lacks the API is one of the newer versions: 23.0 lacks what came in 23.4 and 22.12.
  assert.equal(await said(`${NS}${major}if (major < 22) process.exit(1);\nwidgets.spin();`, 'src/x.ts'), `break ${SPIN}; advice `);
  assert.deepEqual(version, wanted);
});

test('a computed test, or a call in a condition that is given the name, makes the other uses advice', async () => {
  const late = api({ added: NEW });
  const TURN = 'node:widgets#turn';
  const apis = { [SPIN]: late, [TURN]: late };
  const forms: readonly (readonly [string, string])[] = [
    [NS, 'src/x.ts'],
    ["const widgets = require('node:widgets');\n", 'src/x.js'],
  ];
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  const expect = async (code: string, expected: string): Promise<void> => {
    for (const [preamble, file] of forms) {
      const { breaks, advice } = await judged(apis, [added(`${preamble}${code}\nwidgets.spin();\nwidgets.turn();\n`, file)]);
      const keys = (found: readonly Finding[]) => found.map(({ key }) => key).sort().join(' ');
      got[`${file}: ${code}`] = `break ${keys(breaks)}; advice ${keys(advice)}`;
      want[`${file}: ${code}`] = expected;
    }
  };

  const name = "const name = 'spin';\n";
  for (const code of [
    `${name}if (name in widgets) run();`,
    `${name}if (widgets[name]) run();`,
    "export const all = ['spin'].every((n) => n in widgets);",
    `${name}export const has = typeof widgets[name] === 'function';`,
    "if (canUse('spin')) run();",
  ]) {
    await expect(code, `break ${TURN}; advice ${SPIN}`);
  }
  for (const code of [
    // No string of the file is the name.
    "const name = pick();\nif (name in widgets) run();",
    "const name = pick();\nif (widgets[name]) run();",
    "export const all = [first].every((n) => n in widgets);",
    "const name = pick();\nexport const has = typeof widgets[name] === 'function';",
    "if (canUse(name)) run();",
    // A string without a test, a collection of the file, and a test of the module.
    name,
    "const seen = new Set();\nif (seen.has('spin')) run();",
    "const seen = new Map();\nif (seen.has('spin')) run();",
    "const seen = [];\nif (seen.includes('spin')) run();",
    `${name}if (widgets) run();`,
    `${name}if (supports(widgets)) run();`,
    `${name}export const size = Object.keys(widgets).length;`,
  ]) {
    await expect(code, `break ${SPIN} ${TURN}; advice `);
  }

  assert.deepEqual(got, want);
});

test('a comparison of the version that is high enough for an API makes its unproven uses advice (D-61)', async () => {
  const lines = [20, 21, 22, 23, 24];
  const [TURN, LATE] = ['node:widgets#turn', 'node:widgets#late'];
  const apis = {
    [SPIN]: api({ added: ['22.0.0'] }),
    [TURN]: api({ added: ['24.0.0'] }),
    [LATE]: api({ added: ['22.3.0'] }),
    'node:gears': api({ added: ['24.0.0'] }),
  };
  const asked: Asked = { engines: '>=20', facts: factsOf(apis, { ready: lines, needed: lines }) };
  const said = async (code: string): Promise<string> => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`)], asked);
    const keys = (found: readonly Finding[]) => found.map(({ key }) => key.replace(/^node:(widgets#)?/, '')).sort().join(' ');
    return `break ${keys(breaks)}; advice ${keys(advice)}`;
  };
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  const expect = async (code: string, expected: string): Promise<void> => {
    got[code] = await said(code);
    want[code] = expected;
  };
  const semver = "import semver from 'semver';\n";
  const major = "const major = Number(process.versions.node.split('.')[0]);\n";
  const both = `${NS}widgets.spin();\nwidgets.turn();\n`;
  const covered = 'break turn; advice spin';

  // The version may come through names and the ordinary ways to read a part of it.
  for (const read of [
    major,
    "const [major] = process.versions.node.split('.').map(Number);\n",
    'const major = parseInt(process.versions.node, 10);\n',
    `${semver}const major = semver.major(process.version);\n`,
    "const major = Number(process.version.slice(1).split('.')[0]);\n",
    'const { node } = process.versions;\nconst major = +node.split(".")[0];\n',
    "function nodeMajor() { return Number(process.versions.node.split('.')[0]); }\nconst major = nodeMajor();\n",
  ]) {
    await expect(`${read}if (major < 22) process.exit(1);\n${both}`, covered);
  }
  // Or through a property of an object, a class or `this`.
  for (const [read, name] of [
    ["const env = { major: Number(process.versions.node.split('.')[0]) };\n", 'env.major'],
    ["class Env { static major = Number(process.versions.node.split('.')[0]); }\n", 'Env.major'],
    ["class Env { constructor() { this.major = Number(process.versions.node.split('.')[0]); } }\n", 'new Env().major'],
    ['exports.running = process.version;\n', 'exports.running'],
  ] as const) {
    await expect(`${read}if (${name} < 22) process.exit(1);\n${both}`, covered);
  }

  // Where it stands does not matter, nor which way it points or what its branch does.
  for (const check of [
    'function check() { if (major < 22) process.exit(1); }\ncheck();',
    'async function check() { if (major < 22) process.exit(1); }\nawait check();',
    "function check() { if (major < 22) logger.fatal('old'); }\ncheck();",
    "function check() { if (major < 22) program.error('old'); }\ncheck();",
    'function check() { if (major < 22) throw new Error(); }\ncheck();',
    'class A { check() { if (major < 22) throw new Error(); } }\nnew A().check();',
    'const env = { get ok() { if (major < 22) throw new Error(); return true; } };\nenv.ok;',
    'class A { static check() { if (major < 22) throw new Error(); } }\nA.check();',
    'this.check = () => { if (major < 22) throw new Error(); };',
    'exports.check = function () { if (major < 22) process.exit(1); };',
    'if (major >= 22) enable();',
    'if (major > 21) enable();',
    'if (major <= 21) process.exit(1);',
    'if (22 > major) process.exit(1);',
    'export const fresh = 22 <= major;',
    "it('x', { skip: major < 22 }, () => {});",
    "switch (major) { case 18: case 22: break; }",
  ]) {
    await expect(`${major}${check}\n${both}`, covered);
  }
  for (const check of [
    "if (semver.satisfies(process.versions.node, '>=18 <22')) process.exit(1);",
    "if (!atLeast(process.version, '22.0.0')) throw new Error();",
    "if (!atLeast(process.versions.node, 22)) throw new Error();",
    "if (!process.version.startsWith('v22.')) warn();",
    'if (![18, 22].includes(Number(process.versions.node.split(".")[0]))) process.exit(1);',
    "const MIN = '22.0.0';\nif (semver.lt(process.version, MIN)) process.exit(1);",
    'const MIN = 22;\nif (Number(process.versions.node.split(".")[0]) < MIN) process.exit(1);',
    "if (process.version < 'v22') process.exit(1);",
  ]) {
    await expect(`${semver}${check}\n${both}`, covered);
  }

  // A number that cannot be read covers every API.
  for (const check of [
    "import { MIN } from './min.ts';\nif (Number(process.versions.node.split('.')[0]) < MIN) process.exit(1);",
    `${semver}import pkg from './package.json' with { type: 'json' };\nif (!semver.satisfies(process.version, pkg.engines.node)) process.exit(1);`,
  ]) {
    await expect(`${check}\n${both}`, 'break ; advice spin turn');
  }

  // A comparison of the major names the whole line, a full version names itself.
  const late = `${NS}widgets.late();\n`;
  await expect(`${major}if (major < 22) process.exit(1);\n${late}`, 'break ; advice late');
  await expect(`${semver}if (!semver.gte(process.version, '22.0.0')) process.exit(1);\n${late}`, 'break late; advice ');
  await expect(`${semver}if (!semver.gte(process.version, '22.3.0')) process.exit(1);\n${late}`, 'break ; advice late');

  // A lower number, a mere mention, another runtime's version and no comparison change nothing.
  const spin = `${NS}widgets.spin();\n`;
  for (const beside of [
    '',
    `${major}if (major >= 20) enable();`,
    `${major}if (major < 21) process.exit(1);`,
    'export function f() { if (!send(process.version)) return; }',
    "import fs from 'node:fs';\nif (!fs.existsSync(path.join(d, process.version))) process.exit(1);",
    'const h = { ua: process.version };\nif (!h.auth) login();',
    'const h = { ua: process.version };\nif (h.ua) login();',
    'send(process.version);\nif (!process.versions.bun) patch();',
    'if (process.versions.bun > "1.0.0") patch();',
    'if (typeof process.versions.node === "string") patch();',
    'if (process.versions.node !== undefined && process.versions.node !== "") patch();',
    'export const size = [process.version].join(", ", 99);',
  ]) {
    await expect(`${beside}\n${spin}`, 'break spin; advice ');
  }

  // A static import by name fails before the version is compared; a module that is loaded behind the comparison does not.
  await expect(`${major}if (major < 22) process.exit(1);\nimport { spin } from 'node:widgets';\nspin();`, 'break spin; advice ');
  await expect(`${major}if (major >= 24) require('node:gears');`, 'break ; advice gears');
  await expect(`${major}if (major >= 22) require('node:gears');`, 'break gears; advice ');

  // What a published form lets through is still no finding.
  await expect(`${semver}${NS}if (semver.gte(process.versions.node, '22.0.0')) widgets.spin();`, 'break ; advice ');
  await expect(`${semver}${NS}if (semver.gte(process.versions.node, '22.0.0')) widgets.turn();`, 'break turn; advice ');
  assert.deepEqual(got, want);
});

test('a string is a question about a member only with its module, or as the one argument of a plain function', async () => {
  const added24 = api({ added: ['24.0.0'] });
  const apis = { [SPIN]: added24, 'node:widgets#Gear.make': added24, 'node:gears': added24, 'global#import.meta.dirname': added24 };
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  const expect = async (code: string, expected: string): Promise<void> => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`)], { facts: factsOf(apis, { globals: ['import.meta'] }) });
    const keys = (found: readonly Finding[]) => found.map(({ key }) => key).sort().join(' ');
    got[code] = `break ${keys(breaks)}; advice ${keys(advice)}`;
    want[code] = expected;
  };

  // In a file that tests nothing, none of these hides the break.
  for (const beside of [
    "if (args.includes('spin')) run();",
    "if (tags.has('spin')) run();",
    "if (fs.existsSync(path.join(root, 'node_modules', 'spin'))) run();",
    "assert.ok(out.includes('spin'));",
    "if (features.supports(1, 'spin')) run();",
    "if (canUse(['spin'])) run();",
    "if (canUse(wrap('spin'))) run();",
    "if (canUse('spin', 1)) run();",
    "if (check(cache, 'spin')) run();",
    "const ok = canUse('spin');\nrun(ok);",
    "const found = list.find('spin');\nif (found) run();",
  ]) {
    await expect(`${NS}${beside}\nwidgets.spin();`, `break ${SPIN}; advice `);
  }
  await expect(`${NS}if (canUse('Gear')) run();\nwidgets.Gear.make();`, 'break node:widgets#Gear.make; advice ');
  for (const part of ['import', 'meta']) {
    await expect(`if (canUse('${part}')) run();\nexport const d = import.meta.dirname;`, 'break global#import.meta.dirname; advice ');
  }

  for (const beside of [
    "const ok = has(widgets, 'spin');\nif (ok) run();",
    "const ok = isFunction(widgets.spin);\nif (ok) run();",
    "if (has(widgets, 'spin')) run();",
    "if (canUse('spin')) run();",
    "const ok = canUse('spin');\nif (ok) run();",
  ]) {
    await expect(`${NS}${beside}\nwidgets.spin();`, `break ; advice ${SPIN}`);
  }
  await expect("if (canUse('dirname')) run();\nexport const d = import.meta.dirname;", 'break ; advice global#import.meta.dirname');

  // Loading a module is no question about it.
  for (const load of [
    "if (require('node:gears')) run();",
    "const kind = typeof require('node:gears');",
    "if (await import('node:gears')) run();",
  ]) {
    await expect(load, 'break node:gears; advice ');
  }
  assert.deepEqual(got, want);
});

/**
 * `spin` came in 22.0.0, `dent` in 22.13.0 and 23.4.0, and `old` was removed in 23.0.0. The range is `>=20`.
 * What each text gives for them is compared with what is wanted, all at once.
 */
async function versionTable(
  groups: readonly (readonly [expected: string, codes: readonly string[]])[],
  more: Readonly<Record<string, ApiFacts>> = {},
): Promise<void> {
  const lines = [20, 21, 22, 23, 24];
  const apis = {
    [SPIN]: api({ added: ['22.0.0'] }),
    'node:widgets#dent': api({ added: ['23.4.0', '22.13.0'] }),
    'node:widgets#old': api({ added: ['10.0.0'], removed: ['23.0.0'] }),
    ...more,
  };
  const asked: Asked = { engines: '>=20', facts: factsOf(apis, { ready: lines, needed: lines }) };
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  for (const [expected, codes] of groups) {
    for (const code of codes) {
      const file = code.includes('require(') ? 'src/x.js' : 'src/x.ts';
      const { breaks, advice } = await judged(apis, [added(`${code}\n`, file)], asked);
      const keys = (found: readonly Finding[]) => found.map(({ key }) => key.replace('node:widgets#', '')).sort().join(' ');
      got[code] = `break ${keys(breaks)}; advice ${keys(advice)}`;
      want[code] = expected;
    }
  }
  assert.deepEqual(got, want);
}

const MAJOR = "const major = Number(process.versions.node.split('.')[0]);\n";
const SEMVER = "import semver from 'semver';\n";
const PKG = "import pkg from './package.json' with { type: 'json' };\n";
const MIN = "import { MIN } from './min.ts';\n";
const USE = '\nwidgets.spin();';
const DENT = '\nwidgets.dent();';
const BROKE = 'break spin; advice ';
const TOLD = 'break ; advice spin';

test('the running version travels by binding, never by the spelling of a property', async () => {
  await versionTable([
    [
      BROKE,
      [
        `${NS}res.json({ version: process.version });\nif (manifest.version !== cache.version) rebuild();${USE}`,
        `${NS}const info = { version: process.version };\nif (latest.version !== pkg.version) notify();${USE}`,
        `${NS}export const env = { node: process.versions.node };\nif (path.node.start === other.node.start) x();${USE}`,
        `${NS}opts.ua = process.version;\nif (cfg.ua > 30) x();${USE}`,
        `${NS}function main() { run(); return { n: process.version }; }\nconst r = main();\nif (r.failed > 30) exit();${USE}`,
      ],
    ],
    [
      TOLD,
      [
        `${NS}const info = { runtime: { node: process.versions.node } };\nif (info.runtime.node < '22') exit();${USE}`,
        `${NS}const env = Object.freeze({ node: process.versions.node });\nif (env.node < '22') exit();${USE}`,
        `${NS}const info = {};\ninfo.node = process.versions.node;\nif (info.node < '22') exit();${USE}`,
        `${NS}function read() { return { node: process.versions.node }; }\nconst r = read();\nif (r.node < '22') exit();${USE}`,
        `${NS}const env = { major() { return Number(process.versions.node.split('.')[0]); } };\nif (env.major() < 22) exit();${USE}`,
        `${NS}class Env { major = Number(process.versions.node.split('.')[0]); check() { if (this.major < 22) exit(); } }${USE}`,
      ],
    ],
  ]);
});

test('a number that is no Node major names nothing', async () => {
  await versionTable([
    [
      BROKE,
      [
        `${NS}const res = await fetch(url, process.version);\nif (res.status !== 200) throw 1;${USE}`,
        `${NS}const ua = 'x/' + process.version;\nif (ua.length > 200) trim();${USE}`,
        `${NS}const banner = 'node ' + process.version;\nif (banner.length > 40) trim();${USE}`,
        `${NS}if (process.versions.modules !== '115') rebuild();${USE}`,
        `${NS}if (process.versions.openssl >= '3') x();${USE}`,
        `${NS}if (process.versions['unicode'] > '15') x();${USE}`,
        `${NS}if (process.version.indexOf('v') !== -1) x();${USE}`,
        `${NS}const res = await ping(process.version);\nif (res.ok === false) x();${USE}`,
        `${NS}const load = measure(process.version);\nif (load > 99.5) x();${USE}`,
      ],
    ],
  ]);
});

test('a call compares only when its own result is tested', async () => {
  await versionTable([
    [
      BROKE,
      [
        `${NS}send(process.version, 30);${USE}`,
        `${NS}report('node', process.version, 64);${USE}`,
        `${NS}const b = Buffer.alloc(32, process.version);\nwrite(b);${USE}`,
        `${NS}setTimeout(() => log(process.version), 50);${USE}`,
        `${NS}emit('boot', () => { run(process.version, 40); });${USE}`,
        `${NS}if (ready) send(process.version, 30);${USE}`,
      ],
    ],
    [
      TOLD,
      [
        `${NS}if (!atLeast(process.version, '22.0.0')) exit();${USE}`,
        `${NS}assert(atLeast(process.version, '22.0.0'));${USE}`,
        `${NS}const ok = atLeast(process.version, 22);\nif (ok) run();${USE}`,
        `${NS}const ok = atLeast(process.version, 22);\nconst both = ok && ready;\nif (both) run();${USE}`,
        `${NS}export const supported = () => atLeast(process.version, 22);${USE}`,
        `${NS}export function supported() { return atLeast(process.version, 22); }${USE}`,
        `${NS}export const fresh = atLeast(process.version, 22) ? 1 : 0;${USE}`,
        `${NS}if (await atLeast(process.version, 22)) run();${USE}`,
        `${NS}it('x', { skip: older(process.version, 22) }, () => {});${USE}`,
      ],
    ],
  ]);
});

test('semver by its files is semver', async () => {
  const cases: string[] = [];
  for (const [name, call] of [
    ['satisfies', "satisfies(process.version, '>=22')"],
    ['gte', "gte(process.version, '22.0.0')"],
    ['gt', "gt(process.version, '22.0.0')"],
    ['lt', "lt(process.version, '22.0.0')"],
    ['lte', "lte(process.version, '22.0.0')"],
    ['compare', "compare(process.version, '22.0.0') < 0"],
    ['cmp', "cmp(process.version, '>=', '22.0.0')"],
  ] as const) {
    for (const file of [`semver/functions/${name}`, `semver/functions/${name}.js`]) {
      cases.push(`${NS}import ${name} from '${file}';\nif (${call}) run();${USE}`);
      cases.push(`const widgets = require('node:widgets');\nconst ${name} = require('${file}');\nif (${call}) run();${USE}`);
    }
  }
  cases.push(`${NS}import major from 'semver/functions/major.js';\nif (major(process.version) < 22) exit();${USE}`);
  await versionTable([
    [TOLD, cases],
    [
      'break ; advice ',
      [
        `${NS}import gte from 'semver/functions/gte.js';\nif (gte(process.versions.node, '22.0.0')) widgets.spin();`,
        `${NS}import satisfies from 'semver/functions/satisfies';\nif (satisfies(process.versions.node, '>=22')) widgets.spin();`,
        `const widgets = require('node:widgets');\nconst gte = require('semver/functions/gte.js');\nif (gte(process.versions.node, '22.0.0')) widgets.spin();`,
      ],
    ],
  ]);
});

test('the version taken out of the process by a pattern is the running version', async () => {
  const read = "Number(node.split('.')[0]) < 22) exit();";
  await versionTable([
    [
      TOLD,
      [
        `${NS}const { versions } = process;\nif (versions.node < '22') exit();${USE}`,
        `${NS}const { versions: { node } } = process;\nif (${read}${USE}`,
        `${NS}const { node } = process.versions;\nif (${read}${USE}`,
        `${NS}const { node } = process.versions;\nif (parseInt(node, 10) < 22) exit();${USE}`,
        `${NS}${SEMVER}const { version } = process;\nif (semver.lt(version, '22.0.0')) exit();${USE}`,
        `${NS}import process from 'node:process';\nconst { versions } = process;\nif (versions.node < '22') exit();${USE}`,
        `${NS}const { versions } = globalThis.process;\nif (versions.node < '22') exit();${USE}`,
      ],
    ],
    [BROKE, [`${NS}const { versions } = mine;\nif (versions.node < '22') exit();${USE}`, `${NS}const { versions } = process;\nif (versions.modules < '22') exit();${USE}`]],
  ]);
});

test('a tested call with the version and one more argument that cannot be read covers every API', async () => {
  await versionTable([
    [
      TOLD,
      [
        `${NS}${MIN}if (!atLeast(process.versions.node, MIN)) exit();${USE}`,
        `${NS}${MIN}if (compareVersions(process.versions.node, MIN) < 0) exit();${USE}`,
        `${NS}${PKG}${SEMVER}if (!semver.satisfies(process.version, pkg.engines.node)) exit();${USE}`,
        `${NS}${MIN}if (process.version.localeCompare(MIN) < 0) exit();${USE}`,
      ],
    ],
    [
      BROKE,
      [
        `${NS}send(process.version);${USE}`,
        `${NS}if (!send(process.version)) exit();${USE}`,
        `${NS}${MIN}send(process.version, MIN);${USE}`,
        `${NS}if (!send(process.version, { retry: true })) exit();${USE}`,
        `${NS}if (fs.existsSync(path.join(dir, process.version))) run();${USE}`,
      ],
    ],
  ]);
});

test('the list of a module’s names is a question about them', async () => {
  const forms: string[] = [];
  for (const list of ['Object.keys(widgets)', 'Object.getOwnPropertyNames(widgets)', 'Reflect.ownKeys(widgets)']) {
    forms.push(`${NS}if (${list}.includes('spin')) run();${USE}`);
  }
  await versionTable([
    [
      TOLD,
      [
        ...forms,
        `${NS}const names = Object.keys(widgets);\nif (names.indexOf('spin') !== -1) run();${USE}`,
        `${NS}const names = new Set(Object.keys(widgets));\nif (names.has('spin')) run();${USE}`,
        `${NS}const has = (name) => Object.getOwnPropertyNames(widgets).includes(name);\nif (has('spin')) run();${USE}`,
        `${NS}const name = 'spin';\nif (Object.keys(widgets).includes(name)) run();${USE}`,
        `${NS}export const has = Object.keys(widgets).some((key) => key === 'spin');${USE}`,
        `${NS}import _ from 'lodash';\nif (_.includes(Object.keys(widgets), 'spin')) run();${USE}`,
      ],
    ],
    [
      BROKE,
      [
        `${NS}export const size = Object.keys(widgets).length;\nexport const d = 'spin';${USE}`,
        `${NS}if (Object.keys(cache).includes('spin')) run();${USE}`,
        `${NS}const names = [];\nif (names.includes('spin')) run();${USE}`,
        `${NS}const Object = mine;\nif (Object.keys(widgets).includes('spin')) run();${USE}`,
      ],
    ],
  ]);
});

test('a helper that returns a call given the member asks for it', async () => {
  await versionTable([
    [
      TOLD,
      [
        `${NS}const hasSpin = () => isFn(widgets.spin);\nif (hasSpin()) run();${USE}`,
        `${NS}function hasSpin() { return isFn(widgets.spin); }\nif (hasSpin()) run();${USE}`,
        `${NS}if (hasSpin()) run();\nfunction hasSpin() { const fn = 1; return isFn(widgets.spin); }${USE}`,
      ],
    ],
    [BROKE, [`${NS}const run = () => isFn(widgets.spin);\nrun();${USE}`, `${NS}const has = () => isFn(widgets.turn);\nif (has()) run();${USE}`]],
  ]);
});

test('a comparison that lets a closed set of versions through covers what they all have', async () => {
  const told = 'break ; advice dent';
  await versionTable([
    [
      told,
      [
        `${NS}${MAJOR}if (major === 22) run();${DENT}`,
        `${NS}${MAJOR}if (major !== 22) exit();${DENT}`,
        `${NS}${MAJOR}switch (major) { case 22: break; }${DENT}`,
        `${NS}${SEMVER}if (semver.satisfies(process.version, '^22.13.0')) run();${DENT}`,
        `${NS}${SEMVER}if (semver.satisfies(process.versions.node, wanted) || semver.satisfies(process.version, '~22.14.0')) run();${DENT}`,
        `${NS}${SEMVER}if (semver.satisfies(process.version, '^22.13.0 || >=23.4.0')) run();${DENT}`,
      ],
    ],
    [
      'break dent; advice ',
      [
        `${NS}${MAJOR}if (major >= 22) run();${DENT}`,
        `${NS}${MAJOR}if (major === 21) run();${DENT}`,
        `${NS}${SEMVER}if (semver.satisfies(process.version, '^22.0.0')) run();${DENT}`,
        `${NS}${SEMVER}if (semver.gte(process.version, '22.13.0')) run();${DENT}`,
      ],
    ],
  ]);
});

test('an API that was removed is covered by a number above the lowest version and not above the removal', async () => {
  const old = '\nwidgets.old();';
  await versionTable([
    [
      'break ; advice old',
      [
        `${NS}${MAJOR}if (major < 22) widgets.old();`,
        `${NS}${MAJOR}if (major < 23) widgets.old();`,
        `${NS}${MAJOR}if (major === 20) widgets.old();`,
        `${NS}${SEMVER}if (semver.gte(process.versions.node, '22.0.0')) run(); else widgets.old();`,
      ],
    ],
    [
      'break old; advice ',
      [
        `${NS}${MAJOR}if (major >= 24) run(); else widgets.old();`,
        `${NS}${MAJOR}if (major >= 20) run();${old}`,
        `${NS}${MAJOR}if (major < 18) run();${old}`,
      ],
    ],
  ]);
});

test('a call whose result is not used compares a version that is written as text', async () => {
  await versionTable([
    [
      TOLD,
      [
        `${NS}assertNode(process.version, '22.0.0');${USE}`,
        `${NS}assertNode(process.versions.node, '>=22');${USE}`,
        `${NS}const MIN_VERSION = 'v22.1.0';\nensure(process.versions.node, MIN_VERSION);${USE}`,
      ],
    ],
    [
      BROKE,
      [
        `${NS}send(process.version, 30);${USE}`,
        `${NS}const SIZE = 30;\nsend(process.version, SIZE);${USE}`,
        `${NS}${MIN}ensure(process.version, MIN);${USE}`,
        `${NS}${PKG}checkNode(process.version, pkg.engines.node);${USE}`,
        `${NS}send(process.version, 'utf8');${USE}`,
      ],
    ],
  ]);
});

/** `turn` came in 24.0.0, above every number that the next two tables compare with. */
const TURN = { 'node:widgets#turn': api({ added: ['24.0.0'] }) };

test('the ways a version travels', async () => {
  const PARTS = "const [major, minor] = process.versions.node.split('.').map(Number);\n";
  const STOP = 'if (major < 22) process.exit(1);';
  const BOTH = '\nwidgets.spin();\nwidgets.turn();';
  const moved = (code: string): string => `${NS}${code}${BOTH}`;
  await versionTable([
    [
      'break turn; advice spin',
      [
        // A shorthand property, and a destructuring with and without a new name.
        `${PARTS}const node = { major, minor };\nif (node.major < 22) process.exit(1);`,
        `${PARTS}const node = { major, minor };\nconst { major: m } = node;\nif (m < 22) process.exit(1);`,
        `function v() { ${PARTS}return { major, minor }; }\nconst { major } = v();\n${STOP}`,
        `${PARTS}const o = { major: minor };\nconst { major: m } = o;\nif (m < 22) process.exit(1);`,
        // A parameter, a parameter with a default, and an assignment to a list.
        `function check(v) { if (v < 22) process.exit(1); }\ncheck(Number(process.versions.node.split('.')[0]));`,
        `export function check(version = process.versions.node) { if (parseInt(version, 10) < 22) throw new Error(); }\ncheck();`,
        `function read({ nodeVersion = process.version }) { if (Number(nodeVersion.slice(1).split('.')[0]) < 22) process.exit(1); }\nread({});`,
        `let major, minor;\n[major, minor] = process.versions.node.split('.').map(Number);\n${STOP}`,
        `(function (v) { if (parseInt(v, 10) < 22) process.exit(1); })(process.versions.node);`,
        `Promise.resolve(process.versions.node).then((v) => { if (parseInt(v) < 22) process.exit(1); });`,
        // A class field, a map, what holds it, and what reduces or writes it.
        `class Env { major = Number(process.versions.node.split('.')[0]); check() { if (this.major < 22) process.exit(1); } }\nnew Env().check();`,
        `${MAJOR}const env = new Map([['major', major]]);\nif (env.get('major') < 22) process.exit(1);`,
        `const env = Object.fromEntries([['major', process.versions.node]]);\nif (parseInt(env.major, 10) < 22) process.exit(1);`,
        `${MAJOR}const sum = [major].reduce((a, b) => a + b, 0);\nif (sum < 22) process.exit(1);`,
        'const v = read`${process.versions.node}`;\nif (v < 22) process.exit(1);',
        `const [major] = process.versions.node.split('.').map(Number);\n${STOP}`,
        `${MAJOR}if (![18, 22].includes(major)) process.exit(1);`,
        `${MAJOR}export const lts = new Set([18, 22]).has(info.major);`,
        // What a call is given: a version as text, of a value that came some way.
        `const info = { node: process.versions.node };\nif (!atLeast(info.node, '22.0.0')) process.exit(1);`,
        `${SEMVER}const info = { node: process.versions.node };\nif (!semver.satisfies(info.node, '>=22')) process.exit(1);`,
        `const NODE = process.versions.node;\nif (!atLeast('22.0.0')) process.exit(1);`,
        // From another file: a name says that it is Node's version.
        `import { nodeMajor } from './env.ts';\nif (nodeMajor < 22) process.exit(1);`,
        `import { NODE_VERSION } from './env.ts';\nif (NODE_VERSION < 'v22') process.exit(1);`,
        `import { nodeVersion } from './env.ts';\nif (nodeVersion.major < 22) process.exit(1);`,
        `${SEMVER}import { nodeVersion } from './env.ts';\nif (semver.lt(nodeVersion, '22.0.0')) process.exit(1);`,
      ].map(moved),
    ],
    [
      // Comparisons that say nothing of a Node major the project could run on.
      'break spin turn; advice ',
      [
        'if (count < 22) x();',
        ...[
          'if (res.status !== 200) x();',
          'if (ua.length > 22) x();',
          'const n = list.length;\nif (n > 22) x();',
          "if (process.versions.modules !== '22') x();",
          "const { versions } = process;\nif (versions.modules !== '22') x();",
          'const abi = process.versions.modules;\nif (abi > 22) x();',
          'if (retries > 60) x();',
          'if (major >= 20) x();',
          'if (major >= 25) x();',
          '',
        ].map((compared) => `${MAJOR}${compared}`),
      ].map(moved),
    ],
  ], TURN);
});

test('a number that cannot be read covers every API only beside the running version', async () => {
  const BOTH = '\nwidgets.spin();\nwidgets.turn();';
  await versionTable([
    ['break ; advice spin turn', [`${NS}${MIN}${MAJOR}if (major < MIN) process.exit(1);`, `${NS}${MIN}if (!atLeast(process.versions.node, MIN)) process.exit(1);`].map((code) => `${code}${BOTH}`)],
    [
      'break spin turn; advice ',
      [`${NS}${MAJOR}if (manifest.version !== cache.version) rebuild();`, `${NS}${MIN}import { nodeMajor } from './env.ts';\nif (nodeMajor < MIN) x();`].map((code) => `${code}${BOTH}`),
    ],
  ], TURN);
});

test('a range with a lower end, and a version in a property, make advice of what they cover and of nothing else (D-61)', async () => {
  const lines = [20, 21, 22, 23, 24, 25, 26];
  const apis = { [SPIN]: api({ added: ['22.0.0'] }), 'node:widgets#turn': api({ added: ['24.0.0'] }) };
  const asked: Asked = { engines: '>=20', facts: factsOf(apis, { ready: lines, needed: lines }) };
  const said = async (code: string) => {
    const { breaks, advice } = await judged(apis, [added(`${code}\nwidgets.spin();\nwidgets.turn();\n`)], asked);
    const names = (findings: readonly Finding[]) => findings.map(({ key }) => key.split('#')[1]).join(' ');
    return `break ${names(breaks)}; advice ${names(advice)}`;
  };
  const SEMVER = `${NS}import semver from 'semver';\n`;
  const range = (text: string) => `${SEMVER}if (!semver.satisfies(process.version, '${text}')) process.exit(1);`;
  const MAJOR = "const major = Number(process.versions.node.split('.')[0]);\n";
  const UNREAD = "import { MIN } from './env.ts';\n";
  const table: readonly (readonly [string, readonly string[]])[] = [
    ['break turn; advice spin', [range('>=22 <27'), range('>=22 <=26'), range('>=22.0.0 <30')]],
    ['break spin turn; advice ', [range('>=20 <27'), range('<27')]],
    [
      'break ; advice spin turn',
      [
        `${NS}${UNREAD}const info = { major: Number(process.versions.node.split('.')[0]) };\nif (info.major < MIN) process.exit(1);`,
        `${NS}${UNREAD}class Env { version = process.version; check() { if (this.version < MIN) process.exit(1); } }`,
        `${SEMVER}import pkg from './package.json';\nconst info = { node: process.versions.node };\nif (!semver.satisfies(info.node, pkg.engines.node)) process.exit(1);`,
      ],
    ],
    [
      'break spin turn; advice ',
      [
        // A parameter is not what the file writes the version into: only one name is followed.
        `${NS}${UNREAD}${MAJOR}function check(env) { if (env.major < MIN) process.exit(1); }\ncheck({ major });`,
        `${NS}console.log(process.version);\nif (manifest.version !== cache.version) rebuild();`,
        `${NS}console.log(process.version);\nif (res.status !== expected) rebuild();`,
        `${NS}console.log(process.version);\nif (row.major < limit) rebuild();`,
        `${NS}import manifest from './package.json';\nlog({ version: process.version });\nif (manifest.version !== cached) rebuild();`,
      ],
    ],
  ];
  for (const [expected, codes] of table) {
    for (const code of codes) assert.equal(await said(code), expected, code);
  }
});

/** The ways to load a module that D-63 reads, each using `widgets.spin` so that only the way differs. */
const CREATED = "import { createRequire } from 'node:module';\n";
const SPINS: readonly string[] = [
  `${CREATED}const require = createRequire(import.meta.url);\nrequire('widgets').spin();`,
  "import module from 'node:module';\nconst req = module.createRequire(__filename);\nconst { spin } = req('widgets');\nspin();",
  "import { createRequire as make } from 'module';\nmake(import.meta.url)('widgets').spin();",
  "import * as m from 'node:module';\nconst load = m.createRequire(import.meta.url);\nconst w = load('widgets');\nw.spin();",
  "const { createRequire } = require('node:module');\nconst req = createRequire(__filename);\nreq('widgets').spin();",
  "const { createRequire } = await import('node:module');\nconst req = createRequire(import.meta.url) as NodeRequire;\nreq('widgets').spin();",
  "import('widgets').then((w) => w.spin());",
  "import('widgets').then(({ spin }) => spin());",
  "import('widgets').then(async function (w) { w.spin(); });",
  "import('widgets').then((w: any) => w.spin());",
  "const p = import('widgets');\n(await p).spin();",
  "const p = import('widgets');\nconst w = await p;\nw.spin();",
  "const p = import('widgets');\np.then((w) => w.spin());",
  "const [a, w] = await Promise.all([import('x'), import('widgets')]);\nw.spin();",
  "const [, { spin }] = await Promise.all([import('x'), import('widgets')]);\nspin();",
  "Promise.all([import('x'), import('widgets')]).then(([a, w]) => w.spin());",
  "import('widgets').finally(done).then((w) => w.spin());",
  "const w = await import('widgets').finally(done);\nw.spin();",
  // A catch protects what stands before it, not what is read after the await.
  "const p = import('widgets');\np.catch(report);\n(await p).spin();",
];

test('how a module is loaded does not decide whether its APIs are judged (D-63)', async () => {
  const apis = { 'node:widgets': api(), [SPIN]: api({ added: NEW }), 'node:widgets#turn': api(), 'node:module': api(), 'node:module#createRequire': api() };
  const keys = async (code: string) => {
    const { breaks, advice } = await judged(apis, [added(`${code}\n`)]);
    return { breaks: breaks.map(({ key }) => key), advice: advice.map(({ key }) => key) };
  };
  for (const code of SPINS) assert.deepEqual(await keys(code), { breaks: [SPIN], advice: [] }, code);

  // What excuses or weakens a finding of `await import()` does the same here.
  const major = "const major = Number(process.versions.node.split('.')[0]);\n";
  for (const [code, said] of [
    ["import('widgets').then((w) => { if (w.spin) w.spin(); });", NOTHING],
    ["import('widgets').then((w) => { if (!w.spin) return; w.spin(); });", NOTHING],
    ["import semver from 'semver';\nif (semver.gte(process.versions.node, '24.0.0')) {\n  import('widgets').then((w) => w.spin());\n}", NOTHING],
    [`${major}if (major >= 24) import('widgets').then((w) => w.spin());`, { breaks: [], advice: [SPIN] }],
    [`${major}if (major < 24) process.exit(1);\nimport('widgets').then((w) => w.spin());`, { breaks: [], advice: [SPIN] }],
    ["export function need(w) { if (!w.spin) throw new Error(); }\nimport('widgets').then((w) => { if (w.spin) log(); });\nimport('widgets').then((w) => w.spin());", { breaks: [], advice: [SPIN] }],
    // A load whose failure is caught: `allSettled` rejects never.
    ["const [r] = await Promise.allSettled([import('widgets')]);\nr.value.spin();", { breaks: [], advice: [SPIN] }],
    ["const [r] = await Promise.allSettled([import('widgets')]);\nconst w = r.value;\nw.spin();", { breaks: [], advice: [SPIN] }],
    ["const [{ value: w }] = await Promise.allSettled([import('widgets')]);\nw.spin();", { breaks: [], advice: [SPIN] }],
    ["import('widgets').then((w) => w.spin()).catch(() => {});", { breaks: [], advice: [SPIN] }],
    ["import('widgets').then((w) => w.spin(), () => {});", { breaks: [], advice: [SPIN] }],
    ["import('widgets').then((w) => w.spin(), report);", { breaks: [], advice: [SPIN] }],
    ["import('widgets').then((w) => w.spin(), handlers.fail);", { breaks: [], advice: [SPIN] }],
    // A value after the comma that is no function takes no failure.
    ["register(import('widgets').then((w) => w.spin()), 'spin');", { breaks: [SPIN], advice: [] }],
    ["import('widgets').catch(fail).then(({ spin }) => spin());", { breaks: [], advice: [SPIN] }],
    ["const { spin } = await import('widgets').catch(() => ({}));\nspin?.();", { breaks: [], advice: [SPIN] }],
    ["(await import('widgets').catch(fail)).spin();", { breaks: [], advice: [SPIN] }],
    ["const [w] = await Promise.all([import('widgets')]).catch(fail);\nw.spin();", { breaks: [], advice: [SPIN] }],
    ["Promise.all([import('widgets')]).then(([w]) => w.spin()).catch(fail);", { breaks: [], advice: [SPIN] }],
    // Another promise's catch protects no load.
    ["import('widgets').then((w) => w.turn());\nwidgets().catch(fail);", NOTHING],
  ] as const) {
    assert.deepEqual(await keys(code), said, code);
  }

  // No load: a `createRequire` of the file's own or of another module, another promise, and another `require`.
  for (const code of [
    "const createRequire = () => load;\nconst require = createRequire();\nrequire('widgets').spin();",
    "import { createRequire } from './own.js';\nconst require = createRequire(import.meta.url);\nrequire('widgets').spin();",
    "import { createRequire } from 'acme';\nconst req = createRequire(import.meta.url);\nreq('widgets').spin();",
    `${CREATED}let req = createRequire(import.meta.url);\nreq = other;\nreq('widgets').spin();`,
    `${CREATED}const req = createRequire(import.meta.url);\nfunction f(req) { req('widgets').spin(); }`,
    "other().then((w) => w.spin());",
    "function f(require) { require('widgets').spin(); }",
    "import(name).then((w) => w.spin());",
    "const Promise = mine;\nconst [w] = await Promise.all([import('widgets')]);\nw.spin();",
  ]) {
    assert.deepEqual(await keys(code), { breaks: [], advice: [] }, code);
  }

  // A file that already had such a use has it on both sides.
  for (const code of [SPINS[0] ?? '', SPINS[6] ?? '', SPINS[13] ?? '']) {
    const { breaks, advice } = await judged(apis, [{ path: 'src/x.ts', before: `${code}\n`, after: `${code}\nlog();\n` }]);
    assert.deepEqual([breaks.map(short), advice.map(({ key }) => key)], [[], [SPIN]], code);
  }
});

test('a whole load that is not awaited is judged as an awaited one is (D-58, D-63)', async () => {
  const beta = api({ stability: '1' });
  const apis = { 'node:gears': beta, 'node:gears#calm': api(), 'node:module': api(), 'node:module#createRequire': api() };
  const module = [`experimental-api node:gears ${ANY_WAY}`];
  for (const code of [
    "import('gears').then((g) => g.calm());",
    "import('gears').then(({ calm }) => calm());",
    "const p = import('gears');\n(await p).calm();",
    `${CREATED}createRequire(import.meta.url)('gears').calm();`,
    `${CREATED}const require = createRequire(import.meta.url);\nconst g = require('gears');\ng.calm();`,
    "const [g] = await Promise.all([import('gears')]);\ng.calm();",
  ]) {
    assert.deepEqual(await told(apis, `${code}\n`), NOTHING, code);
  }
  for (const code of [
    "import('gears');",
    "export const load = () => import('gears');",
    "import('gears').then(run);",
    "import('gears').then((g) => run(g));",
    "const p = import('gears');\nrun(p);",
    "const p = import('gears');\n(await p).calm();\nrun(p);",
    "export const p = import('gears');\n(await p).calm();",
    "await Promise.all([import('gears')]);",
    "import('gears').catch(() => null);",
    `${CREATED}createRequire(import.meta.url)('gears');`,
  ]) {
    assert.deepEqual((await told(apis, `${code}\n`)).breaks, module, code);
  }
});

const caughtApis = {
  'node:widgets': api(),
  [SPIN]: api({ added: NEW }),
  'node:widgets#Gear': api({ added: NEW }),
  'node:gears': api({ added: NEW }),
};
const toldKeys = async (code: string, apis: Readonly<Record<string, ApiFacts>> = caughtApis) => {
  const { breaks, advice } = await judged(apis, [added(`${code}\n`)]);
  return { breaks: breaks.map(({ key }) => key), advice: advice.map(({ key }) => key) };
};

test('an import() in a type position loads nothing, wherever the type stands (D-63)', async () => {
  const apis = { 'node:widgets': api({ stability: '1' }) };
  const D = "import('widgets').Db";
  for (const code of [
    `const db = x as ${D};`,
    `const db = x as ${D} | undefined;`,
    `const db = x as Promise<${D}>;`,
    `const db = x as ${D}[];`,
    "const db = x as typeof import('widgets');",
    `const db = x as /* one */ ${D};`,
    `const db = x satisfies ${D};`,
    `const f = (x: unknown): x is ${D} => x !== null;`,
    `function f(x: unknown): asserts x is ${D} {}`,
    `const m = new Map<string, ${D}>();`,
    "f<typeof import('widgets')>('widgets');",
    "const actual = await vi.importActual<typeof import('widgets')>('widgets');",
    "const actual = await importOriginal<typeof import('widgets') | undefined>();",
    `f<${D}>(y);`,
    `let a: ${D};`,
    `type A<T extends ${D} = ${D}> = T;`,
    `interface I extends B<${D}> {}`,
    `class C implements J<${D}> {}`,
    `function f(): ${D} {}`,
  ]) {
    assert.deepEqual(await toldKeys(code, apis), { breaks: [], advice: [] }, code);
  }
  for (const code of ["export const load = () => import('widgets');", "const db = x as number;\nrun(import('widgets'));", "if (a < b) run(import('widgets'));"]) {
    assert.deepEqual(await toldKeys(code, apis), { breaks: ['node:widgets'], advice: [] }, code);
  }
});

test('an import() of which a member other than of a promise is taken is a type (D-63)', async () => {
  const apis = { 'node:widgets': api({ stability: '1' }) };
  const D = "import('widgets').Db";
  const T = "typeof import('widgets')";
  // The grammar reads the type arguments of some of these calls as comparisons.
  for (const code of [
    `export const s = createContext<{ als: ${D}<string> }>(x);`,
    `createStore<{ db: ${D} }>(init);`,
    `getContext<undefined | ${D}<Ctx>>('als');`,
    `f<{ a: ${D}, b: ${D} }>(x);`,
    `f<{ a: { b: ${D}<string> } }>(x);`,
    `f<A & ${D}>(x);`,
    `f<[A, ${D}]>(x);`,
    `f<A<B<{ db: ${D} }>>>(x);`,
    `f<{\n  als: ${D}<Ctx>;\n  db: ${D};\n}>(\n  x,\n);`,
    `f<{ db: ${T} }>(x);`,
    `f<undefined | ${T}>(x);`,
    `f<{ a: ${T}; b: ${T} }, ${T}>(x);`,
  ]) {
    assert.deepEqual(await toldKeys(code, apis), { breaks: [], advice: [] }, code);
  }
  for (const code of [
    "import('widgets').then(use);",
    "import('widgets')?.then(use);",
    "import('widgets')['then'](use);",
    "import('widgets').catch(fail);",
    "import('widgets').finally(done);",
    "run({ db: import('widgets') });",
    "run(a | import('widgets'));",
  ]) {
    assert.deepEqual(await toldKeys(code, apis), { breaks: ['node:widgets'], advice: [] }, code);
  }
});

test('a name that a caught load is bound to is used as a caught load (D-63)', async () => {
  const caught = "const w = await import('widgets').catch(() => null);\n";
  for (const [code, key] of [
    [`${caught}w.spin();`, SPIN],
    [`${caught}w?.spin();`, SPIN],
    [`${caught}if (w) new w.Gear();`, 'node:widgets#Gear'],
    ["import('widgets').catch(() => null).then((w) => { if (w) w.spin(); });", SPIN],
    ["const p = import('widgets').catch(fail);\np.then((w) => w.spin());", SPIN],
    ["const { Gear } = await import('widgets').catch(() => ({}));\nnew Gear();", 'node:widgets#Gear'],
  ] as const) {
    const said = await toldKeys(code);
    assert.deepEqual([said.breaks, [...new Set(said.advice)]], [[], [key]], code);
  }
  // No catch excuses a level.
  const level = { 'node:widgets': api(), [SPIN]: api({ stability: '1' }) };
  assert.deepEqual(await toldKeys(`${caught}w.spin();`, level), { breaks: [SPIN], advice: [] });
});

test('Promise.allSettled rejects never, and Promise.any only when every entry does (D-63)', async () => {
  for (const code of [
    "const [r] = await Promise.allSettled([import('widgets')]);\nif (r.status === 'fulfilled') r.value.spin();",
    "const [{ value }] = await Promise.allSettled([import('widgets')]);\nvalue?.spin();",
    "Promise.allSettled([import('widgets')]).then(([r]) => r.value.spin());",
    "Promise.allSettled([import('widgets').then((w) => w.spin())]);",
    "Promise.any([import('widgets').then((w) => w.spin()), other()]);",
  ]) {
    assert.deepEqual(await toldKeys(code), { breaks: [], advice: [SPIN] }, code);
  }
  assert.deepEqual(await toldKeys("Promise.any([import('widgets').then((w) => w.spin())]);"), { breaks: [SPIN], advice: [] });
  assert.deepEqual(await toldKeys("const all = await Promise.allSettled([import('gears')]);"), { breaks: [], advice: ['node:gears'] });
});

test('what a load that is handed on lacks is advice, and its level is judged as before (D-63)', async () => {
  for (const code of [
    "export const load = () => import('gears');",
    "let p;\nexport const load = () => (p ??= import('gears'));",
    "register(import('gears'));",
    "export function load() { return import('gears'); }",
  ]) {
    assert.deepEqual(await toldKeys(code), { breaks: [], advice: ['node:gears'] }, code);
    assert.deepEqual(await toldKeys(code, { 'node:gears': api({ stability: '1' }) }), { breaks: ['node:gears'], advice: [] }, code);
  }
  assert.deepEqual(await toldKeys("await import('gears');"), { breaks: ['node:gears'], advice: [] });
});

test('after a spread in the list of Promise.all, positions say nothing (D-63)', async () => {
  for (const code of [
    "const [a, w] = await Promise.all([...tasks, import('widgets')]);\nw.spin();",
    "Promise.all([...tasks, import('widgets')]).then(([a, w]) => w.spin());",
  ]) {
    assert.deepEqual(await toldKeys(code), { breaks: [], advice: [] }, code);
  }
  assert.deepEqual(await toldKeys("const [w] = await Promise.all([import('widgets'), ...tasks]);\nw.spin();"), { breaks: [SPIN], advice: [] });
});

test('a catch on a Promise.all list excuses the loads that stand in the list and nothing else (D-63)', async () => {
  for (const code of [
    "const [w] = await Promise.all([import('widgets')]).catch(() => [null]);\nw?.spin();",
    "const p = import('widgets');\nPromise.all([p]).then(([w]) => w.spin()).catch(fail);",
    "Promise.all([import('widgets')]).then(([w]) => w.spin(), fail);",
  ]) {
    assert.deepEqual(await toldKeys(code), { breaks: [], advice: [SPIN] }, code);
  }
  const NAMED = "import * as other from 'node:widgets';\nawait import('./x.js');\n";
  for (const code of [
    'await Promise.all([other.spin(), b()]).catch(() => {});',
    'Promise.all(other.spin().map(f)).catch(() => {});',
    "await Promise.all([import('./y.js'), other.spin()]).catch(() => {});",
  ]) {
    assert.deepEqual(await toldKeys(`${NAMED}${code}`), { breaks: [SPIN], advice: [] }, code);
  }
});
