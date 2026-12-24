/**
 * Exceptions, lowered rules and the stricter rule (RULE-07; D-15 to D-20; plan 05-22). Every rule, module, name and
 * person here is invented. Most cases are a table over the pure function; the last ones go through the judge.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../grammar-engine/index.ts';
import type { ActiveRule } from './authored.ts';
import { readExceptionConcept, readLoweringConcept, readRuleConcept } from './bundle/concepts.ts';
import type { ApiFacts, FactsPort } from './families/index.ts';
import { fill, WORDING } from './families/wording.ts';
import { judge } from './judge.ts';
import type { Finding, Judgement } from './judge.ts';
import { applyPrecedence, emptyRuleSet, factHash } from './precedence.ts';
import type { ActiveException, ActiveLowering, Precedence, RuleSet } from './precedence.ts';
import { createUseAnalyser } from './uses/analyse.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

const TODAY = '2026-12-23';
const GENERATED = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\n';
const VERIFIED = 'verified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n';

interface Written {
  readonly scope?: 'repository' | 'shared';
  readonly approved?: boolean;
  readonly draft?: boolean;
  readonly in?: string;
  readonly until?: string;
  readonly fact?: string;
}

const signed = ({ approved = true, draft = false }: Written): string =>
  `${draft ? 'status: draft\n' : ''}${GENERATED}${approved ? VERIFIED : ''}`;

function exception(id: string, rule: string, api: string, written: Written = {}): ActiveException {
  const { scope = 'repository' } = written;
  const keys = [
    `  rule: ${rule}`,
    `  api: ${JSON.stringify(api)}`,
    ...(written.in === undefined ? [] : [`  in: ${written.in}`]),
    ...(written.until === undefined ? [] : [`  until: ${written.until}`]),
    ...(written.fact === undefined ? [] : [`  fact-sha256: ${written.fact}`]),
  ].join('\n');
  const read = readExceptionConcept(id, `---\ntype: Rule Exception\nx-atlas-exception:\n${keys}\n${signed(written)}---\nUntil the rewrite.\n`);
  assert.ok(read.ok, `the exception reads: ${JSON.stringify(read)}`);
  return { id, scope, concept: read.value };
}

function lowering(id: string, rule: string, written: Written = {}): ActiveLowering {
  const { scope = 'repository' } = written;
  const read = readLoweringConcept(id, `---\ntype: Rule Lowering\nx-atlas-lowering: {rule: ${rule}}\n${signed(written)}---\nToo much at once.\n`);
  assert.ok(read.ok, `the lowering reads: ${JSON.stringify(read)}`);
  return { id, scope, concept: read.value };
}

const experimentalFact = (subject: string, stability = '1', version = '24.99.0') => ({
  statement: fill(WORDING.experimentalFact, { subject, stability, version }),
  citation: { source: `https://docs.example.invalid/v${version}/widgets.json`, read_at_version: version, read_at: TODAY },
});

/** A break as the judge makes it. */
function broken(rule: string, key: string, file = 'src/x.ts'): Finding {
  return {
    rule: {
      id: rule,
      title: 'A rule',
      source: 'somewhere',
      status: 'stable',
      enforced_as: rule.startsWith('atlas/') ? 'exact_fact' : 'authored',
      applies_to: [],
      ...(rule.startsWith('shared/') ? { bundle: 'acme-rules' } : {}),
    },
    key,
    path: file,
    approved_way: { text: 'The other way.' },
    facts: [experimentalFact(key)],
    draft: `okf/atlas/drafts/exceptions/${key}.md`,
  };
}

const SPIN = 'node:widgets#spin';
const EXPERIMENTAL = 'atlas/experimental-api';

const set = (parts: Partial<RuleSet>): RuleSet => ({ ...emptyRuleSet(), ...parts });
const apply = (breaks: readonly Finding[], parts: Partial<RuleSet>, advice: readonly Finding[] = []): Precedence =>
  applyPrecedence({ breaks, advice }, set(parts), TODAY);

const placed = (findings: readonly Finding[]): string[] => findings.map(({ rule, key, path: file }) => `${file} ${rule.id} ${key}`);
const let_ = ({ allowed }: Precedence): string[] => allowed.map(({ rule, key, exception: by }) => `${rule} ${key} by ${by}`);

test('a repository exception never opens a business rule', () => {
  const cases = [
    ['repository', EXPERIMENTAL, true],
    ['repository', 'repo/no-spin', true],
    ['repository', 'shared/no-spin', false],
    ['shared', EXPERIMENTAL, true],
    ['shared', 'repo/no-spin', false],
    ['shared', 'shared/no-spin', true],
  ] as const;
  for (const [scope, rule, opens] of cases) {
    const found = broken(rule, SPIN);
    const result = apply([found], { exceptions: [exception('keep', rule, SPIN, { scope })] });
    const name = `${scope} exception for ${rule}`;
    assert.deepEqual(placed(result.breaks), opens ? [] : placed([found]), name);
    assert.deepEqual(let_(result), opens ? [`${rule} ${SPIN} by ${scope === 'shared' ? 'shared' : 'repo'}/keep`] : [], name);
  }
});

test('an exception lets one rule and one key through', () => {
  const breaks = [broken('repo/a', SPIN), broken('repo/b', SPIN), broken('repo/a', 'node:widgets#stop')];
  const result = apply(breaks, { exceptions: [exception('keep', 'repo/a', SPIN)] });
  assert.deepEqual(placed(result.breaks), [`src/x.ts repo/a node:widgets#stop`, `src/x.ts repo/b ${SPIN}`]);
});

test('an exception covers advice too', () => {
  const result = apply([], { exceptions: [exception('keep', EXPERIMENTAL, SPIN)] }, [{ ...broken(EXPERIMENTAL, SPIN), already_there: true }]);
  assert.deepEqual([result.advice, let_(result)], [[], [`${EXPERIMENTAL} ${SPIN} by repo/keep`]]);
});

test('an exception for a module key covers its members, and one for a member does not cover the module', () => {
  const cases = [
    ['node:widgets', SPIN, true],
    ['node:widgets', 'node:widgets#Gear.make', true],
    ['node:widgets', 'node:widgets#Gear#turn', true],
    ['node:widgets', 'node:widgets-two#spin', false],
    ['node:widgets#Gear', 'node:widgets#Gear.make', true],
    ['node:widgets#Gear', 'node:widgets#Gearbox', false],
    [SPIN, 'node:widgets', false],
    ['#internal/gear', '#internal/gear#spin', true],
    ['fs', 'node:fs#readFile', true],
  ] as const;
  for (const [api, key, covered] of cases) {
    const result = apply([broken(EXPERIMENTAL, key)], { exceptions: [exception('keep', EXPERIMENTAL, api)] });
    assert.equal(result.breaks.length, covered ? 0 : 1, `${api} for ${key}`);
  }
});

test('a file or a folder narrows an exception', () => {
  const cases = [
    ['src/x.ts', 'src/x.ts', true],
    ['src', 'src/x.ts', true],
    ['src/app', 'src/app/deep/x.ts', true],
    ['src/app', 'src/application/x.ts', false],
    ['src/x.ts', 'src/y.ts', false],
  ] as const;
  for (const [within, file, covered] of cases) {
    const result = apply([broken(EXPERIMENTAL, SPIN, file)], { exceptions: [exception('keep', EXPERIMENTAL, SPIN, { in: within })] });
    assert.equal(result.breaks.length, covered ? 0 : 1, `${within} for ${file}`);
  }
});

test('an exception ends after its last day', () => {
  const found = [broken(EXPERIMENTAL, SPIN)];
  const until = (day: string) => ({ exceptions: [exception('keep', EXPERIMENTAL, SPIN, { until: day })] });

  const ended = apply(found, until('2026-12-22'));
  assert.deepEqual([ended.breaks.length, ended.allowed, ended.ended], [1, [], ['repo/keep']]);

  const last = apply(found, until(TODAY));
  assert.deepEqual([last.breaks.length, last.allowed.length, last.ended], [0, 1, []]);

  // It is named whether or not a finding would need it.
  assert.deepEqual(apply([], until('2026-12-22')).ended, ['repo/keep']);

  // Without a date nothing shows that a dated exception still holds.
  const undated = applyPrecedence({ breaks: found, advice: [] }, set(until('2999-01-01')), undefined);
  assert.deepEqual([undated.breaks.length, undated.ended], [1, []]);
});

test('an unapproved or draft exception changes nothing', () => {
  for (const [name, written] of [['unapproved', { approved: false }], ['draft', { draft: true }]] as const) {
    const result = apply([broken(EXPERIMENTAL, SPIN)], { exceptions: [exception('keep', EXPERIMENTAL, SPIN, { ...written, until: '2026-12-22' })] });
    assert.deepEqual([result.breaks.length, result.allowed, result.ended, result.review], [1, [], [], []], name);
  }
  // A text changed since the approval that records its hash is not approved either.
  const kept = exception('keep', EXPERIMENTAL, SPIN);
  const edited = { ...kept, concept: { ...kept.concept, frontmatter: { ...kept.concept.frontmatter, 'x-atlas-approval': { 'content-sha256': 'a'.repeat(64) } } } };
  assert.equal(apply([broken(EXPERIMENTAL, SPIN)], { exceptions: [edited] }).breaks.length, 1);
});

test('a lowering turns the breaks of one built-in rule into advice', () => {
  const breaks = [broken(EXPERIMENTAL, SPIN), broken('atlas/api-availability', SPIN)];
  const result = apply(breaks, { lowerings: [lowering('slow', EXPERIMENTAL)] });
  assert.deepEqual(placed(result.breaks), [`src/x.ts atlas/api-availability ${SPIN}`]);
  assert.deepEqual(placed(result.advice), [`src/x.ts ${EXPERIMENTAL} ${SPIN}`]);
  assert.equal(result.advice[0]?.draft, undefined);
  assert.deepEqual(result.refused, []);
});

test("a business rule or a repository's own rule cannot be lowered", () => {
  for (const rule of ['shared/no-spin', 'repo/no-spin']) {
    const result = apply([broken(rule, SPIN)], { lowerings: [lowering('slow', rule)] });
    assert.deepEqual([result.breaks.length, result.advice, result.refused], [1, [], ['repo/slow']], rule);
  }
  // A business does not lower a built-in rule for others by file, and an unapproved lowering is none.
  for (const written of [{ scope: 'shared' }, { approved: false }, { draft: true }] as const) {
    const result = apply([broken(EXPERIMENTAL, SPIN)], { lowerings: [lowering('slow', EXPERIMENTAL, written)] });
    assert.deepEqual([result.breaks.length, result.advice], [1, []], JSON.stringify(written));
  }
});

test('the fact hash does not move with the version, the address or the member', () => {
  const hash = (facts: Finding['facts'], key = 'node:widgets') => factHash({ ...broken(EXPERIMENTAL, key), facts });
  const page = (member: string) => fill(WORDING.comesFrom, { api: member, module: 'node:widgets' });
  const first = hash([experimentalFact('node:widgets')]);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(hash([experimentalFact('node:widgets', '1', '26.1.0')]), first);
  assert.equal(hash([experimentalFact(page(SPIN), '1', '26.1.0')]), first);
  assert.equal(hash([experimentalFact(page('node:widgets#stop'))]), first);
  assert.notEqual(hash([experimentalFact('node:widgets', '1.2')]), first);
  assert.notEqual(hash([experimentalFact('node:widgets')], 'node:gears'), first);
});

test('a changed fact asks for review and keeps working', () => {
  const found = broken(EXPERIMENTAL, SPIN);
  const kept = (fact: string) => apply([found], { exceptions: [exception('keep', EXPERIMENTAL, SPIN, { fact })] });
  assert.deepEqual([kept(factHash(found)).review, kept(factHash(found)).allowed.length], [[], 1]);

  const changed = kept('b'.repeat(64));
  assert.deepEqual([changed.breaks, changed.allowed.length], [[], 1]);
  assert.deepEqual(changed.review, [{ exception: 'repo/keep', because: 'fact_changed' }]);

  // A fact of a member says nothing of the fact that was recorded for the module.
  const whole = apply([found], { exceptions: [exception('keep', EXPERIMENTAL, 'node:widgets', { fact: 'b'.repeat(64) })] });
  assert.deepEqual([whole.breaks, whole.review], [[], []]);
});

/** Every order of `items`. */
const orders = <T>(items: readonly T[]): T[][] =>
  items.length <= 1
    ? [[...items]]
    : items.flatMap((item, at) => orders(items.filter((_, other) => other !== at)).map((rest) => [item, ...rest]));

test('the order of the inputs does not matter', () => {
  const breaks = [broken(EXPERIMENTAL, SPIN, 'src/b.ts'), broken('shared/no-spin', SPIN), broken('atlas/deprecated-api', SPIN, 'src/a.ts')];
  const exceptions = [
    exception('z', EXPERIMENTAL, SPIN, { fact: 'b'.repeat(64) }),
    exception('a', EXPERIMENTAL, 'node:widgets', { scope: 'shared' }),
    exception('old', EXPERIMENTAL, SPIN, { until: '2026-01-01' }),
    exception('older', 'shared/no-spin', SPIN, { until: '2025-01-01' }),
  ];
  const lowerings = [lowering('slow', 'atlas/deprecated-api'), lowering('no', 'shared/no-spin')];
  const expected = apply(breaks, { exceptions, lowerings });
  assert.deepEqual(let_(expected), [`${EXPERIMENTAL} ${SPIN} by repo/z`, `${EXPERIMENTAL} ${SPIN} by shared/a`]);
  assert.deepEqual(expected.ended, ['repo/old', 'repo/older']);
  for (const found of orders(breaks)) {
    for (const given of orders(exceptions)) {
      for (const lowered of orders(lowerings)) assert.deepEqual(apply(found, { exceptions: given, lowerings: lowered }), expected);
    }
  }
});

test('with no rules of its own a repository keeps what the built-in rules found', () => {
  const breaks = [broken(EXPERIMENTAL, SPIN)];
  for (const parts of [{}, { shared: 'ready' }, { shared: 'none' }] as const) {
    assert.deepEqual(apply(breaks, parts), { breaks, advice: [], allowed: [], review: [], ended: [], refused: [] });
  }
});

const api = (over: Partial<ApiFacts> = {}): ApiFacts => ({
  added: ['22.0.0'],
  removed: [],
  stability: '1',
  stability_from: 'own',
  note: null,
  replacement: null,
  version: '24.99.0',
  source: 'https://docs.example.invalid/api/widgets.json',
  read_at: TODAY,
  lower_bound: false,
  ...over,
});

const FACTS: FactsPort = {
  ready: [24],
  needed: [24],
  api: (key) => (key === SPIN ? api() : null),
  isNodeModule: (specifier) => specifier.replace(/^node:/, '') === 'widgets',
  isGlobal: () => false,
};

function rule(id: string, scope: 'repository' | 'shared'): ActiveRule {
  const read = readRuleConcept(
    id,
    `---\ntype: Governed Rule\ntitle: No spin\nx-atlas-check: {kind: banned_symbol, symbol: "${SPIN}"}\nx-atlas-approved-way: {text: Turn it by hand.}\n${GENERATED}${VERIFIED}---\n`,
  );
  assert.ok(read.ok);
  return { id, scope, concept: read.value, enforced: true, ...(scope === 'shared' ? { bundle: 'acme-rules' } : {}) };
}

const judged = (rules: RuleSet): Promise<Judgement> =>
  judge(
    {
      lane: 'fast',
      enforcing: true,
      changes: [{ path: 'src/x.ts', before: null, after: "import * as widgets from 'node:widgets';\nwidgets.spin();\n" }],
      platform: 'node',
      engines: '>=24.0.0',
      rules,
      today: TODAY,
    },
    { facts: FACTS, analyser },
  );

test('every finding of a judgement passes the exceptions and lowerings', async () => {
  const rules = [rule('no-spin', 'repository'), rule('no-spin', 'shared')];
  const exceptions = [
    exception('builtin', EXPERIMENTAL, SPIN),
    exception('own', 'repo/no-spin', SPIN),
    exception('business', 'shared/no-spin', SPIN),
  ];
  const result = await judged(set({ rules, exceptions, shared: 'ready' }));
  assert.deepEqual(placed(result.breaks), [`src/x.ts shared/no-spin ${SPIN}`]);
  assert.equal(result.breaks[0]?.rule.bundle, 'acme-rules');
  assert.match(result.breaks[0]?.approved_way.text ?? '', /shared bundle acme-rules/);
  assert.deepEqual(let_(result), [`${EXPERIMENTAL} ${SPIN} by repo/builtin`, `repo/no-spin ${SPIN} by repo/own`]);
  // The rule was decided, and the exception let its finding through.
  assert.ok(result.checked.includes(EXPERIMENTAL) && result.checked.includes('repo/no-spin'));

  const reversed = await judged(set({ rules: [...rules].reverse(), exceptions: [...exceptions].reverse(), shared: 'ready' }));
  assert.deepEqual(reversed, result);
});

test('a judgement names the exceptions that ended even when no file is judged', async () => {
  const rules = set({ exceptions: [exception('old', EXPERIMENTAL, SPIN, { until: '2026-01-01' })] });
  const result = await judge({ lane: 'fast', enforcing: true, changes: [], platform: 'node', engines: null, rules, today: TODAY }, { facts: FACTS, analyser });
  assert.deepEqual([result.ended, result.allowed, result.review, result.refused], [['repo/old'], [], [], []]);
});
