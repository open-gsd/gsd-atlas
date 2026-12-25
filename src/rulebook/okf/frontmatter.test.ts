import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as rulebook from '../index.ts';
import { FRONTMATTER_MAX_BYTES } from './frontmatter.ts';

const BODY = '\n# Notes\n\nA paragraph a person wrote.\n';

function parsed(text: string): { frontmatter: Record<string, unknown>; body: string } {
  assert.equal(typeof rulebook.parseConcept, 'function', 'rulebook exports parseConcept');
  const concept = rulebook.parseConcept(text);
  assert.ok(!('error' in concept), 'the concept parses');
  return concept;
}

test('a concept round trips with its unknown keys, key order and body', () => {
  const text = `---\ntype: Environment Profile\nx-team-note: keep me\nlevels:\n  - ES2022\n---\n${BODY}`;
  const concept = parsed(text);
  assert.deepEqual(concept.frontmatter, { type: 'Environment Profile', 'x-team-note': 'keep me', levels: ['ES2022'] });
  assert.equal(concept.body, BODY);

  const rendered = rulebook.renderConcept(concept.frontmatter, concept.body);
  assert.equal(rendered, text);
});

test('a value shared by two keys is written twice, not as an alias', () => {
  assert.equal(typeof rulebook.renderConcept, 'function', 'rulebook exports renderConcept');
  const chain = ['tsconfig.json'];
  const rendered = rulebook.renderConcept({ type: 'T', one: chain, two: chain }, '');
  assert.doesNotMatch(rendered, /[&*]a\d/);
  assert.deepEqual(parsed(rendered).frontmatter, { type: 'T', one: chain, two: chain });
});

test('text that is not a concept is an error, never a throw', () => {
  assert.equal(typeof rulebook.parseConcept, 'function', 'rulebook exports parseConcept');
  const bomb = `---\na: &a [x, x, x, x, x, x, x, x, x, x]\n${['b', 'c', 'd', 'e'].map((key, i) => `${key}: &${key} [${Array<string>(10).fill(`*${'abcd'[i] ?? ''}`).join(', ')}]`).join('\n')}\n---\n`;
  for (const text of ['', 'no frontmatter\n', '---\ntype: T\n', '---\n: [\n---\n', '---\ntype: T\ntype: U\n---\n', '---\n- a list\n---\n', bomb]) {
    assert.ok('error' in rulebook.parseConcept(text), JSON.stringify(text.slice(0, 40)));
  }
});

test('front matter has a byte limit of its own, which the body does not count toward', () => {
  const at = (bytes: number): string => `type: T\nnote: ${'a'.repeat(bytes - 'type: T\nnote: \n'.length)}\n`;
  const largest = `---\n${at(FRONTMATTER_MAX_BYTES)}---\n${'b'.repeat(100_000)}`;
  assert.equal(parsed(largest).frontmatter['type'], 'T');
  const over = rulebook.parseConcept(`---\n${at(FRONTMATTER_MAX_BYTES + 1)}---\n`);
  assert.equal('error' in over && over.error, 'too_large');
});

test('a human verification is current from the time the concept was generated', () => {
  assert.equal(typeof rulebook.isCurrentHumanVerification, 'function', 'rulebook exports isCurrentHumanVerification');
  const generated = { at: '2026-12-22T12:00:00Z' };
  const current = (verified: unknown): boolean => rulebook.isCurrentHumanVerification({ generated, verified });
  assert.equal(current([{ by: 'human:a', at: '2026-12-22T12:00:00Z' }]), true);
  assert.equal(current([{ by: 'human:a', at: '2026-12-21T12:00:00Z' }, { by: 'human:b', at: '2026-12-23T00:00:00Z' }]), true);
  for (const verified of [undefined, 'human:a', [null], [{ by: 'human:', at: generated.at }], [{ by: 'team:a', at: generated.at }], [{ by: 'human:a', at: '2026-12-22T11:59:59Z' }]]) {
    assert.equal(current(verified), false, JSON.stringify(verified));
  }
  assert.equal(rulebook.isCurrentHumanVerification({ verified: [{ by: 'human:a', at: generated.at }] }), false);
});

test('one verification written as a mapping is current', () => {
  const generated = { at: '2026-12-22T12:00:00.000Z' };
  const current = (verified: unknown): boolean => rulebook.isCurrentHumanVerification({ generated, verified });
  assert.equal(current({ by: 'human:a', at: '2026-12-22T12:00:00.000Z' }), true, 'at the same instant');
  assert.equal(current({ by: 'human:a', at: '2026-12-22T13:00:00+01:00' }), true, 'the same instant in another zone');
  assert.equal(current({ by: 'human:a', at: '2026-12-23T00:00:00Z' }), true, 'after');
  for (const verified of [null, 'human:a', 1, true, {}, { by: 'human:a' }, { by: 'agent:a', at: generated.at }, { by: 'human:a', at: '2026-12-22T11:59:59.999Z' }, { by: 'human:a', at: 'soon' }]) {
    assert.equal(current(verified), false, JSON.stringify(verified));
  }
  assert.equal(rulebook.isCurrentHumanVerification({ generated: { at: 'soon' }, verified: { by: 'human:a', at: generated.at } }), false);
});

test('a repeated key is refused', () => {
  for (const text of ['---\ntype: T\ntype: U\n---\n', '---\ngenerated:\n  at: a\n  at: b\n---\n', '---\nx-team: {a: 1, a: 2}\n---\n']) {
    assert.deepEqual(rulebook.parseConcept(text), { error: 'invalid_yaml' }, JSON.stringify(text));
  }
});

test('an empty file, a file without frontmatter and a file without a body each have one result', () => {
  assert.deepEqual(rulebook.parseConcept(''), { error: 'no_frontmatter' });
  assert.deepEqual(rulebook.parseConcept('# Notes\n'), { error: 'no_frontmatter' });
  assert.equal(parsed('---\ntype: T\n---\n').body, '');
  assert.equal(parsed('---\ntype: T\n---').body, '');
});
