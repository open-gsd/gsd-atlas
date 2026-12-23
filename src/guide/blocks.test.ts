import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ESCALATE_AFTER, ESCALATION_INSTRUCTION, VERDICT_MAX_BREAKS, blockVerdict } from './blocks.ts';
import type { BlockInput } from './blocks.ts';
import type { JudgedBreak } from './guide.ts';
import { verdictSchema } from './verdict.ts';

const PROFILE = { status: 'confirmed', advising_only: false } as const;

/** An invented break of an invented rule, told apart by `name`. */
function broken(name: string, over: Partial<JudgedBreak> = {}): JudgedBreak {
  return {
    rule: { id: 'atlas/experimental-api', title: 'No experimental Node API', source: 'a built-in rule of gsd-atlas' },
    approved_way: { text: `Use something else than ${name}.` },
    facts: [{ statement: `${name} is experimental.`, citation: { source: 'https://docs.example.invalid/widgets' } }],
    target: `src/${name}.ts`,
    key: `node:widgets#${name}`,
    allow: `gsd-atlas rules allow atlas/experimental-api 'node:widgets#${name}'`,
    draft: `okf/atlas/drafts/exceptions/${name}.md`,
    ...over,
  };
}

/** The verdict for `breaks`, redirected `repeats[name]` times before; it must be a block the schema takes. */
function block(breaks: readonly JudgedBreak[], repeats: Readonly<Record<string, number>> = {}, over: Partial<BlockInput> = {}) {
  const verdict = blockVerdict({
    breaks,
    repeatsOf: (each) => repeats[each.key ?? ''] ?? 0,
    profile: PROFILE,
    unchecked: [],
    advice: [],
    checked: ['atlas/experimental-api'],
    ...over,
  });
  assert.ok(verdict !== undefined, 'a block was built');
  assert.equal(verdictSchema.safeParse(verdict).success, true);
  return verdict;
}

const keysOf = (verdict: ReturnType<typeof block>): (string | undefined)[] => [verdict.key, ...(verdict.more_breaks ?? []).map((each) => each.key)];

test('no break gives no block', () => {
  assert.equal(blockVerdict({ breaks: [], repeatsOf: () => 9, profile: PROFILE, unchecked: [], advice: [], checked: [] }), undefined);
});

test('one break is a redirect with its rule, way, fact, file, key and draft path', () => {
  const only = broken('frobnicate');
  assert.deepEqual(block([only]), {
    kind: 'redirect',
    rule: only.rule,
    approved_way: only.approved_way,
    facts: only.facts,
    path: 'src/frobnicate.ts',
    key: 'node:widgets#frobnicate',
    draft_path: 'okf/atlas/drafts/exceptions/frobnicate.md',
    checked: 1,
    profile: PROFILE,
  });
});

test('three breaks are one redirect, in the order the judge gave them', () => {
  const verdict = block([broken('a'), broken('b'), broken('c')]);
  assert.equal(verdict.kind, 'redirect');
  assert.equal(verdict.approved_way.text, 'Use something else than a.');
  assert.deepEqual(keysOf(verdict), ['node:widgets#a', 'node:widgets#b', 'node:widgets#c']);
  assert.equal(verdict.more_breaks?.length, 2);
  assert.equal(verdict.omitted, undefined);
});

test('a verdict holds at most fifty breaks and says how many it left out', () => {
  assert.equal(VERDICT_MAX_BREAKS, 50);
  const many = Array.from({ length: 60 }, (_, index) => broken(`w${String(index)}`));
  const verdict = block(many);
  assert.equal(1 + (verdict.more_breaks?.length ?? 0), 50);
  assert.equal(verdict.omitted, 10);
  assert.equal(verdict.more_breaks?.at(-1)?.key, 'node:widgets#w49');
});

test('after two redirects the next verdict is an escalation that says what to do', () => {
  assert.equal(ESCALATE_AFTER, 2);
  assert.equal(block([broken('a')], { 'node:widgets#a': 1 }).kind, 'redirect');
  const verdict = block([broken('a')], { 'node:widgets#a': 2 });
  assert.ok(verdict.kind === 'escalate');
  assert.deepEqual(verdict.escalation, {
    because: 'repeated',
    instruction: ESCALATION_INSTRUCTION,
    allow_command: "gsd-atlas rules allow atlas/experimental-api 'node:widgets#a'",
    tried: 2,
  });
  assert.equal(verdict.draft_path, 'okf/atlas/drafts/exceptions/a.md');
  for (const part of [/stop this change/i, /other work/i, /person or the planner/i, /rule/i, /tried/i, /command/i]) {
    assert.match(ESCALATION_INSTRUCTION, part);
  }
});

test('further attempts stay an escalation, however many there are', () => {
  for (const tried of [3, 4, 100, 10_000]) assert.equal(block([broken('a')], { 'node:widgets#a': tried }).kind, 'escalate', String(tried));
});

test('a repeated break comes before a first-time one and makes the change escalate', () => {
  const verdict = block([broken('new'), broken('old'), broken('newer')], { 'node:widgets#old': 2 });
  assert.ok(verdict.kind === 'escalate');
  assert.deepEqual(keysOf(verdict), ['node:widgets#old', 'node:widgets#new', 'node:widgets#newer']);
  assert.match(verdict.escalation?.allow_command ?? '', /#old'$/);
});

test('a repeated break past the fiftieth is still told', () => {
  const many = Array.from({ length: 60 }, (_, index) => broken(`w${String(index)}`));
  const verdict = block(many, { 'node:widgets#w55': 2 });
  assert.equal(verdict.kind, 'escalate');
  assert.equal(verdict.key, 'node:widgets#w55');
  assert.equal(verdict.omitted, 10);
});

test('what the judge did not say is left out, not made up', () => {
  const { target: _target, key: _key, allow: _allow, draft: _draft, ...bare } = broken('a');
  const verdict = block([bare], {}, { repeatsOf: () => 2 });
  assert.ok(verdict.kind === 'escalate');
  assert.deepEqual(verdict.escalation, { because: 'repeated', instruction: ESCALATION_INSTRUCTION, tried: 2 });
  assert.equal('path' in verdict || 'key' in verdict || 'draft_path' in verdict, false);
});

test('a block lists advice and unchecked rules apart from the breaks', () => {
  const verdict = block([broken('a')], {}, {
    advice: [broken('b')],
    unchecked: [{ rule_id: 'atlas/api-availability', reason: 'sdk_facts_missing' }],
    checked: ['one', 'two', 'three'],
  });
  assert.deepEqual(keysOf(verdict), ['node:widgets#a']);
  assert.deepEqual(
    verdict.advice?.map((each) => each.key),
    ['node:widgets#b'],
  );
  assert.deepEqual(verdict.unchecked, [{ rule_id: 'atlas/api-availability', reason: 'sdk_facts_missing' }]);
  assert.equal(verdict.checked, 3);
});
