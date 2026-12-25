/**
 * Hand-written rules in a judgement (RULE-02, RULE-05; D-23; plan 05-22). Every rule, module, name and person here is
 * invented, but for the Node module names that a test of the `node:` prefix needs. The real built-in grammars parse the
 * text, and nothing else runs.
 */
import assert from 'node:assert/strict';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../grammar-engine/index.ts';
import { applicableRules, authoredFindings, shownId } from './authored.ts';
import type { ActiveRule } from './authored.ts';
import { readExceptionConcept, readRuleConcept } from './bundle/concepts.ts';
import type { FactsPort } from './families/index.ts';
import * as index from './index.ts';
import { judge } from './judge.ts';
import type { FileChange, Finding, JudgeInput, Judgement } from './judge.ts';
import { emptyRuleSet } from './precedence.ts';
import type { RuleSet } from './precedence.ts';
import { createUseAnalyser } from './uses/analyse.ts';
import type { ApiUse } from './uses/analyse.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

/** Facts that hold one line and no API, so that the built-in rules find nothing. */
const FACTS: FactsPort = {
  ready: [24],
  needed: [24],
  api: () => null,
  isNodeModule: () => false,
  isGlobal: () => false,
  // An installed compiler that marks nothing, so that no rule is unchecked for want of its facts.
  types: { sdks: ['typescript:0.0.0'], deprecated: () => null },
};

const GENERATED = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\n';
const VERIFIED = 'verified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n';
const WAY = 'x-atlas-approved-way:\n  text: Import the logger from src/log.\n';

interface Written {
  readonly scope?: 'repository' | 'shared';
  readonly approved?: boolean;
  readonly way?: boolean;
  readonly more?: string;
}

/** A rule as the host would hand it in: read from its file, and enforced when a person's approval stands. */
function rule(id: string, check: string | null, { scope = 'repository', approved = true, way = true, more = '' }: Written = {}): ActiveRule {
  const text = [
    '---\ntype: Governed Rule\n',
    `title: The ${id} rule\n`,
    check === null ? '' : `x-atlas-check: ${check}\n`,
    way ? WAY : '',
    GENERATED,
    approved ? VERIFIED : '',
    more,
    '---\nWhy the rule is there.\n',
  ].join('');
  const read = readRuleConcept(id, text);
  assert.ok(read.ok, `the rule reads: ${JSON.stringify(read)}`);
  const concept = { ...read.value, path: `okf/atlas/rules/${id}.md` };
  return { id, scope, concept, enforced: approved, ...(scope === 'shared' ? { bundle: 'acme-rules' } : {}) };
}

/** An exception a person approved, with these keys. */
function exceptionOf(id: string, keys: string) {
  const read = readExceptionConcept(id, `---\ntype: Rule Exception\nx-atlas-exception: ${keys}\n${GENERATED}${VERIFIED}---\nWhy.\n`);
  assert.ok(read.ok, JSON.stringify(read));
  return read.value;
}

const bannedImport = (specifier: string, folders?: string): string =>
  `{kind: banned_import, specifier: "${specifier}"${folders === undefined ? '' : `, folders: ${folders}`}}`;
const bannedSymbol = (symbol: string): string => `{kind: banned_symbol, symbol: "${symbol}"}`;

const setOf = (...rules: ActiveRule[]): RuleSet => ({ ...emptyRuleSet(), rules });

const added = (code: string, file = 'src/x.ts'): FileChange => ({ path: file, before: null, after: code });
const held = (file: string, before: string | null, after: string | null): FileChange => ({ path: file, before, after });

interface Asked {
  readonly lane?: JudgeInput['lane'];
  readonly enforcing?: boolean;
  readonly facts?: FactsPort | undefined;
  readonly platform?: string;
}

const judged = (rules: RuleSet, changes: readonly FileChange[], asked: Asked = {}): Promise<Judgement> => {
  const { lane = 'fast', enforcing = true, platform = 'node' } = asked;
  const facts = 'facts' in asked ? asked.facts : FACTS;
  return judge({ lane, enforcing, changes, platform, engines: '>=24.0.0', rules, today: '2026-12-23' }, { facts, analyser });
};

/** Line numbers aside, what a finding is: its file, rule and key, and whether it was there before. */
const placed = (findings: readonly Finding[]): string[] =>
  findings.map(({ rule: of, key, path: file, already_there }) => `${file} ${of.id} ${key}${already_there === true ? ' (already there)' : ''}`);

/** The keys a change of one file breaks. */
const broken = async (rules: RuleSet, code: string, file = 'src/x.ts'): Promise<string[]> =>
  (await judged(rules, [added(code, file)])).breaks.map((found) => found.key);

const LOGGER = setOf(rule('logger', bannedImport('example-logger')));
const own = (result: Judgement, key: 'checked' | 'unchecked'): string[] =>
  key === 'checked'
    ? result.checked.filter((id) => !id.startsWith('atlas/'))
    : result.unchecked.filter((each) => !each.rule_id.startsWith('atlas/')).map((each) => `${each.rule_id} ${each.reason}`);

test('a banned import matches the specifier exactly', async () => {
  assert.deepEqual(await broken(LOGGER, "import { log } from 'example-logger';\n"), ['example-logger']);
  for (const other of ['example-logger-extra', 'example-logger/sub', '@acme/example-logger', './example-logger']) {
    assert.deepEqual(await broken(LOGGER, `import { log } from '${other}';\n`), [], other);
  }
});

test('a trailing /* matches every path below it', async () => {
  const rules = setOf(rule('legacy', bannedImport('@acme/legacy/*')));
  for (const below of ['@acme/legacy/util', '@acme/legacy/deep/er']) {
    assert.deepEqual(await broken(rules, `import '${below}';\n`), [below], below);
  }
  for (const other of ['@acme/legacy', '@acme/legacy-two/util', '@acme/other']) {
    assert.deepEqual(await broken(rules, `import '${other}';\n`), [], other);
  }
});

test('a hand-written rule about a global blocks in every file', async () => {
  // Node's facts call the global experimental, which is only advice in a file that loads no Node module (D-54).
  const experimental = {
    added: ['24.0.0'],
    removed: [],
    stability: '1',
    stability_from: 'own',
    note: null,
    replacement: null,
    version: '24.99.0',
    source: 'https://docs.example.invalid/api/widgets.json',
    read_at: '2026-12-23T08:00:00.000Z',
    lower_bound: false,
  } as const;
  const facts: FactsPort = { ...FACTS, api: (key) => (key === 'global#FrobSignal' ? experimental : null), isGlobal: (name) => name === 'FrobSignal' };
  const rules = setOf(rule('signal', bannedSymbol('global#FrobSignal')));
  const found = await judged(rules, [added('new FrobSignal();\n')], { facts });
  assert.deepEqual(placed(found.breaks), ['src/x.ts repo/signal global#FrobSignal']);
  assert.deepEqual(placed(found.advice), ['src/x.ts atlas/experimental-api global#FrobSignal']);
});

test('every kind of import counts, and a type-only one does not', async () => {
  const forms = [
    "import { log } from 'example-logger';\n",
    "import logger from 'example-logger';\n",
    "import * as logger from 'example-logger';\nlogger.log();\n",
    "import 'example-logger';\n",
    "export * from 'example-logger';\n",
    "export { log } from 'example-logger';\n",
    "const logger = require('example-logger');\nlogger.log();\n",
    "require('example-logger').log();\n",
    "const { log } = require('example-logger');\nlog();\n",
    "import logger = require('example-logger');\n",
    "const logger = await import('example-logger');\n",
  ];
  for (const code of forms) {
    assert.deepEqual(await broken(LOGGER, code), ['example-logger'], code);
  }
  for (const code of ["import type { Log } from 'example-logger';\n", "export type { Log } from 'example-logger';\n", "import { type Log } from 'example-logger';\n"]) {
    assert.deepEqual(await broken(LOGGER, code), [], code);
  }
});

test('a Node module matches with and without its prefix', async () => {
  for (const [specifier, written] of [['node:fs', 'fs'], ['fs', 'node:fs'], ['node:fs/*', 'fs/promises'], ['fs', 'fs']] as const) {
    const rules = setOf(rule('files', bannedImport(specifier)));
    const found = await broken(rules, `import * as files from '${written}';\n`);
    assert.deepEqual(found, [written === 'fs/promises' ? 'node:fs/promises' : 'node:fs'], `${specifier} against ${written}`);
  }
  const symbol = setOf(rule('read', bannedSymbol('fs#readFile')));
  assert.deepEqual(await broken(symbol, "import { readFile } from 'node:fs';\n"), ['node:fs#readFile']);
});

test('a ban on a module finds a part of it that is taken through the module', async () => {
  // Facts that know Node's parts, so that a use of one has the part's key.
  const facts = { ...FACTS, isNodeModule: isBuiltin };
  const keysOf = async (check: string, code: string): Promise<string[]> =>
    (await judged(setOf(rule('parts', check)), [added(code)], { facts })).breaks.map((found) => found.key);
  const posix = "require('path').posix.join(a);\n";
  const dated = "const { types: { isDate } } = require('util');\n";
  const read = "require('fs').promises.readFile(a);\n";
  for (const [check, code, key] of [
    [bannedImport('node:path'), posix, 'node:path'],
    [bannedImport('path'), posix, 'node:path'],
    [bannedImport('node:util'), dated, 'node:util'],
    [bannedImport('node:fs'), read, 'node:fs'],
    [bannedImport('node:fs/promises'), read, 'node:fs/promises'],
    [bannedSymbol('node:path'), posix, 'node:path/posix#join'],
    [bannedSymbol('node:util#types'), "import * as util from 'node:util';\nutil.types.isDate(x);\n", 'node:util/types#isDate'],
    [bannedSymbol('node:util#types'), "import { isDate } from 'node:util/types';\n", 'node:util/types#isDate'],
    [bannedSymbol('node:path#posix.join'), "import path from 'node:path';\npath.posix.join(a);\n", 'node:path/posix#join'],
    [bannedSymbol('node:fs#promises'), "import { promises } from 'node:fs';\n", 'node:fs#promises'],
    [bannedSymbol('node:fs#promises'), read, 'node:fs/promises#readFile'],
  ] as const) {
    assert.deepEqual(await keysOf(check, code), [key], `${check} against ${code}`);
  }
  // The part imported by its own name loads no other module.
  assert.deepEqual(await keysOf(bannedImport('node:path'), "import p from 'node:path/posix';\n"), []);
});

test('a folder name is not a prefix of another', async () => {
  const rules = setOf(rule('app', bannedImport('example-logger', '[src/app/, lib]')));
  const code = "import 'example-logger';\n";
  for (const file of ['src/app/x.ts', 'src/app/deep/y.ts', 'lib/z.ts']) assert.deepEqual(await broken(rules, code, file), ['example-logger'], file);
  for (const file of ['src/application/x.ts', 'src/x.ts', 'libs/z.ts', 'other/src/app/x.ts']) {
    const result = await judged(rules, [added(code, file)]);
    assert.deepEqual([result.breaks, result.advice, own(result, 'checked'), own(result, 'unchecked')], [[], [], [], []], file);
  }
});

test('a file named in folders is judged, and a longer name is not it', async () => {
  const rules = setOf(rule('one', bannedImport('example-logger', '[src/legacy.ts]')));
  const code = "import 'example-logger';\n";
  assert.deepEqual(await broken(rules, code, 'src/legacy.ts'), ['example-logger']);
  assert.deepEqual(applicableRules(rules, { path: 'src/legacy.ts', platform: 'node' }).rules.map(shownId), ['repo/one']);
  for (const file of ['src/legacy.tsx', 'src/legacy.test.ts', 'lib/src/legacy.ts']) assert.deepEqual(await broken(rules, code, file), [], file);
});

test('a rule written only for another platform is not judged', async () => {
  const elsewhere = { more: 'x-atlas-platforms: [ios]\n' };
  const rules = setOf(
    rule('logger', bannedImport('example-logger'), elsewhere),
    rule('spin', bannedSymbol('widgets#spin'), elsewhere),
    rule('lint', '{kind: required_lint_rule, linter_rule: "@example/no-frob"}', elsewhere),
  );
  const code = "import 'example-logger';\nimport { spin } from 'widgets';\nspin();\n";
  for (const text of [code, `${code}const = ;\n`]) {
    const result = await judged(rules, [added(text)]);
    assert.deepEqual([result.breaks, result.advice, own(result, 'checked'), own(result, 'unchecked')], [[], [], [], []], text);
  }
  // The platform is the caller's: in a project of the platform it names, the same rule is judged.
  const there = await judged(rules, [added(code)], { platform: 'ios' });
  assert.deepEqual(own(there, 'checked'), ['repo/logger', 'repo/spin']);
  const here = setOf(rule('logger', bannedImport('example-logger'), { more: 'x-atlas-platforms: [ios, node]\n' }));
  assert.deepEqual(await broken(here, code), ['example-logger']);
});

test('a use moved into a folder the rule names is new there', async () => {
  const rules = setOf(rule('app', bannedImport('example-logger', '[src/app]')));
  const code = "import 'example-logger';\n";
  const moved = await judged(rules, [held('src/x.ts', code, null), held('src/app/x.ts', null, code)]);
  assert.deepEqual(placed(moved.breaks), ['src/app/x.ts repo/app example-logger']);
  const within = await judged(rules, [held('src/app/a.ts', code, null), held('src/app/b.ts', null, code)]);
  assert.deepEqual([placed(within.breaks), placed(within.advice)], [[], ['src/app/b.ts repo/app example-logger (already there)']]);
});

test('a banned symbol matches its key, and a class key also its static members', async () => {
  const rules = setOf(rule('gear', bannedSymbol('widgets#Gear')));
  const NS = "import * as widgets from 'widgets';\n";
  assert.deepEqual(await broken(rules, `${NS}new widgets.Gear();\n`), ['widgets#Gear']);
  assert.deepEqual(await broken(rules, `${NS}widgets.Gear.make();\n`), ['widgets#Gear.make']);
  assert.deepEqual(await broken(rules, `${NS}widgets.Gearbox.make();\nwidgets.gear();\n`), []);
  const member = setOf(rule('make', bannedSymbol('widgets#Gear.make')));
  assert.deepEqual(await broken(member, `${NS}new widgets.Gear();\n`), []);
  const whole = setOf(rule('widgets', bannedSymbol('widgets')));
  // The module as a whole is what the namespace import uses.
  assert.deepEqual(await broken(whole, `${NS}widgets.spin();\n`), ['widgets', 'widgets#spin']);
});

test('a banned class is counted once where an instance of it is made', async () => {
  const facts: FactsPort = { ...FACTS, isNodeModule: (specifier) => specifier.replace(/^node:/, '') === 'widgets' };
  const NS = "import * as widgets from 'node:widgets';\n";
  const told = async (symbol: string, code: string): Promise<unknown> => {
    const { breaks, advice } = await judged(setOf(rule('gear', bannedSymbol(symbol))), [added(`${NS}${code}\n`)], { facts });
    assert.deepEqual(advice, [], code);
    return breaks.map((found) => [found.key, found.uses]);
  };
  assert.deepEqual(await told('node:widgets#Gear', 'new widgets.Gear();'), [['node:widgets#Gear', 1]]);
  assert.deepEqual(await told('node:widgets#Gear.new', 'new widgets.Gear();'), [['node:widgets#Gear.new', 1]]);
  assert.deepEqual(await told('node:widgets#Gear.new', 'widgets.Gear.make();'), []);
});

test('a banned global is seen even where the facts do not know it', async () => {
  const rules = setOf(rule('signal', bannedSymbol('global#FrobSignal.any')));
  assert.deepEqual(await broken(rules, 'FrobSignal.any([]);\n'), ['global#FrobSignal.any']);
  assert.deepEqual(await broken(rules, 'globalThis.FrobSignal.any([]);\n'), ['global#FrobSignal.any']);
  assert.deepEqual(await broken(rules, 'const FrobSignal = { any() {} };\nFrobSignal.any();\n'), []);
  // `import.meta` is one name although it holds a dot.
  const meta = setOf(rule('meta', bannedSymbol('global#import.meta.spin')));
  assert.deepEqual(await broken(meta, 'import.meta.spin;\n'), ['global#import.meta.spin']);
});

test('a key with a second # is read and matches', () => {
  const turn = rule('turn', bannedSymbol('widgets#Gear#turn'));
  const use: ApiUse = {
    key: 'widgets#Gear#turn',
    form: 'member',
    span: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
    expression: null,
    in_error: false,
    static_import: false,
    guard: null,
  };
  const [decision] = authoredFindings([use], 'src/x.ts', [turn], 'node');
  assert.deepEqual([...(decision?.byKey.keys() ?? [])], ['widgets#Gear#turn']);
});

test('a subpath specifier that starts with # keeps its name', async () => {
  const rules = setOf(rule('inner', bannedImport('#internal/*')));
  assert.deepEqual(await broken(rules, "import { gear } from '#internal/gear';\n"), ['#internal/gear']);
});

test('an unapproved rule only advises', async () => {
  const code = "import 'example-logger';\n";
  for (const [name, options] of [['unapproved', { approved: false }], ['no approved way', { way: false }]] as const) {
    const result = await judged(setOf(rule('logger', bannedImport('example-logger'), options)), [added(code)]);
    assert.deepEqual(placed(result.breaks), [], name);
    assert.deepEqual(placed(result.advice), ['src/x.ts repo/logger example-logger'], name);
    assert.equal(result.advice[0]?.draft, undefined, name);
    assert.deepEqual(own(result, 'checked'), ['repo/logger'], name);
  }
  const unconfirmed = await judged(LOGGER, [added(code)], { enforcing: false });
  assert.deepEqual([unconfirmed.breaks.length, placed(unconfirmed.advice)], [0, ['src/x.ts repo/logger example-logger']]);
});

test('a rule without a check gives nothing', async () => {
  const result = await judged(setOf(rule('style', null)), [added("import 'example-logger';\n")]);
  assert.deepEqual([result.breaks, result.advice, own(result, 'checked'), own(result, 'unchecked')], [[], [], [], []]);
});

test('only a new use blocks', async () => {
  const code = "import 'example-logger';\n";
  const kept = await judged(LOGGER, [held('src/x.ts', code, `${code}export const n = 1;\n`)]);
  assert.deepEqual([placed(kept.breaks), placed(kept.advice)], [[], ['src/x.ts repo/logger example-logger (already there)']]);
  const more = await judged(LOGGER, [held('src/x.ts', code, `${code}require('example-logger');\n`)]);
  assert.deepEqual(placed(more.breaks), ['src/x.ts repo/logger example-logger']);
});

test('an authored finding cites the use, the rule file, the verifier and the date', async () => {
  const sources = 'sources:\n  - https://rules.example.invalid/logging\n  - {title: The logging decision, path: docs/logging.md}\n';
  const rules = setOf(rule('logger', bannedImport('example-logger'), { more: sources }));
  const [found] = (await judged(rules, [added("import 'example-logger';\n")])).breaks;
  assert.deepEqual(found?.rule, {
    id: 'repo/logger',
    title: 'The logger rule',
    source: 'okf/atlas/rules/logger.md',
    status: 'stable',
    enforced_as: 'authored',
    applies_to: [],
    verified_by: 'human:owner-id',
  });
  assert.deepEqual(found.approved_way, { text: 'Import the logger from src/log.' });
  assert.deepEqual(found.facts, [
    {
      statement: 'example-logger is imported here.',
      citation: { source: 'okf/atlas/rules/logger.md', verified_by: 'human:owner-id', read_at: '2026-12-21' },
    },
    {
      statement: 'The rule cites https://rules.example.invalid/logging.',
      citation: { source: 'https://rules.example.invalid/logging', url: 'https://rules.example.invalid/logging' },
    },
    { statement: 'The rule cites docs/logging.md.', citation: { source: 'docs/logging.md' } },
  ]);
  assert.equal(found.allow, "gsd-atlas rules allow repo/logger 'example-logger'");
  assert.match(found.draft ?? '', /^okf\/atlas\/drafts\/exceptions\/repo-logger-example-logger-[0-9a-f]{8}\.md$/);
});

test('a break of a shared rule names its bundle and offers no command here', async () => {
  const rules = setOf(rule('logger', bannedImport('example-logger'), { scope: 'shared' }));
  const [found] = (await judged(rules, [added("import 'example-logger';\n")])).breaks;
  assert.equal(found?.rule.id, 'shared/logger');
  assert.equal(found.rule.bundle, 'acme-rules');
  assert.equal(
    found.approved_way.text,
    'Import the logger from src/log. This rule comes from the shared bundle acme-rules, so an exception for it belongs there.',
  );
  assert.equal(found.allow, undefined);
  assert.equal(found.draft, undefined);
});

test('two rules that ban the same use give two breaks', async () => {
  const rules = setOf(rule('b', bannedImport('example-logger')), rule('a', bannedSymbol('example-logger#log')), rule('logger', bannedImport('example-logger'), { scope: 'shared' }));
  const result = await judged(rules, [added("import { log } from 'example-logger';\n")]);
  assert.deepEqual(placed(result.breaks), [
    'src/x.ts repo/a example-logger#log',
    'src/x.ts repo/b example-logger',
    'src/x.ts shared/logger example-logger',
  ]);
});

test('a required linter rule is not judged in the fast lane', async () => {
  const rules = setOf(rule('lint', '{kind: required_lint_rule, linter_rule: "@example/no-frob"}'));
  const result = await judged(rules, [added('export const n = 1;\n')]);
  assert.deepEqual(own(result, 'unchecked'), ['repo/lint full_lane_only']);
  assert.deepEqual([result.breaks, result.advice, own(result, 'checked')], [[], [], []]);
  const notes = await judged(rules, [added('Text.\n', 'README.md')]);
  assert.deepEqual([notes.unchecked, notes.checked], [[], []]);
});

test('a rule that no changed file concerns is neither checked nor unchecked', async () => {
  const code = "import 'example-logger';\n";
  for (const changes of [[added(code, 'README.md')], [held('src/x.ts', code, null)], []]) {
    const result = await judged(LOGGER, changes);
    assert.deepEqual([result.breaks, result.advice, result.checked, result.unchecked], [[], [], [], []]);
  }
});

test('hand-written rules decide without SDK facts', async () => {
  for (const facts of [undefined, { ...FACTS, ready: [] }]) {
    const result = await judged(LOGGER, [added("import 'example-logger';\n")], { facts });
    assert.deepEqual(placed(result.breaks), ['src/x.ts repo/logger example-logger']);
    assert.deepEqual(own(result, 'checked'), ['repo/logger']);
    assert.ok(result.unchecked.some((each) => each.rule_id === 'atlas/experimental-api'));
  }
  const failing: FactsPort = {
    ...FACTS,
    api: () => {
      throw new Error('the catalog is gone');
    },
  };
  const result = await judged(LOGGER, [added("import 'example-logger';\n")], { facts: failing });
  assert.deepEqual(placed(result.breaks), ['src/x.ts repo/logger example-logger']);
  assert.ok(result.unchecked.every((each) => each.reason === 'catalog_unavailable'));
  assert.equal(result.unchecked.length, 3);
});

test('a file that cannot be read leaves a hand-written rule unchecked', async () => {
  const result = await judged(LOGGER, [added("import 'example-logger';\nconst = ;\n")]);
  assert.deepEqual(placed(result.breaks), []);
  assert.deepEqual(placed(result.advice), ['src/x.ts repo/logger example-logger']);
  assert.deepEqual(own(result, 'unchecked'), ['repo/logger parse_failed']);
  assert.deepEqual(own(result, 'checked'), []);
});

/** What a judgement says of the sources that could not be read. */
const sources = async (parts: Partial<RuleSet>, changes: readonly FileChange[] = [added('export const n = 1;\n')]) => {
  const result = await judged({ ...emptyRuleSet(), ...parts }, changes);
  return { breaks: result.breaks.length, unchecked: result.unchecked.map((each) => `${each.rule_id} ${each.reason}`) };
};

test('a shared folder that could not be read is one unchecked entry', async () => {
  assert.deepEqual(await sources({ shared: 'unreadable' }), { breaks: 0, unchecked: ['shared shared_rules_unreadable'] });
  assert.deepEqual(await sources({ shared: 'unreadable', configIgnored: true }), { breaks: 0, unchecked: ['shared user_config_ignored'] });
  assert.deepEqual(await sources({ configIgnored: true }), { breaks: 0, unchecked: ['shared user_config_ignored'] });
  for (const shared of ['none', 'ready'] as const) assert.deepEqual(await sources({ shared }), { breaks: 0, unchecked: [] });
});

test('unreadable rule files are one unchecked entry and never a break', async () => {
  assert.deepEqual(await sources({ unreadable: 3 }), { breaks: 0, unchecked: ['repo rule_unreadable'] });
});

test('a change without a code file says nothing of the rule sources', async () => {
  const missing = { shared: 'unreadable', unreadable: 2 } as const;
  for (const changes of [[added('Text.\n', 'README.md')], [held('src/x.ts', 'export const n = 1;\n', null)], []]) {
    assert.deepEqual(await sources(missing, changes), { breaks: 0, unchecked: [] });
  }
});

test('the rules and guidance that apply to a path', () => {
  const set = setOf(
    rule('web', bannedImport('example-logger', '[src/web]')),
    rule('logger', bannedImport('example-logger'), { scope: 'shared' }),
    rule('lint', '{kind: required_lint_rule, linter_rule: "@example/no-frob"}'),
    rule('style', null),
    rule('new', bannedSymbol('widgets#spin'), { approved: false }),
    rule('vague', bannedSymbol('widgets#stop'), { way: false }),
    rule('phone', null, { more: 'x-atlas-platforms: [ios]\n' }),
    rule('server', bannedSymbol('widgets#turn'), { more: 'x-atlas-platforms: [node, ios]\n' }),
  );
  const applying = (asked: Parameters<typeof applicableRules>[1]) => {
    const { rules, guidance } = applicableRules(set, asked);
    return { rules: rules.map(shownId), guidance: guidance.map(shownId) };
  };
  const guidance = ['repo/new', 'repo/style', 'repo/vague'];
  assert.deepEqual(applying({ path: 'src/web/x.ts', platform: 'node' }), { rules: ['repo/lint', 'repo/server', 'repo/web', 'shared/logger'], guidance });
  assert.deepEqual(applying({ path: 'src/webby/x.ts', platform: 'node' }), { rules: ['repo/lint', 'repo/server', 'shared/logger'], guidance });
  // The folder itself is where its rules are about.
  assert.deepEqual(applying({ path: 'src/web', platform: 'node' }).rules, ['repo/lint', 'repo/server', 'repo/web', 'shared/logger']);
  // Without a path, a rule of any folder is named.
  assert.deepEqual(applying({ platform: 'node' }).rules, ['repo/lint', 'repo/server', 'repo/web', 'shared/logger']);
  assert.deepEqual(applying({ platform: 'ios' }).guidance, ['repo/new', 'repo/phone', 'repo/style', 'repo/vague']);
});

test('the Rulebook gives what a host needs to load and apply rules', () => {
  for (const name of ['loadBundle', 'inForce', 'createFolderReader', 'createTextsReader', 'readRuleConcept', 'emptyRuleSet', 'applicableRules'] as const) {
    assert.equal(typeof index[name], 'function', name);
  }
});

test('a banned symbol is read as a use of it is, however it is spelt', async () => {
  const promises = "const fs = require('node:fs');\nfs.promises.frob('x');\n";
  for (const symbol of ['fs#promises.frob', 'node:fs#promises.frob', 'node:fs/promises#frob', 'fs#default.promises.frob', 'node:fs#promises', 'fs#promises']) {
    assert.deepEqual(await broken(setOf(rule('files', bannedSymbol(symbol))), promises), ['node:fs/promises#frob'], symbol);
  }
  const whole = setOf(rule('files', bannedSymbol('node:fs#promises')));
  assert.deepEqual(await broken(whole, "import { promises } from 'node:fs';\n"), ['node:fs#promises']);
  assert.deepEqual(await broken(whole, "import * as p from 'node:fs/promises';\n"), ['node:fs/promises']);
  assert.deepEqual(await broken(whole, "import { frob } from 'node:fs';\nfrob();\n"), []);
  // The module as a whole still covers its own member `promises`.
  assert.deepEqual(await broken(setOf(rule('files', bannedSymbol('node:fs'))), "import { promises } from 'fs';\n"), ['node:fs#promises']);

  for (const symbol of ['global#process.frob', 'global#globalThis.process.frob', 'process#frob', 'global#process']) {
    const found = await broken(setOf(rule('proc', bannedSymbol(symbol))), 'process.frob(1);\n');
    assert.deepEqual(found, ['node:process#frob'], symbol);
  }
  const global = setOf(rule('signal', bannedSymbol('global#globalThis.FrobSignal.any')));
  assert.deepEqual(await broken(global, 'FrobSignal.any([]);\n'), ['global#FrobSignal.any']);
});

test('an exception covers the use however its api is spelt', async () => {
  const banned = rule('files', bannedSymbol('node:fs/promises#frob'));
  const proc = rule('proc', bannedSymbol('node:process#frob'));
  const code = "const fs = require('node:fs');\nfs.promises.frob('x');\nprocess.frob(1);\n";
  const allows = (id: string, of: string, api: string) => ({
    id,
    scope: 'repository' as const,
    concept: exceptionOf(id, `{rule: repo/${of}, api: "${api}"}`),
  });
  for (const [files, process_] of [
    ['fs#promises.frob', 'global#process.frob'],
    ['node:fs#promises', 'global#process'],
  ] as const) {
    const set = { ...setOf(banned, proc), exceptions: [allows('a', 'files', files), allows('b', 'proc', process_)] };
    const result = await judged(set, [added(code)]);
    assert.deepEqual([placed(result.breaks), result.allowed.map(({ exception }) => exception)], [[], ['repo/a', 'repo/b']], files);
  }
});

test('a banned import sees a literal import() whether or not it is awaited', async () => {
  for (const code of [
    "import('example-logger').then((m) => m.log());\n",
    "export const load = () => import('example-logger');\n",
    "const [a] = await Promise.all([import('example-logger')]);\n",
    "const pending = import('example-logger');\nawait pending;\n",
    "import('example-logger').catch(() => null);\n",
  ]) {
    assert.deepEqual(await broken(LOGGER, code), ['example-logger'], code);
  }
  for (const code of ["type Log = typeof import('example-logger');\n", "let log: import('example-logger').Log;\n", 'const load = (name: string) => import(name);\n']) {
    assert.deepEqual(await broken(LOGGER, code), [], code);
  }
  // The load names the module only: no member of what is returned is a use of it.
  const member = setOf(rule('then', bannedSymbol('example-logger#then')));
  assert.deepEqual(await broken(member, "import('example-logger').then((m) => m);\n"), []);
  // Moving an awaited load into a function adds nothing.
  const moved = await judged(LOGGER, [held('src/x.ts', "await import('example-logger');\n", "export const load = () => import('example-logger');\n")]);
  assert.deepEqual(placed(moved.breaks), []);
});

const code = "import 'example-logger';\n";
const landing = (file: string, reaches: string, before: string | null = null): FileChange => ({ path: file, reaches, before, after: code });

test('a folder rule holds where a path lands as it does where it is named', async () => {
  const rules = setOf(rule('pay', bannedImport('example-logger', '[src/pay]')));
  for (const [file, reaches] of [['src/Pay/a.js', 'src/pay/a.js'], ['link/a.js', 'src/pay/a.js'], ['src/pay/a.js', 'vendor/a.js'], ['tool', 'src/pay/a.ts']] as const) {
    const result = await judged(rules, [landing(file, reaches)]);
    assert.deepEqual(placed(result.breaks), [`${file} repo/pay example-logger`], `${file} -> ${reaches}`);
    assert.deepEqual(own(result, 'checked'), ['repo/pay']);
  }
  // What was there is still there, under either name.
  assert.deepEqual((await judged(rules, [landing('tool', 'src/pay/a.ts', code)])).breaks, []);
  // Outside the worktree a path has no second name, and text that lands on no code under a code name is still judged.
  assert.deepEqual((await judged(LOGGER, [landing('tool', path.resolve('/elsewhere/a.ts'))])).checked, []);
  assert.deepEqual(placed((await judged(LOGGER, [landing('a.js', 'notes.txt')])).breaks), ['a.js repo/logger example-logger']);
});

test('an exception for a folder covers a file only when both its names are in the folder', async () => {
  const banned = rule('logger', bannedImport('example-logger'));
  const exception = { id: 'old', scope: 'repository' as const, concept: exceptionOf('old', '{rule: repo/logger, api: example-logger, in: src/legacy}') };
  const set = { ...setOf(banned), exceptions: [exception] };
  assert.deepEqual((await judged(set, [landing('src/legacy/a.js', 'src/legacy/b.js')])).breaks, []);
  for (const [file, reaches] of [['src/legacy/a.js', 'src/pay/a.js'], ['link/a.js', 'src/legacy/a.js']] as const) {
    assert.deepEqual(placed((await judged(set, [landing(file, reaches)])).breaks), [`${file} repo/logger example-logger`], `${file} -> ${reaches}`);
  }
});

/** The statement that was there, the use that is added to it, the whole module, and the key the use has. */
const THROUGH_A_NAME = [
  ["import path from 'node:path';\n", 'path.posix.join(a);\n', 'path', 'node:path/posix#join'],
  ["const path = require('path');\n", 'path.win32.join(a);\n', 'path', 'node:path/win32#join'],
  ["const { posix } = require('path');\n", 'posix.join(a);\n', 'path', 'node:path/posix#join'],
  ["import * as path from 'node:path';\n", 'const { posix: { join } } = path;\n', 'path', 'node:path/posix#join'],
  ["import util from 'node:util';\n", 'util.types.isDate(a);\n', 'util', 'node:util/types#isDate'],
  ["import assert from 'node:assert';\n", 'assert.strict.equal(a, b);\n', 'assert', 'node:assert/strict#equal'],
  ["import fs from 'node:fs';\n", 'fs.promises.readFile(a);\n', 'fs', 'node:fs/promises#readFile'],
] as const;

test('a ban on a module finds a part that is taken through a name bound to it', async () => {
  const facts = { ...FACTS, isNodeModule: isBuiltin };
  for (const [before, use, module, key] of THROUGH_A_NAME) {
    const result = await judged(setOf(rule('parts', bannedSymbol(module))), [held('src/x.ts', before, `${before}${use}`)], { facts });
    assert.deepEqual(result.breaks.map((found) => found.key), [key], `${module} against ${before}${use}`);
    // A member is no import, so a banned import gains nothing from the use.
    const imports = await judged(setOf(rule('parts', bannedImport(module))), [held('src/x.ts', before, `${before}${use}`)], { facts });
    assert.deepEqual(imports.breaks, [], `import of ${module} against ${before}${use}`);
  }
});

test('an exception for a module lets a part through that is taken through it', async () => {
  const facts = { ...FACTS, isNodeModule: isBuiltin };
  const excepted = (module: string): RuleSet => ({
    ...setOf(rule('parts', bannedSymbol(module))),
    exceptions: [{ id: 'mine', scope: 'repository', concept: exceptionOf('mine', `{rule: repo/parts, api: "${module}"}`) }],
  });
  for (const [before, use, module, key] of THROUGH_A_NAME) {
    const result = await judged(excepted(module), [held('src/x.ts', before, `${before}${use}`)], { facts });
    assert.deepEqual([result.breaks, result.allowed.some((each) => each.key === key)], [[], true], `${module} against ${before}${use}`);
  }
});

test('an exception for a module does not reach a part that is also imported by its own name', async () => {
  const facts = { ...FACTS, isNodeModule: isBuiltin };
  const set: RuleSet = {
    ...setOf(rule('join', bannedSymbol('node:path/posix#join'))),
    exceptions: [{ id: 'mine', scope: 'repository', concept: exceptionOf('mine', '{rule: repo/join, api: "path"}') }],
  };
  const code = "import path from 'node:path';\nimport { join } from 'node:path/posix';\npath.posix.join(a);\n";
  const result = await judged(set, [added(code)], { facts });
  assert.deepEqual([result.breaks.map((found) => found.key), result.allowed], [['node:path/posix#join'], []]);
});
