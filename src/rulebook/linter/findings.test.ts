/**
 * Required linter rules in a judgement (RULE-08, D-12, D-23; plan 05-28). The linter here is a function that reports what
 * a line of text names, so nothing is started. Every rule, folder and person is invented.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ActiveRule } from '../authored.ts';
import { readExceptionConcept, readRuleConcept } from '../bundle/concepts.ts';
import { judge } from '../judge.ts';
import type { FileChange, Finding, JudgeInput, Judgement } from '../judge.ts';
import { emptyRuleSet } from '../precedence.ts';
import type { ActiveException, RuleSet } from '../precedence.ts';
import { linterFindings } from './findings.ts';
import type { LintPort, LintPortOutcome, LintRequest } from './findings.ts';
import type { LinterFileResult } from './protocol.ts';

const GENERATED = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\n';
const VERIFIED = 'verified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n';
const WAY = 'Call the parser of src/parse.';

interface Written {
  readonly options?: readonly unknown[];
  readonly folders?: readonly string[];
  readonly approved?: boolean;
  readonly way?: boolean;
  readonly platforms?: readonly string[];
}

/** A rule that requires `linterRule`, read from its file as the host reads it. */
function rule(id: string, linterRule: string, { options, folders, approved = true, way = true, platforms }: Written = {}): ActiveRule {
  const check = { kind: 'required_lint_rule', linter_rule: linterRule, ...(options === undefined ? {} : { options }), ...(folders === undefined ? {} : { folders }) };
  const text = [
    '---\ntype: Governed Rule\n',
    `title: The ${id} rule\n`,
    `x-atlas-check: ${JSON.stringify(check)}\n`,
    way ? `x-atlas-approved-way: {text: ${WAY}}\n` : '',
    platforms === undefined ? '' : `x-atlas-platforms: ${JSON.stringify(platforms)}\n`,
    GENERATED,
    approved ? VERIFIED : '',
    '---\nWhy the rule is there.\n',
  ].join('');
  const read = readRuleConcept(id, text);
  assert.ok(read.ok, `the rule reads: ${JSON.stringify(read)}`);
  return { id, scope: 'repository', concept: { ...read.value, path: `okf/atlas/rules/${id}.md` }, enforced: approved };
}

const NO_EVAL = rule('no-eval', 'no-eval');
const setOf = (...rules: ActiveRule[]): RuleSet => ({ ...emptyRuleSet(), rules });

/**
 * A linter that reports, on each line, every rule named after `report:`, asked for or not. A rule with a `word` option
 * reports only the lines that hold the word. `ignored-file` and `syntax-error` stand for what the worker says of those.
 */
function linter(asked: LintRequest[] = []): LintPort {
  return (request) => {
    asked.push(request);
    const word = (name: string): string | undefined =>
      (request.rules.find((each) => each.id === name)?.options?.[0] as { word?: string } | undefined)?.word;
    const files = request.files.map(({ path, content }): LinterFileResult => {
      if (content.includes('ignored-file')) return { path, findings: [], parse_error: false, ignored: true };
      if (content.includes('syntax-error')) return { path, findings: [], parse_error: true };
      const findings = content.split('\n').flatMap((text, at) =>
        [...text.matchAll(/report:(\S+)/g)]
          .map((match) => match[1] as string)
          .filter((name) => text.includes(word(name) ?? ''))
          .map((name) => ({ rule: name, line: at + 1 })),
      );
      return { path, findings, parse_error: false };
    });
    return Promise.resolve({ ok: true, files });
  };
}

const ONE = '// report:no-eval\n';
const TWO = `${ONE}${ONE}`;
const added = (content: string, path = 'src/x.ts'): FileChange => ({ path, before: null, after: content });
const held = (before: string | null, after: string | null, path = 'src/x.ts'): FileChange => ({ path, before, after });

interface Asked {
  readonly lane?: JudgeInput['lane'];
  readonly enforcing?: boolean;
  readonly lint?: LintPort;
}

const judged = (rules: RuleSet, changes: readonly FileChange[], { lane = 'full', enforcing = true, lint = linter() }: Asked = {}): Promise<Judgement> =>
  judge(
    { lane, enforcing, changes, platform: 'node', engines: null, rules, today: '2026-12-23' },
    // Without facts the built-in rules are unchecked, and a linter rule needs no parser of Atlas's own.
    { facts: undefined, analyser: { analyse: () => Promise.reject(new Error('no file is parsed for a linter rule')) }, lint },
  );

const placed = (findings: readonly Finding[]): string[] =>
  findings.map(({ rule: of, key, path, already_there }) => `${path} ${of.id} ${key}${already_there === true ? ' (already there)' : ''}`);
const own = ({ unchecked }: Judgement): string[] =>
  unchecked.filter((each) => !each.rule_id.startsWith('atlas/')).map((each) => `${each.rule_id} ${each.reason}`);
const told = (result: Judgement) => ({ breaks: placed(result.breaks), advice: placed(result.advice), checked: result.checked, unchecked: own(result) });
const NOTHING = { breaks: [], advice: [], checked: [], unchecked: [] };

test('a linter rule nobody named is not reported', async () => {
  const result = await judged(setOf(NO_EVAL), [added('// report:no-eval\n// report:no-var\n')]);
  assert.deepEqual(told(result), { ...NOTHING, breaks: ['src/x.ts repo/no-eval eslint:no-eval'], checked: ['repo/no-eval'] });
});

test('one finding before and two after is one new break with the approved way of the rule', async () => {
  const result = await judged(setOf(NO_EVAL), [held(ONE, TWO)]);
  assert.deepEqual(placed(result.breaks), ['src/x.ts repo/no-eval eslint:no-eval']);
  assert.deepEqual(result.advice, []);
  const [found] = result.breaks;
  assert.equal(found?.approved_way.text, WAY);
  assert.equal(found?.rule.enforced_as, 'authored');
  assert.equal(found?.allow, "gsd-atlas rules allow repo/no-eval 'eslint:no-eval'");
  assert.match(found?.draft ?? '', /^okf\/atlas\/drafts\/exceptions\/repo-no-eval-eslint-no-eval-[0-9a-f]{8}\.md$/);
  assert.deepEqual(found?.facts, [
    {
      statement: "eslint:no-eval is reported by the project's linter here.",
      citation: { source: 'okf/atlas/rules/no-eval.md', verified_by: 'human:owner-id', read_at: '2026-12-21' },
    },
  ]);
});

test('two before and two after are advice', async () => {
  const result = await judged(setOf(NO_EVAL), [held(TWO, TWO)]);
  assert.deepEqual(told(result), { ...NOTHING, advice: ['src/x.ts repo/no-eval eslint:no-eval (already there)'], checked: ['repo/no-eval'] });
});

test('a moved file adds no finding, and a second use in another file does', async () => {
  const moved = [held(ONE, null, 'src/old.ts'), added(ONE, 'src/new.ts')];
  assert.deepEqual(placed((await judged(setOf(NO_EVAL), moved)).breaks), []);
  const copied = [held(ONE, ONE, 'src/old.ts'), added(ONE, 'src/new.ts')];
  assert.deepEqual(placed((await judged(setOf(NO_EVAL), copied)).breaks), ['src/new.ts repo/no-eval eslint:no-eval']);
});

test('the contents before and after are asked for in one request', async () => {
  const asked: LintRequest[] = [];
  await judged(setOf(NO_EVAL), [held('before a\n', 'after a\n', 'src/a.ts'), added('after b\n', 'src/b.tsx'), held('gone\n', null, 'src/c.js')], { lint: linter(asked) });
  assert.deepEqual(asked, [
    {
      rules: [{ id: 'no-eval' }],
      files: [
        { path: 'src/a.ts', content: 'after a\n' },
        { path: 'src/b.tsx', content: 'after b\n' },
        { path: 'src/a.ts', content: 'before a\n' },
        { path: 'src/c.js', content: 'gone\n' },
      ],
    },
  ]);
});

test('two rules that require one linter rule with different options run it once for each and stay apart', async () => {
  const asked: LintRequest[] = [];
  const rules = setOf(
    rule('red', 'no-eval', { options: [{ word: 'red' }] }),
    rule('blue', 'no-eval', { options: [{ word: 'blue' }] }),
    rule('again', 'no-eval', { options: [{ word: 'red' }] }),
    rule('vars', 'no-var'),
  );
  const result = await judged(rules, [added('// red report:no-eval\n// blue report:no-var\n')], { lint: linter(asked) });
  assert.deepEqual(placed(result.breaks), [
    'src/x.ts repo/again eslint:no-eval',
    'src/x.ts repo/red eslint:no-eval',
    'src/x.ts repo/vars eslint:no-var',
  ]);
  assert.deepEqual(
    asked.map((each) => each.rules),
    [[{ id: 'no-eval', options: [{ word: 'red' }] }, { id: 'no-var' }], [{ id: 'no-eval', options: [{ word: 'blue' }] }]],
  );
});

test('a rule that no changed file concerns is neither checked nor unchecked', async () => {
  const rules = setOf(rule('web', 'no-eval', { folders: ['src/web'] }));
  const asked: LintRequest[] = [];
  for (const lane of ['fast', 'full'] as const) {
    for (const changes of [[added(ONE, 'src/server/x.ts')], [added(ONE, 'src/webby/x.ts')], [added(ONE, 'src/web/x.md')], [held(ONE, null, 'src/web/x.ts')]]) {
      assert.deepEqual(told(await judged(rules, changes, { lane, lint: linter(asked) })), NOTHING, `${lane} ${changes[0]?.path ?? ''}`);
    }
  }
  assert.equal(asked.length, 0);
  // Only the files in the rule's folders are sent.
  const both = await judged(rules, [added(ONE, 'src/web/x.ts'), added(ONE, 'src/server/x.ts')], { lint: linter(asked) });
  assert.deepEqual(placed(both.breaks), ['src/web/x.ts repo/web eslint:no-eval']);
  assert.deepEqual(asked.flatMap((each) => each.files.map((file) => file.path)), ['src/web/x.ts']);
});

test('a rule for another platform starts no linter and is not named', async () => {
  const rules = setOf(rule('phone', 'no-eval', { platforms: ['ios'] }));
  const asked: LintRequest[] = [];
  for (const lane of ['fast', 'full'] as const) assert.deepEqual(told(await judged(rules, [added(ONE)], { lane, lint: linter(asked) })), NOTHING, lane);
  assert.deepEqual(asked, []);
});

test('a file named in folders is sent to the linter', async () => {
  const rules = setOf(rule('one', 'no-eval', { folders: ['src/legacy.ts'] }));
  const asked: LintRequest[] = [];
  const result = await judged(rules, [added(ONE, 'src/legacy.ts'), added(ONE, 'src/x.ts')], { lint: linter(asked) });
  assert.deepEqual(placed(result.breaks), ['src/legacy.ts repo/one eslint:no-eval']);
  assert.deepEqual(asked.flatMap((each) => each.files.map((file) => file.path)), ['src/legacy.ts']);
});

test('a file is sent to the linter by where it lands, and a finding names it as the change did', async () => {
  const rules = setOf(rule('web', 'no-eval', { folders: ['src/web'] }));
  for (const named of ['src/other/x.ts', 'notes']) {
    const asked: LintRequest[] = [];
    const change: FileChange = { ...held('// x\n', ONE, named), reaches: 'src/web/x.ts' };
    const result = await judged(rules, [change], { lint: linter(asked) });
    assert.deepEqual(placed(result.breaks), [`${named} repo/web eslint:no-eval`]);
    assert.deepEqual(asked.flatMap((each) => each.files.map((file) => file.path)), ['src/web/x.ts', 'src/web/x.ts']);
  }
});

test('in the fast lane each rule that applies is full_lane_only', async () => {
  const rules = setOf(NO_EVAL, rule('web', 'no-var', { folders: ['src/web'] }));
  const asked: LintRequest[] = [];
  const result = await judged(rules, [added(ONE)], { lane: 'fast', lint: linter(asked) });
  assert.deepEqual(told(result), { ...NOTHING, unchecked: ['repo/no-eval full_lane_only'] });
  assert.deepEqual(asked, []);
});

test('each failed run is a reason for every rule of it, and never a break', async () => {
  const rules = setOf(NO_EVAL, rule('vars', 'no-var'));
  for (const reason of ['linter_not_installed', 'linter_config_error', 'linter_timeout', 'linter_disabled', 'linter_config_not_committed'] as const) {
    const failed: LintPortOutcome = { ok: false, reason };
    const result = await judged(rules, [added(ONE)], { lint: () => Promise.resolve(failed) });
    assert.deepEqual(told(result), { ...NOTHING, unchecked: [`repo/no-eval ${reason}`, `repo/vars ${reason}`] }, reason);
  }
  const thrown = await judged(setOf(NO_EVAL), [added(ONE)], { lint: () => Promise.reject(new Error('the port failed')) });
  assert.deepEqual(told(thrown), { ...NOTHING, unchecked: ['repo/no-eval linter_config_error'] });
});

test('a file that did not parse leaves the rule unchecked for it, and the other files are judged', async () => {
  const result = await judged(setOf(NO_EVAL), [added(`syntax-error\n${ONE}`, 'src/broken.ts'), added(ONE)]);
  assert.deepEqual(told(result), {
    ...NOTHING,
    breaks: ['src/x.ts repo/no-eval eslint:no-eval'],
    checked: ['repo/no-eval'],
    unchecked: ['repo/no-eval linter_parse_error'],
  });
  // What was there before is not known, so what is there now can only advise.
  const before = await judged(setOf(NO_EVAL), [held('syntax-error\n', ONE)]);
  assert.deepEqual(told(before), { ...NOTHING, advice: ['src/x.ts repo/no-eval eslint:no-eval'], unchecked: ['repo/no-eval linter_parse_error'] });
});

test('a file the linter configuration ignores is not counted as checked', async () => {
  const result = await judged(setOf(NO_EVAL), [added('ignored-file\n', 'dist/x.js')]);
  assert.deepEqual(told(result), { ...NOTHING, unchecked: ['repo/no-eval linter_config_error'] });
});

test('an approved exception with the key of the linter rule lets it pass', async () => {
  const read = readExceptionConcept(
    'allowed',
    `---\ntype: Rule Exception\nx-atlas-exception: {rule: repo/no-eval, api: "eslint:no-eval"}\n${GENERATED}${VERIFIED}---\nA reason.\n`,
  );
  assert.ok(read.ok, JSON.stringify(read));
  const allowed: ActiveException = { id: 'allowed', scope: 'repository', concept: read.value };
  const result = await judged({ ...setOf(NO_EVAL), exceptions: [allowed] }, [added(ONE)]);
  assert.deepEqual(result.breaks, []);
  assert.deepEqual(result.allowed, [{ rule: 'repo/no-eval', key: 'eslint:no-eval', exception: 'repo/allowed' }]);
});

test('a rule without an approval or an approved way only advises, as does every rule when nothing is enforced', async () => {
  for (const each of [rule('x', 'no-eval', { approved: false }), rule('x', 'no-eval', { way: false })]) {
    const result = await judged(setOf(each), [added(ONE)]);
    assert.deepEqual({ breaks: placed(result.breaks), advice: placed(result.advice) }, { breaks: [], advice: ['src/x.ts repo/x eslint:no-eval'] });
  }
  const result = await judged(setOf(NO_EVAL), [added(ONE)], { enforcing: false });
  assert.deepEqual(placed(result.breaks), []);
});

test('linter results before and after become findings of the Atlas rules', () => {
  const file = (rules: readonly string[]): LintPortOutcome => ({
    ok: true,
    files: [{ path: 'src/x.ts', findings: rules.map((name, at) => ({ rule: name, line: at + 1 })), parse_error: false }],
  });
  const result = linterFindings({ rules: [NO_EVAL], changes: [held('a', 'b')], platform: 'node', outcomeBefore: file(['no-eval']), outcomeAfter: file(['no-eval', 'no-var', 'no-eval']) });
  assert.deepEqual(result.checked, ['repo/no-eval']);
  assert.deepEqual(result.unchecked, []);
  assert.deepEqual(
    result.files.map(({ id, path, mayBlock, proven, byKey, before }) => ({
      id,
      path,
      mayBlock,
      proven,
      now: [...byKey].map(([key, { blocking }]) => [key, blocking]),
      was: [...before].map(([key, { blocking }]) => [key, blocking]),
    })),
    [{ id: 'repo/no-eval', path: 'src/x.ts', mayBlock: true, proven: true, now: [['eslint:no-eval', 2]], was: [['eslint:no-eval', 1]] }],
  );
});
