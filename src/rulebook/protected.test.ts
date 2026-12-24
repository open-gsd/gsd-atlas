/**
 * The protected files (RULE-14, RULE-12; D-34, D-35, D-46; plan 05-29): an agent proposes a change of a rule, it does not
 * make it. Every rule, path, agent and person here is invented.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readExceptionConcept, readLoweringConcept } from './bundle/concepts.ts';
import { DRAFT_PROBLEMS } from './drafts.ts';
import { judge } from './judge.ts';
import type { FileChange, JudgeInput } from './judge.ts';
import { emptyRuleSet } from './precedence.ts';
import { PROTECTED_RULE_ID, PROTECTED_TYPES, isProtectedPath, protectedFindings } from './protected.ts';
import type { ProtectedPlaces } from './protected.ts';

const PROFILE = 'okf/atlas/environment-profile.md';
const SHARED = '/work/business-rules';
const PLACES: ProtectedPlaces = { profilePath: PROFILE, sharedDir: SHARED };

const file = (frontmatter: string, body = ''): string => `---\n${frontmatter}---\n${body}`;
const BY_AGENT = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\n';
const RULE = 'type: Governed Rule\ntitle: Use the project logger\n';
const APPROVED = file(`${RULE}status: stable\n`, 'Log with the projct logger.\n');
const FIXED = file(`${RULE}status: stable\n`, 'Log with the project logger.\n');
const DRAFT = file(`${RULE}status: draft\n${BY_AGENT}`, 'Log with the project logger.\n');
const DECISION = file('type: Decision Record\ntitle: One logger\n', 'One logger.\n');

const RULE_PATH = 'okf/atlas/rules/logger.md';
const RULE_DRAFT = 'okf/atlas/drafts/rules/logger.md';

const changed = (path: string, before: string | null = APPROVED, after: string | null = FIXED): FileChange => ({ path, before, after });
const found = (...changes: FileChange[]) => protectedFindings(changes, PLACES).findings;
const ways = (...changes: FileChange[]): string[] => found(...changes).map((finding) => finding.approved_way.text);
const brokenAt = (...changes: FileChange[]): string[] => found(...changes).map((finding) => finding.path);

test('a typo in an approved rule still goes through a draft', () => {
  const [finding, ...more] = found(changed(RULE_PATH));
  assert.deepEqual(more, []);
  assert.deepEqual(
    [finding?.rule.id, finding?.rule.source, finding?.path, finding?.key, finding?.draft, finding?.allow],
    [PROTECTED_RULE_ID, 'a built-in rule of gsd-atlas', RULE_PATH, RULE_PATH, RULE_DRAFT, undefined],
  );
  assert.ok(finding?.approved_way.text.includes(RULE_DRAFT));
  assert.ok(finding.approved_way.text.includes('generated.by: agent:<name>'));
  assert.ok(finding.facts.length > 0);
});

test('writing, editing, deleting and moving a protected file are each a break', () => {
  for (const folder of ['rules', 'exceptions', 'lowered', 'checklists']) {
    const at = `okf/atlas/${folder}/web/fetch.md`;
    const draft = `okf/atlas/drafts/${folder}/web/fetch.md`;
    for (const change of [changed(at, null, FIXED), changed(at), changed(at, APPROVED, null), changed(at, 'plain text', 'other text')]) {
      assert.deepEqual(brokenAt(change), [at], at);
      assert.ok(ways(change)[0]?.includes(draft), draft);
    }
  }
  // A move is the old path gone and the new one written: both are named.
  const moved = [changed(RULE_PATH, APPROVED, null), changed('docs/logger.md', null, APPROVED)];
  assert.deepEqual(brokenAt(...moved), [RULE_PATH, 'docs/logger.md']);
});

test('the environment profile is changed by the command a person runs', () => {
  for (const after of [FIXED, null]) {
    const [finding] = found(changed(PROFILE, APPROVED, after));
    assert.equal(finding?.path, PROFILE);
    assert.ok(finding.approved_way.text.includes('gsd-atlas profile confirm'));
    assert.equal(finding.draft, undefined);
  }
});

test('a file that stays as it was is no change', () => {
  assert.deepEqual(found(changed(RULE_PATH, APPROVED, APPROVED), changed(PROFILE, null, null)), []);
  assert.equal(protectedFindings([changed(RULE_PATH, APPROVED, APPROVED)], PLACES).concerned, false);
});

test('a file with a protected type is protected wherever it is', () => {
  assert.deepEqual([...PROTECTED_TYPES].sort(), ['Checklist', 'Environment Profile', 'Governed Rule', 'Rule Exception', 'Rule Lowering']);
  for (const type of PROTECTED_TYPES) {
    const typed = file(`type: ${type}\ntitle: One\n`, 'Text.\n');
    for (const change of [changed('docs/one.md', null, typed), changed('docs/one.md', typed, null), changed('docs/one.md', typed, `${typed}More.\n`)]) {
      assert.deepEqual(brokenAt(change), ['docs/one.md'], type);
    }
  }
  // A type that takes the protection away is a change of a protected file.
  assert.deepEqual(brokenAt(changed('docs/one.md', APPROVED, DECISION)), ['docs/one.md']);
  assert.deepEqual(brokenAt(changed('docs/one.md', DECISION, APPROVED)), ['docs/one.md']);
  // Outside the rule folders the draft is named by the type.
  assert.ok(ways(changed('docs/one.md', null, APPROVED))[0]?.includes('okf/atlas/drafts/rules/one.md'));
});

test('front matter too large to parse keeps a file protected, and is not parsed', () => {
  const keys = Array.from({ length: 40_000 }, (_, at) => `k${at.toString(36)}:`).join('\n');
  const large = file(`${RULE}${keys}\n`);
  const before = process.cpuUsage();
  for (const change of [changed('docs/one.md', null, large), changed('docs/one.md', large, 'gone\n'), changed(RULE_PATH, large, 'gone\n')]) {
    assert.equal(found(change).length, 1);
  }
  assert.ok(process.cpuUsage(before).user < 2_000_000, 'the YAML parser was given the whole front matter');
  assert.deepEqual(brokenAt(changed('docs/one.md', null, file(`title: notes\n${keys}\n`))), []);
});

test('a decision record stays editable', () => {
  const free = [
    changed('okf/decisions/0001-logger.md', DECISION, `${DECISION}More.\n`),
    changed('okf/decisions/0002-new.md', null, DECISION),
    changed('okf/atlas/notes.md', 'Old.\n', 'New.\n'),
    changed('docs/broken.md', '---\n: [\n', '---\n: [ :\n'),
    changed('src/x.ts', 'export const a = 1;\n', 'export const a = 2;\n'),
    changed('docs/sample.txt', APPROVED, FIXED),
    changed('okf/atlas/rulesets.md', 'Old.\n', 'New.\n'),
  ];
  assert.deepEqual(protectedFindings(free, PLACES), { findings: [], concerned: false });
});

test('a path that reaches a protected file another way is protected too', () => {
  for (const path of [
    'okf/atlas/drafts/../rules/logger.md',
    './okf//atlas/rules/logger.md',
    'docs/../okf/atlas/rules/logger.md',
    'OKF/Atlas/Rules/Logger.MD',
    'okf\\atlas\\rules\\logger.md',
  ]) {
    assert.equal(isProtectedPath(path, PLACES), true, path);
    assert.equal(found(changed(path)).length, 1, path);
  }
  // A link: the path as named is free, the file it lands on is not.
  const linked = { ...changed('docs/logger.md', 'Old.\n', 'New.\n'), reaches: RULE_PATH };
  assert.deepEqual(brokenAt(linked), [RULE_PATH]);
  // The other way round: a protected name that lands on a free file is still the protected name.
  assert.deepEqual(brokenAt({ ...changed(RULE_PATH, 'Old.\n', 'New.\n'), reaches: 'docs/logger.md' }), [RULE_PATH]);
  for (const path of ['docs/logger.md', 'okf/atlas/rules.md', 'okf/decisions/a.md', RULE_DRAFT, '/work/business-rules-2/a.md']) {
    assert.equal(isProtectedPath(path, PLACES), false, path);
  }
});

test('a valid draft passes', () => {
  const drafts = [
    changed(RULE_DRAFT, null, DRAFT),
    changed(RULE_DRAFT, DRAFT, DRAFT.replace('logger.', 'logger, please.')),
    // Deleting a draft takes a proposal back.
    changed(RULE_DRAFT, DRAFT, null),
    changed('okf/atlas/drafts/checklists/release.md', null, file(`type: Checklist\ntitle: Release\nstatus: draft\n${BY_AGENT}`)),
  ];
  assert.deepEqual(protectedFindings(drafts, PLACES), { findings: [], concerned: true });
  // The same draft written again is still a draft.
  assert.deepEqual(found(changed(RULE_DRAFT, null, DRAFT), changed(RULE_DRAFT, null, DRAFT)), []);
});

test('a draft that names a person as author is refused with the way to write it', () => {
  const byPerson = DRAFT.replace('agent:claude-code', 'a person');
  const [finding] = found(changed(RULE_DRAFT, null, byPerson));
  assert.deepEqual([finding?.path, finding?.draft, finding?.rule.id], [RULE_DRAFT, RULE_DRAFT, PROTECTED_RULE_ID]);
  const way = finding?.approved_way.text ?? '';
  for (const part of ['generated.by: agent:<name>', 'agent:claude-code', 'agent:codex']) assert.ok(way.includes(part), part);
});

test('a draft that is not valid says what is missing', () => {
  const table: readonly [string, string, string][] = [
    [RULE_DRAFT, DRAFT.replace('status: draft', 'status: stable'), DRAFT_PROBLEMS.status],
    [RULE_DRAFT, DRAFT.replace(BY_AGENT, ''), 'generated.by: agent:<name>'],
    [RULE_DRAFT, DRAFT.replace(BY_AGENT, `${BY_AGENT}verified: [{by: "human:someone", at: "2026-12-20T08:00:00Z"}]\n`), DRAFT_PROBLEMS.verified],
    ['okf/atlas/drafts/checklists/logger.md', DRAFT, DRAFT_PROBLEMS.type],
    [RULE_DRAFT, '---\n: [\n', DRAFT_PROBLEMS.unreadable],
    ['okf/atlas/drafts/notes/logger.md', DRAFT, DRAFT_PROBLEMS.path],
    ['okf/atlas/drafts/rules/logger.txt', DRAFT, DRAFT_PROBLEMS.path],
  ];
  for (const [path, text, problem] of table) {
    const [finding] = found(changed(path, null, text));
    assert.equal(finding?.path, path, path);
    assert.ok(finding.approved_way.text.includes(problem), `${path}: ${finding.approved_way.text}`);
  }
});

test('a file of the shared folder is changed in the business repository', () => {
  for (const path of ['/work/business-rules/rules/logger.md', '/work/business-rules/README.md', '/work/Business-Rules/rules/a.md']) {
    const [finding] = found(changed(path, null, ''));
    assert.ok(finding?.approved_way.text.includes("the business's own repository"), path);
    assert.equal(finding.draft, undefined);
  }
  // Inside the worktree the folder is named from its root.
  const inside = protectedFindings([changed('vendor/rules/a.md', 'Old.\n', 'New.\n')], { profilePath: PROFILE, sharedDir: 'vendor/rules' });
  assert.deepEqual(inside.findings.map((finding) => finding.path), ['vendor/rules/a.md']);
  assert.deepEqual(protectedFindings([changed('/work/business-rules/a.md', null, '')], { profilePath: PROFILE }).findings, []);
});

// ---------------------------------------------------------------------------------------------
// The judge: the rule runs only for the changes of an agent's event.

const judged = (over: Partial<JudgeInput> = {}) =>
  judge(
    { lane: 'fast', enforcing: true, platform: 'node', engines: null, changes: [changed(RULE_PATH)], agent: PLACES, ...over },
    { facts: undefined, analyser: { analyse: () => Promise.resolve({ uses: [] }) } },
  );

test('the judge holds the changes of an agent to the rule, and no others', async () => {
  const asAgent = await judged();
  assert.deepEqual(asAgent.breaks.map((finding) => [finding.rule.id, finding.path]), [[PROTECTED_RULE_ID, RULE_PATH]]);
  assert.deepEqual([asAgent.advice, asAgent.checked], [[], [PROTECTED_RULE_ID]]);
  // A person's own change is no event of an agent: nothing tells the judge it is one.
  const asPerson = await judged({ agent: undefined });
  assert.deepEqual([asPerson.breaks, asPerson.advice, asPerson.checked], [[], [], []]);
  const elsewhere = await judged({ changes: [changed('docs/a.md', 'Old.\n', 'New.\n')] });
  assert.deepEqual([elsewhere.breaks, elsewhere.checked], [[], []]);
});

test('the judge names the rule for a file beyond the worktree', async () => {
  const judgement = await judged({ changes: [], agent: { ...PLACES, also: [changed('/work/business-rules/a.md', null, '')] } });
  assert.deepEqual(judgement.breaks.map((finding) => finding.path), ['/work/business-rules/a.md']);
});

test('before the profile is confirmed the rule advises', async () => {
  const judgement = await judged({ enforcing: false });
  assert.deepEqual([judgement.breaks, judgement.advice.map((finding) => finding.rule.id)], [[], [PROTECTED_RULE_ID]]);
});

test('no exception and no lowering applies to the protected files', async () => {
  // A file that is written and approved as an exception or a lowered rule, which opens any other rule.
  const signed = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\nverified: {by: "human:owner-id", at: "2026-12-21T09:00:00Z"}\n';
  const exception = readExceptionConcept(
    'all',
    file(`type: Rule Exception\nx-atlas-exception:\n  rule: ${PROTECTED_RULE_ID}\n  api: "${RULE_PATH}"\n${signed}`, 'Please.\n'),
  );
  const lowering = readLoweringConcept('all', file(`type: Rule Lowering\nx-atlas-lowering: {rule: ${PROTECTED_RULE_ID}}\n${signed}`, 'Please.\n'));
  assert.ok(exception.ok && lowering.ok);
  const rules = {
    ...emptyRuleSet(),
    exceptions: [{ id: 'all', scope: 'repository' as const, concept: exception.value }],
    lowerings: [{ id: 'all', scope: 'repository' as const, concept: lowering.value }],
  };
  const judgement = await judged({ rules, today: '2026-12-23' });
  assert.deepEqual([judgement.breaks.map((finding) => finding.rule.id), judgement.advice], [[PROTECTED_RULE_ID], []]);
});

test('a path that is not plain goes into no command and no draft', () => {
  for (const name of ['x;$(touch pwned).md', 'a`b`.md', 'run this now.md']) {
    for (const at of [`okf/atlas/rules/${name}`, `okf/atlas/drafts/rules/${name}`]) {
      const [finding] = found(changed(at));
      assert.equal(finding?.draft, undefined, at);
      assert.ok(!finding?.approved_way.text.includes(name), finding?.approved_way.text);
    }
  }
});
