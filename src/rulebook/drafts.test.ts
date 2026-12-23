/**
 * What counts as a draft an agent handed in, and where it belongs (RULE-12; D-21, D-35, D-46; plan 05-24). Every rule,
 * module, agent and person here is invented.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DRAFT_PROBLEMS, draftPathOf, readDraft, targetOfDraft } from './drafts.ts';
import { exceptionFileName } from './judge.ts';

const file = (frontmatter: string, body = ''): string => `---\n${frontmatter}---\n${body}`;

const BY_AGENT = 'generated: {by: "agent:claude-code", at: "2026-12-20T08:00:00Z"}\n';
const RULE = 'type: Governed Rule\ntitle: Use the project logger\nstatus: draft\n';
const EXCEPTION = 'type: Rule Exception\nstatus: draft\nx-atlas-exception:\n  rule: repo/logger\n  api: example-logger\n';
const LOWERING = 'type: Rule Lowering\nstatus: draft\nx-atlas-lowering:\n  rule: atlas/deprecated-api\n';
const CHECKLIST = 'type: Checklist\ntitle: Before a release\nstatus: draft\n';
const REASON = '\nKept until the rewrite.\n';

const RULE_PATH = 'okf/atlas/drafts/rules/logger.md';
const draft = (frontmatter = `${RULE}${BY_AGENT}`, body = '', path = RULE_PATH) => readDraft(path, file(frontmatter, body));
const problemOf = (read: ReturnType<typeof readDraft>): string => (read.ok ? 'it read as a draft' : read.problem);

test('a draft path belongs to the same path outside the drafts folder', () => {
  for (const below of ['rules/x.md', 'rules/web/fetch.md', 'exceptions/x.md', 'lowered/x.md', 'checklists/x.md']) {
    assert.equal(targetOfDraft(`okf/atlas/drafts/${below}`), `okf/atlas/${below}`);
    assert.equal(draftPathOf(`okf/atlas/${below}`), `okf/atlas/drafts/${below}`);
  }
});

test('a path outside the drafts folder has no target', () => {
  for (const path of [
    'okf/atlas/rules/x.md',
    'okf/drafts/rules/x.md',
    'docs/okf/atlas/drafts/rules/x.md',
    'okf/atlas/drafts/x.md',
    'okf/atlas/drafts/notes/x.md',
    'okf/atlas/drafts/rules/../x.md',
    'okf/atlas/drafts/rules/../../rules/x.md',
    '/okf/atlas/drafts/rules/x.md',
    'okf/atlas/drafts/rules//x.md',
    'okf/atlas/drafts/rules/./x.md',
    'okf/atlas/drafts/rules\\x.md',
    'okf/atlas/drafts/rules/x.txt',
    'okf/atlas/drafts/rules/x.MD',
    'okf/atlas/drafts/rules/x',
    'okf/atlas/drafts/rules/.md',
    'okf/atlas/drafts/rules/index.md',
    'okf/atlas/drafts/rules/log.md',
    'okf/atlas/drafts/rules/x\0.md',
  ]) {
    assert.equal(targetOfDraft(path), null, path);
  }
  for (const path of ['okf/atlas/drafts/rules/x.md', 'okf/atlas/environment-profile.md', 'okf/atlas/rules/../x.md', 'okf/rules/x.md']) {
    assert.equal(draftPathOf(path), null, path);
  }
});

test('a valid draft of each kind names its target and type', () => {
  const cases = [
    ['rules/logger.md', RULE, '', 'Governed Rule'],
    ['exceptions/logger.md', EXCEPTION, REASON, 'Rule Exception'],
    ['lowered/deprecated-api.md', LOWERING, REASON, 'Rule Lowering'],
    ['checklists/release.md', CHECKLIST, '', 'Checklist'],
  ] as const;
  for (const [below, frontmatter, body, type] of cases) {
    assert.deepEqual(readDraft(`okf/atlas/drafts/${below}`, file(`${frontmatter}${BY_AGENT}`, body)), {
      ok: true,
      target: `okf/atlas/${below}`,
      type,
    });
  }
});

test('agents are the authors of drafts', () => {
  for (const by of ['agent:claude-code', 'agent:codex', 'agent:Example_Agent.2', `agent:${'a'.repeat(64)}`]) {
    assert.ok(draft(`${RULE}generated: {by: "${by}"}\n`).ok, by);
  }
});

test('only an agent can be the author of a draft', () => {
  assert.match(DRAFT_PROBLEMS.author, /generated\.by: agent:<name>/);
  const generated = [
    '',
    'generated:\n',
    'generated: {}\n',
    'generated: {by: ""}\n',
    'generated: {by: "agent:"}\n',
    'generated: {by: "agent:a b"}\n',
    'generated: {by: "agent:a/b"}\n',
    `generated: {by: "agent:${'a'.repeat(65)}"}\n`,
    'generated: {by: some-tool}\n',
    'generated: {by: "human:owner-id"}\n',
    'generated: {by: ["agent:codex"]}\n',
    'generated: "agent:codex"\n',
  ];
  for (const each of generated) assert.equal(problemOf(draft(`${RULE}${each}`)), DRAFT_PROBLEMS.author, each);
});

test("a draft that claims a person's approval is not a draft", () => {
  const person = '{by: "human:owner-id", at: "2026-12-21T09:00:00Z"}';
  for (const verified of [`verified: ${person}\n`, `verified:\n  - {by: "agent:codex"}\n  - ${person}\n`, 'verified: {by: "human:owner-id"}\n']) {
    assert.equal(problemOf(draft(`${RULE}${BY_AGENT}${verified}`)), DRAFT_PROBLEMS.verified, verified);
  }
  assert.ok(draft(`${RULE}${BY_AGENT}verified: {by: "agent:codex", at: "2026-12-21T09:00:00Z"}\n`).ok, "an agent's check is no approval");
  for (const approval of ['x-atlas-approval: {content-sha256: abc}\n', 'x-atlas-approval:\n']) {
    assert.equal(problemOf(draft(`${RULE}${BY_AGENT}${approval}`)), DRAFT_PROBLEMS.approval, approval);
  }
});

test('each failing condition gives its own problem', () => {
  const rule = `${RULE}${BY_AGENT}`;
  const cases: readonly (readonly [string, ReturnType<typeof readDraft>, string])[] = [
    ['another folder', readDraft('okf/atlas/rules/logger.md', file(rule)), DRAFT_PROBLEMS.path],
    ['too large', draft(rule, 'x'.repeat(262_144)), DRAFT_PROBLEMS.size],
    ['empty', readDraft(RULE_PATH, ''), DRAFT_PROBLEMS.unreadable],
    ['no frontmatter', readDraft(RULE_PATH, 'Use the logger.\n'), DRAFT_PROBLEMS.unreadable],
    ['bad YAML', draft('type: [\n'), DRAFT_PROBLEMS.unreadable],
    ['the wrong type', draft(`${CHECKLIST}${BY_AGENT}`), DRAFT_PROBLEMS.type],
    ['no type', draft(`status: draft\n${BY_AGENT}`), DRAFT_PROBLEMS.type],
    ['stable', draft(rule.replace('status: draft', 'status: stable')), DRAFT_PROBLEMS.status],
    ['no status', draft(rule.replace('status: draft\n', '')), DRAFT_PROBLEMS.status],
    ['a capital in the name', draft(rule, '', 'okf/atlas/drafts/rules/Logger.md'), DRAFT_PROBLEMS.name],
    ['no title', draft(`type: Governed Rule\nstatus: draft\n${BY_AGENT}`), DRAFT_PROBLEMS.fields],
    ['no api', draft(`type: Rule Exception\nstatus: draft\n${BY_AGENT}`, REASON, 'okf/atlas/drafts/exceptions/x.md'), DRAFT_PROBLEMS.fields],
    ['an exception without a reason', draft(`${EXCEPTION}${BY_AGENT}`, ' \n', 'okf/atlas/drafts/exceptions/x.md'), DRAFT_PROBLEMS.reason],
    ['a lowering without a reason', draft(`${LOWERING}${BY_AGENT}`, '', 'okf/atlas/drafts/lowered/x.md'), DRAFT_PROBLEMS.reason],
  ];
  for (const [name, read, problem] of cases) assert.equal(problemOf(read), problem, name);
  const all = Object.values(DRAFT_PROBLEMS);
  assert.equal(new Set(all).size, all.length, 'every problem has its own words');
});

test('an exception file name is safe and one per rule and api', () => {
  const names = [
    exceptionFileName('atlas/experimental-api', 'node:widgets#frobnicate'),
    exceptionFileName('atlas/experimental-api', 'node:widgets#Gadget#spin'),
    exceptionFileName('atlas/deprecated-api', 'node:widgets#frobnicate'),
    exceptionFileName('repo/logger', '@acme/example-logger'),
    exceptionFileName('repo/logger', `node:widgets#${'deep.'.repeat(60)}call`),
  ];
  for (const name of names) {
    assert.match(name, /^[a-z0-9][a-z0-9.-]*$/);
    assert.ok(name.length <= 120, name);
    assert.match(name, /-[0-9a-f]{8}$/, 'characters were replaced');
  }
  assert.equal(new Set(names).size, names.length);
  assert.equal(exceptionFileName('atlas/experimental-api', 'node:widgets#frobnicate'), names[0], 'the same pair gives the same name');
});

test('keys that differ in case get different files', () => {
  const lower = exceptionFileName('repo/logger', 'node:widgets#gadget');
  const upper = exceptionFileName('repo/logger', 'node:widgets#Gadget');
  assert.notEqual(lower, upper);
  assert.equal(upper, upper.toLowerCase());
});
