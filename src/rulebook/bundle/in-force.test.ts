import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConcept } from '../okf/frontmatter.ts';
import { conceptHash, readExceptionConcept, readLoweringConcept, readRuleConcept } from './concepts.ts';
import type { ConceptResult } from './concepts.ts';
import { inForce } from './in-force.ts';

const EARLY = '2026-01-01T00:00:00Z';
const LATE = '2026-02-01T00:00:00Z';

const file = (frontmatter: string, body = ''): string => `---\n${frontmatter}---\n${body}`;

/** An approval written by hand (D-25): the person's verification, and no hash of what they saw. */
const byHand = (frontmatter: string, at = EARLY): string => `${frontmatter}generated: { by: "human:owner-id", at: "${EARLY}" }\nverified:\n  - { by: "human:owner-id", at: "${at}" }\n`;

/** An approval as Atlas writes it: with the hash of the content the person saw. */
function recorded(frontmatter: string, body = '', at = EARLY): string {
  const approved = file(byHand(frontmatter, at), body);
  const concept = parseConcept(approved);
  assert.ok(!('error' in concept));
  return file(`${byHand(frontmatter, at)}x-atlas-approval: { content-sha256: ${conceptHash(concept.frontmatter, concept.body)} }\n`, body);
}

function read<T>(result: ConceptResult<T>): T {
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}

const rule = (source: string) => read(readRuleConcept('logger', source));
const RULE = 'type: Governed Rule\ntitle: Use the project logger\n';
const WEAKER = 'type: Governed Rule\ntitle: Use any logger\n';

const approved = rule(recorded(RULE));
const unapproved = rule(file(RULE));
/** The text changed and the recorded approval did not. */
const changed = rule(recorded(RULE).replace('Use the project logger', 'Use any logger'));

test('an approved rule applies as it is', () => {
  for (const committed of [approved, unapproved, undefined]) {
    assert.deepEqual(inForce({ current: approved, committed }), { version: 'current', concept: approved, pending: false });
  }
});

test('an unapproved change keeps the approved version', () => {
  for (const current of [changed, rule(file(WEAKER)), unapproved, rule(recorded(`${RULE}status: draft\n`))]) {
    assert.deepEqual(inForce({ current, committed: approved }), { version: 'committed', concept: approved, pending: true });
  }
});

test('a deleted rule file stays in force', () => {
  assert.deepEqual(inForce({ current: undefined, committed: approved }), { version: 'committed', concept: approved, pending: true });
});

test('an unreadable rule file stays in force', () => {
  assert.deepEqual(inForce({ current: 'unreadable', committed: approved }), { version: 'committed', concept: approved, pending: true });
});

test('a change with its own approval applies', () => {
  const next = rule(recorded(WEAKER, '', LATE));
  assert.deepEqual(inForce({ current: next, committed: approved }), { version: 'current', concept: next, pending: false });
  const hand = rule(file(byHand(WEAKER, LATE)));
  assert.deepEqual(inForce({ current: hand, committed: rule(file(byHand(RULE))) }), { version: 'current', concept: hand, pending: false });
});

test('a change under an approval written by hand is not approved', () => {
  const committed = rule(file(byHand(RULE)));
  const edited = rule(file(byHand(WEAKER)));
  assert.deepEqual(inForce({ current: edited, committed }), { version: 'committed', concept: committed, pending: true });
});

test('an older approved version does not come back without a new approval', () => {
  const committed = rule(recorded(RULE, '', LATE));
  const older = rule(recorded(WEAKER, '', EARLY));
  assert.deepEqual(inForce({ current: older, committed }), { version: 'committed', concept: committed, pending: true });
});

test('a verification added to the same content applies at once', () => {
  const again = rule(recorded(RULE, '', LATE));
  assert.deepEqual(inForce({ current: again, committed: approved }), { version: 'current', concept: again, pending: false });
});

test('a rule that nobody approved is advice', () => {
  const draft = rule(file(WEAKER));
  for (const committed of [unapproved, undefined]) {
    assert.deepEqual(inForce({ current: draft, committed }), { version: 'none', concept: draft, pending: false });
  }
  for (const current of [undefined, 'unreadable' as const]) {
    assert.deepEqual(inForce({ current, committed: unapproved }), { version: 'none', pending: false });
    assert.deepEqual(inForce({ current, committed: undefined }), { version: 'none', pending: false });
  }
});

test('a shared folder has no committed version', () => {
  assert.deepEqual(inForce({ current: approved }), { version: 'current', concept: approved, pending: false });
  assert.deepEqual(inForce({ current: changed }), { version: 'none', concept: changed, pending: false });
});

test('an unapproved change does not widen an exception or a lowering', () => {
  const exception = (within: string): string => `type: Rule Exception\nx-atlas-exception:\n  rule: logger\n  api: node:widgets\n  in: ${within}\n`;
  const narrow = read(readExceptionConcept('legacy', recorded(exception('src/legacy'), 'Kept for now.\n')));
  const wide = read(readExceptionConcept('legacy', recorded(exception('src/legacy'), 'Kept for now.\n').replace('in: src/legacy', 'in: src')));
  assert.deepEqual(inForce({ current: wide, committed: narrow }), { version: 'committed', concept: narrow, pending: true });

  const lowering = (of: string): string => `type: Rule Lowering\nx-atlas-lowering:\n  rule: ${of}\n`;
  const one = read(readLoweringConcept('deprecated', recorded(lowering('atlas/deprecated-api'), 'Too much.\n')));
  const other = read(readLoweringConcept('deprecated', recorded(lowering('atlas/deprecated-api'), 'Too much.\n').replace('deprecated-api', 'experimental-api')));
  assert.deepEqual(inForce({ current: other, committed: one }), { version: 'committed', concept: one, pending: true });

  const added = read(readExceptionConcept('new', file(exception('src'), 'Allow it all.\n')));
  assert.deepEqual(inForce({ current: added, committed: undefined }), { version: 'none', concept: added, pending: false });
});
