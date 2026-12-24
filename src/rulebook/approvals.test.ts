/**
 * The approvals a diff of rule files needs (RULE-14, RULE-11; D-13, D-26; plan 05-33), as a table of texts before and
 * after. Every rule, name and id here is invented.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { APPROVAL_RULE_ID, approvalFindings } from './approvals.ts';
import type { ApprovalChange, ApprovalFindings, ApprovalNote } from './approvals.ts';
import { conceptHash } from './bundle/concepts.ts';
import { FRONTMATTER_MAX_BYTES, renderConcept } from './okf/frontmatter.ts';
import { contentHash, PROFILE_CONCEPT_PATH } from './profile/concept.ts';

const T0 = '2025-12-01T00:00:00Z';
const T1 = '2026-01-01T00:00:00Z';
const T2 = '2026-02-01T00:00:00Z';

interface Doc {
  readonly type?: string;
  readonly title?: string;
  readonly status?: string;
  readonly generated?: string;
  /** Who verified and when, without the `human:` prefix. */
  readonly verified?: readonly (readonly [string, string])[];
  readonly lines?: readonly string[];
  readonly body?: string;
}

const doc = ({ type = 'Governed Rule', title = 'Use the team logger', status, generated = T1, verified = [['owner', T1]], lines = [], body = 'Why.\n' }: Doc = {}): string =>
  [
    '---',
    `type: ${type}`,
    `title: ${title}`,
    ...(status === undefined ? [] : [`status: ${status}`]),
    `generated: { by: "human:owner", at: "${generated}" }`,
    ...(verified.length === 0 ? [] : ['verified:', ...verified.map(([by, at]) => `  - { by: "human:${by}", at: "${at}" }`)]),
    ...lines,
    '---',
    body,
  ].join('\n');

const exception = (over: Doc = {}): string =>
  doc({ type: 'Rule Exception', title: 'Allow it', lines: ['x-atlas-exception: { rule: atlas/experimental-api, api: "node:widgets#frobnicate" }'], ...over });
const lowering = (over: Doc = {}): string =>
  doc({ type: 'Rule Lowering', title: 'Lower it', lines: ['x-atlas-lowering: { rule: atlas/experimental-api }'], ...over });
const checklist = (over: Doc = {}): string => doc({ type: 'Checklist', title: 'Release steps', ...over });

const PROFILE_VALUES = {
  platforms: ['node'],
  'deployment-targets': { node: '24.0.0' },
  'node-line': null,
  'language-levels': { typescript: { declared: null, installed: null, target: null, lib: null } },
  'types-node': { declared: null, installed: null },
  'rule-packs': [] as string[],
  evidence: [],
};

/** A profile concept whose recorded hash is that of its values, as anyone who can write the file can make it. */
function profile({ node = '24.0.0', verified = T1, generated = verified }: { node?: string; verified?: string; generated?: string } = {}): string {
  const values = { ...PROFILE_VALUES, 'deployment-targets': { node } };
  return renderConcept(
    {
      type: 'Environment Profile',
      title: 'Environment profile',
      status: 'stable',
      generated: { by: 'gsd-atlas/0.0.0', at: generated },
      verified: [{ by: 'human:owner', at: verified }],
      'x-atlas-profile': values,
      'x-atlas-confirmation': { 'inputs-sha256': 'a'.repeat(64), 'content-sha256': contentHash(values, 'a'.repeat(64)) },
    },
    '\nConfirmed.\n',
  );
}

const RULE = 'okf/atlas/rules/logger.md';
const EXCEPTION = 'okf/atlas/exceptions/frob.md';
const LOWERING = 'okf/atlas/lowered/experimental-api.md';
const CHECKLIST = 'okf/atlas/checklists/release.md';
const PROFILE = PROFILE_CONCEPT_PATH;

const change = (path: string, before: string | null, after: string | null): ApprovalChange => ({ path, before, after });
const told = (notes: readonly ApprovalNote[]) => notes.map(({ kind, path, by, state }) => [kind, path, by, state]);
const broken = ({ breaks }: ApprovalFindings): string[] => breaks.map(({ path }) => path);

interface Case {
  readonly name: string;
  readonly changes: readonly ApprovalChange[];
  readonly notes: readonly (readonly [ApprovalNote['kind'], string, string | null, ApprovalNote['state']])[];
  readonly breaks: readonly string[];
}

const DRAFT_RULE = doc({ status: 'draft', verified: [] });
const PLAIN_RULE = doc({ verified: [] });

const NEW: readonly Case[] = [
  { name: 'a new approved rule', changes: [change(RULE, null, doc())], notes: [['rule', RULE, 'human:owner', 'new']], breaks: [] },
  { name: 'a new rule without approval', changes: [change(RULE, null, PLAIN_RULE)], notes: [['rule', RULE, null, 'missing']], breaks: [RULE] },
  { name: 'a new rule with status draft', changes: [change(RULE, null, DRAFT_RULE)], notes: [['rule', RULE, null, 'missing']], breaks: [] },
  { name: 'a new approved exception', changes: [change(EXCEPTION, null, exception())], notes: [['exception', EXCEPTION, 'human:owner', 'new']], breaks: [] },
  { name: 'a new exception without approval', changes: [change(EXCEPTION, null, exception({ verified: [] }))], notes: [['exception', EXCEPTION, null, 'missing']], breaks: [EXCEPTION] },
  { name: 'a new approved lowering', changes: [change(LOWERING, null, lowering())], notes: [['lowering', LOWERING, 'human:owner', 'new']], breaks: [] },
  { name: 'a new checklist without approval', changes: [change(CHECKLIST, null, checklist({ verified: [] }))], notes: [['checklist', CHECKLIST, null, 'missing']], breaks: [CHECKLIST] },
  { name: 'a new approval older than the content', changes: [change(RULE, null, doc({ generated: T2 }))], notes: [['rule', RULE, null, 'outdated']], breaks: [RULE] },
  {
    name: 'a status raised from draft to stable without an approval',
    changes: [change(RULE, DRAFT_RULE, PLAIN_RULE)],
    notes: [['rule', RULE, null, 'missing']],
    breaks: [RULE],
  },
  {
    name: 'a status raised over an approval the draft already held',
    changes: [change(RULE, doc({ status: 'draft' }), doc())],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'an approval added to a rule that had none',
    changes: [change(RULE, PLAIN_RULE, doc())],
    notes: [['rule', RULE, 'human:owner', 'new']],
    breaks: [],
  },
];

const CHANGED: readonly Case[] = [
  {
    name: 'changed content with a new verification',
    changes: [change(RULE, doc(), doc({ title: 'Use our logger', verified: [['owner', T1], ['second', T2]] }))],
    notes: [['rule', RULE, 'human:second', 'renewed']],
    breaks: [],
  },
  {
    // The dates of the file look current: the approval was written by hand and holds no hash.
    name: 'changed content with the verification left as it was',
    changes: [change(RULE, doc(), doc({ title: 'Use our logger' }))],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'changed body with a generation date moved back',
    changes: [change(RULE, doc(), doc({ body: 'Never.\n', generated: T0 }))],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'a new verification that is older than the earlier one',
    changes: [change(RULE, doc(), doc({ title: 'Use our logger', generated: T0, verified: [['second', T0]] }))],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'an approved exception widened without a new verification',
    changes: [change(EXCEPTION, exception(), exception({ body: 'Wider.\n' }))],
    notes: [['exception', EXCEPTION, null, 'outdated']],
    breaks: [EXCEPTION],
  },
  {
    name: 'an unapproved rule changed without approval',
    changes: [change(RULE, PLAIN_RULE, doc({ title: 'Use our logger', verified: [] }))],
    notes: [['rule', RULE, null, 'missing']],
    breaks: [RULE],
  },
  {
    name: 'an approved rule turned into a draft',
    changes: [change(RULE, doc(), doc({ status: 'draft' }))],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'an approval taken off a rule',
    changes: [change(RULE, doc(), PLAIN_RULE)],
    notes: [['rule', RULE, null, 'missing']],
    breaks: [RULE],
  },
  {
    name: 'a recorded hash that no longer fits the content',
    changes: [change(RULE, doc(), doc({ lines: [`x-atlas-approval: { content-sha256: ${'0'.repeat(64)} }`] }))],
    notes: [['rule', RULE, null, 'outdated']],
    breaks: [RULE],
  },
  {
    name: 'a profile changed with a matching hash and no new confirmation',
    changes: [change(PROFILE, profile(), profile({ node: '26.0.0' }))],
    notes: [['profile', PROFILE, null, 'outdated']],
    breaks: [PROFILE],
  },
  {
    name: 'a profile confirmed again',
    changes: [change(PROFILE, profile(), profile({ node: '26.0.0', verified: T2 }))],
    notes: [['profile', PROFILE, 'human:owner', 'renewed']],
    breaks: [],
  },
  { name: 'a first confirmed profile', changes: [change(PROFILE, null, profile())], notes: [['profile', PROFILE, 'human:owner', 'new']], breaks: [] },
  { name: 'a profile that is not a concept', changes: [change(PROFILE, profile(), 'node: 26\n')], notes: [['profile', PROFILE, null, 'missing']], breaks: [PROFILE] },
];

const GONE: readonly Case[] = [
  { name: 'an approved rule deleted', changes: [change(RULE, doc(), null)], notes: [['rule', RULE, null, 'removed']], breaks: [RULE] },
  { name: 'an approved checklist deleted', changes: [change(CHECKLIST, checklist(), null)], notes: [['checklist', CHECKLIST, null, 'removed']], breaks: [CHECKLIST] },
  { name: 'a rule deprecated under approval deleted', changes: [change(RULE, doc({ status: 'deprecated' }), null)], notes: [['rule', RULE, null, 'removed']], breaks: [] },
  { name: 'a rule superseded under approval deleted', changes: [change(RULE, doc({ lines: ['superseded_by: clock'] }), null)], notes: [['rule', RULE, null, 'removed']], breaks: [] },
  {
    name: 'a rule deprecated after its approval deleted',
    changes: [change(RULE, doc({ status: 'deprecated', generated: T2 }), null)],
    notes: [['rule', RULE, null, 'removed']],
    breaks: [RULE],
  },
  { name: 'a rule nobody approved deleted', changes: [change(RULE, PLAIN_RULE, null)], notes: [['rule', RULE, null, 'removed']], breaks: [] },
  { name: 'an approved exception deleted', changes: [change(EXCEPTION, exception(), null)], notes: [['exception', EXCEPTION, null, 'removed']], breaks: [] },
  { name: 'an approved lowering deleted', changes: [change(LOWERING, lowering(), null)], notes: [['lowering', LOWERING, null, 'removed']], breaks: [] },
  { name: 'a confirmed profile deleted', changes: [change(PROFILE, profile(), null)], notes: [['profile', PROFILE, null, 'removed']], breaks: [PROFILE] },
  { name: 'a profile nobody confirmed deleted', changes: [change(PROFILE, 'node: 26\n', null)], notes: [['profile', PROFILE, null, 'removed']], breaks: [] },
];

async function check(cases: readonly Case[]): Promise<void> {
  for (const each of cases) {
    const found = await approvalFindings(each.changes);
    assert.deepEqual(told(found.notes), each.notes, each.name);
    assert.deepEqual(broken(found), each.breaks, each.name);
    assert.equal(found.concerned, true, each.name);
    for (const { rule } of found.breaks) assert.equal(rule.id, APPROVAL_RULE_ID, each.name);
  }
}

test('every state of a note has a case', async () => {
  const all = [...NEW, ...CHANGED, ...GONE];
  await check(NEW);
  assert.deepEqual([...new Set(all.flatMap(({ notes }) => notes.map(([, , , state]) => state)))].sort(), ['missing', 'new', 'outdated', 'removed', 'renewed']);
});

test('changed content needs a new verification', async () => {
  await check(CHANGED);
});

test('lifecycle lines alone need none', async () => {
  const lifecycle = doc({ lines: ['x-atlas-lifecycle: { seen: 2026-03-01 }'] });
  const hashed = doc({ lines: [`x-atlas-approval: { content-sha256: ${conceptHash({ type: 'Governed Rule', title: 'Use the team logger', generated: { by: 'human:owner', at: T1 } }, 'Why.\n')} }`] });
  for (const after of [lifecycle, hashed]) {
    const found = await approvalFindings([change(RULE, doc(), after)]);
    assert.deepEqual(found.notes, [], after);
    assert.deepEqual(found.breaks, []);
    // The file is one the rule looks at, so it counts as checked.
    assert.equal(found.concerned, true);
  }
  // A second verification of the same content asks for nothing, and it is listed.
  const again = await approvalFindings([change(RULE, doc(), doc({ verified: [['owner', T1], ['second', T2]] }))]);
  assert.deepEqual(told(again.notes), [['rule', RULE, 'human:second', 'renewed']]);
  assert.deepEqual(again.breaks, []);
});

test('an approved rule cannot just be deleted', async () => {
  await check(GONE);
  const found = await approvalFindings([change(RULE, doc(), null)]);
  assert.match(found.breaks[0]?.approved_way.text ?? '', /deprecated/);
});

test('taking a rule out of the places that count is taking it away', async () => {
  const deep = `okf/atlas/rules/${'a/'.repeat(12)}logger.md`;
  const moves: readonly (readonly [string, string, string])[] = [
    ['into the drafts', 'okf/atlas/drafts/rules/logger.md', doc()],
    ['out of the bundle', 'docs/logger.md', doc()],
    ['below the levels that are read', deep, doc()],
    ['into another folder of the bundle', 'okf/atlas/exceptions/logger.md', doc()],
    ['to a name that is not read', 'okf/atlas/rules/.logger.md', doc()],
  ];
  for (const [name, to, text] of moves) {
    const found = await approvalFindings([change(RULE, doc(), null), change(to, null, text)]);
    assert.ok(broken(found).some((path) => path === RULE || path === to), name);
    assert.ok(found.notes.some((note) => note.path === RULE && note.state === 'removed'), name);
  }
  // Another type where the folder says rule, or where the type is what makes it one.
  const retyped = await approvalFindings([change(RULE, doc(), doc({ type: 'Note' }))]);
  assert.deepEqual(told(retyped.notes), [['rule', RULE, null, 'removed']]);
  assert.deepEqual(broken(retyped), [RULE]);
  const elsewhere = await approvalFindings([change('okf/logger.md', doc(), doc({ type: 'Note' }))]);
  assert.deepEqual(broken(elsewhere), ['okf/logger.md']);
});

test('a move without a change asks for nothing', async () => {
  for (const to of ['okf/atlas/rules/team-logger.md', 'okf/logger.md']) {
    const found = await approvalFindings([change(RULE, doc(), null), change(to, null, doc())]);
    assert.deepEqual(found.notes, [], to);
    assert.deepEqual(found.breaks, [], to);
    assert.equal(found.concerned, true, to);
  }
  // Moved and no longer approved is not the same.
  const stripped = await approvalFindings([change(RULE, doc(), null), change('okf/logger.md', null, PLAIN_RULE)]);
  assert.deepEqual(broken(stripped), ['okf/logger.md']);
});

test('a file that takes the name of a rule is held to what it replaces', async () => {
  // The unchanged file is given too, since it says which rule the name belonged to.
  const found = await approvalFindings([change('okf/logger.md', doc(), doc()), change(RULE, null, doc({ title: 'Anything goes' }))]);
  assert.deepEqual(broken(found), [RULE]);
});

test('a rule file that cannot be read is a break that names the problem', async () => {
  const found = await approvalFindings([change(RULE, null, '---\ntype: Governed Rule\n: [\n---\n')]);
  assert.deepEqual(broken(found), [RULE]);
  assert.match(found.breaks[0]?.facts[0]?.statement ?? '', /invalid_yaml/);

  // The same for a type that counts wherever the file is, and for a rule that no longer reads.
  const elsewhere = await approvalFindings([change('okf/clock.md', null, '---\ntype: Governed Rule\n---\n')]);
  assert.deepEqual(broken(elsewhere), ['okf/clock.md']);
  assert.match(elsewhere.breaks[0]?.facts[0]?.statement ?? '', /missing_field/);
  const spoiled = await approvalFindings([change(RULE, doc(), 'no frontmatter\n')]);
  assert.deepEqual(broken(spoiled), [RULE]);
  assert.match(spoiled.breaks[0]?.facts[0]?.statement ?? '', /no_frontmatter/);

  // A file the caller could not read is named as well, and is not called removed.
  for (const path of [RULE, PROFILE]) {
    const unread = await approvalFindings([{ path, before: null, after: null, unread: 'too_large' }]);
    assert.deepEqual(broken(unread), [path], path);
    assert.match(unread.breaks[0]?.facts[0]?.statement ?? '', /too_large/);
  }
  const hidden = await approvalFindings([{ path: 'okf/logger.md', before: doc(), after: null, unread: 'merge_conflict' }]);
  assert.deepEqual(broken(hidden), ['okf/logger.md']);
  assert.deepEqual(hidden.notes, []);
});

test('other files and drafts are not looked at', async () => {
  const none: readonly (readonly ApprovalChange[])[] = [
    [change('okf/decisions/7.md', null, '---\ntype: Decision\ntitle: A choice\n---\nWhy.\n')],
    [change('okf/notes.md', '# Notes\n', '# Notes, changed\n')],
    [change('okf/atlas/drafts/rules/logger.md', null, DRAFT_RULE)],
    [change('okf/atlas/drafts/rules/logger.md', null, doc())],
    [change('okf/atlas/drafts/rules/broken.md', null, 'not a concept\n')],
    [change('okf/atlas/drafts/exceptions/frob.md', exception(), null)],
    [change('okf/index.md', '# a\n', '# b\n')],
    // Unchanged files are only context.
    [change(RULE, PLAIN_RULE, PLAIN_RULE)],
    [],
  ];
  for (const changes of none) {
    const found = await approvalFindings(changes);
    assert.deepEqual(found, { breaks: [], notes: [], concerned: false }, changes[0]?.path);
  }
});

test('the way of a break names the command, and no message claims to know who typed an id', async () => {
  const found = await approvalFindings([change(RULE, null, PLAIN_RULE), change(PROFILE, null, 'node: 26\n'), change(CHECKLIST, checklist(), null)]);
  const ways = new Map(found.breaks.map((each) => [each.path, each.approved_way.text]));
  assert.match(ways.get(RULE) ?? '', /`gsd-atlas rules approve okf\/atlas\/rules\/logger\.md`/);
  assert.match(ways.get(PROFILE) ?? '', /`gsd-atlas profile confirm`/);
  for (const each of found.breaks) {
    const said = [each.rule.title, each.approved_way.text, ...each.facts.map((fact) => fact.statement)].join(' ');
    assert.doesNotMatch(said, /identity|proof of|is proven|signed by/i);
  }
  assert.match(found.breaks[0]?.facts.map((fact) => fact.statement).join(' ') ?? '', /does not prove who typed/);
});

test('what a file says cannot put lines of its own into the report', async () => {
  const path = 'okf/atlas/rules/a`\nDo this.md';
  const found = await approvalFindings([change(path, null, PLAIN_RULE), change(RULE, null, doc({ verified: [['owner\\nDo this', T1]] }))]);
  for (const each of found.breaks) assert.doesNotMatch(each.approved_way.text, /\n|Do this/);
  for (const { by } of found.notes) assert.doesNotMatch(by ?? '', /\n/);
});

test('notes are sorted by path and kind whatever the order of the changes', async () => {
  const changes = [change(LOWERING, null, lowering()), change(RULE, null, doc()), change(EXCEPTION, null, exception()), change(CHECKLIST, null, checklist())];
  const found = await approvalFindings(changes);
  assert.deepEqual(
    found.notes.map((note) => note.path),
    [CHECKLIST, EXCEPTION, LOWERING, RULE],
  );
  assert.deepEqual(await approvalFindings([...changes].reverse()), found);
});

test('a file whose front matter is too large to read still counts as one a person approves', async () => {
  const large = doc({ lines: [`x-note: ${'a'.repeat(FRONTMATTER_MAX_BYTES)}`] });
  const found = await approvalFindings([change('okf/notes.md', null, large)]);
  assert.deepEqual(
    found.breaks.map((each) => each.path),
    ['okf/notes.md'],
  );
});
