import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CONTEXT_MAX_CHARS, renderSessionContext } from './context.ts';
import type { SessionContext } from './context.ts';

const base: SessionContext = {
  profile: { status: 'confirmed', advising_only: false },
  openFindings: [],
  openChecklist: [],
  intents: ['atlas_how', 'atlas_impact'],
  notBuilt: ['atlas_history', 'atlas_check', 'atlas_plan', 'atlas_review'],
};

test('the context states the profile, the open work and the tool names', () => {
  assert.equal(
    renderSessionContext(base),
    [
      'Atlas session context',
      'Profile: confirmed',
      'Atlas tools: atlas_how, atlas_impact',
      'Not built yet: atlas_history, atlas_check, atlas_plan, atlas_review',
      'Open findings: none',
      'Open checklist items: none',
    ].join('\n'),
  );
});

test('nothing unbuilt leaves the second tool line out', () => {
  assert.doesNotMatch(renderSessionContext({ ...base, notBuilt: [] }), /Not built/);
});

test('an unconfirmed profile says Atlas is advising only', () => {
  const text = renderSessionContext({ ...base, profile: { status: 'unconfirmed', advising_only: true } });
  assert.match(text, /^Profile: unconfirmed - Atlas is advising only$/m);
});

test('a changed profile says the confirmed one still applies', () => {
  const text = renderSessionContext({ ...base, profile: { status: 'changed', advising_only: false } });
  assert.match(text, /^Profile: changed - its inputs differ, and the confirmed profile still applies$/m);
});

test('advising only is said for any status that carries it', () => {
  const text = renderSessionContext({ ...base, profile: { status: 'changed', advising_only: true } });
  assert.match(text, /^Profile: changed - Atlas is advising only$/m);
});

test('a long list of findings leaves the profile and the tool names in place', () => {
  const text = renderSessionContext({ ...base, openFindings: Array.from({ length: 1000 }, () => 'y'.repeat(100)) });
  assert.equal(text.length, CONTEXT_MAX_CHARS);
  assert.match(text, /^Profile: confirmed$/m);
  assert.match(text, /^Atlas tools: atlas_how,/m);
  assert.match(text, /^Not built yet: atlas_history,/m);
});

test('open findings and checklist items are listed', () => {
  const text = renderSessionContext({ ...base, openFindings: ['first finding'], openChecklist: ['one', 'two'] });
  assert.match(text, /^Open findings:\n- first finding$/m);
  assert.match(text, /^Open checklist items:\n- one\n- two$/m);
});

test('an outage note is its own last line', () => {
  const text = renderSessionContext({ ...base, outage: 'Atlas was unreachable 1 time' });
  assert.equal(text.split('\n').at(-1), 'Atlas was unreachable 1 time');
});

test('a huge outage note is cut with a marker', () => {
  const text = renderSessionContext({ ...base, outage: 'x'.repeat(20_000) });
  assert.equal(CONTEXT_MAX_CHARS, 10_000);
  assert.equal(text.length, CONTEXT_MAX_CHARS);
  assert.ok(text.endsWith('x [cut]'));
  assert.match(text, /^Open checklist items: none$/m);
});

test('a cut never splits a surrogate pair', () => {
  for (const pad of ['', 'a']) {
    const text = renderSessionContext({ ...base, outage: pad + '\u{1F600}'.repeat(10_000) });
    assert.ok(text.length <= CONTEXT_MAX_CHARS);
    // With the `u` flag a paired surrogate is one code point, so this finds only a half left on its own.
    assert.doesNotMatch(text, /[\uD800-\uDFFF]/u);
  }
});

const RULES = { unreadable: 2, review: 1, ended: 1, waiting: 3, failed: ['shared'] };

test('rules and the notice are fixed sentences with counts, ahead of the open work', () => {
  assert.deepEqual(renderSessionContext({ ...base, rules: { ...RULES, facts: 'building' }, notice: { enforced: 7 }, openFindings: ['first finding'] }).split('\n').slice(4), [
    'Rules now block edits in this repository: 7 are enforced. `gsd-atlas rules lower <rule>` turns one into advice.',
    'Rules: 2 rule files cannot be read; 1 exception to review; 1 exception that ended; 3 that wait for approval; source failed: shared. `gsd-atlas status` names them.',
    'Node facts: being downloaded. Rules that need them are not checked until they are here.',
    'Open findings:',
    '- first finding',
    'Open checklist items: none',
  ]);
});

test('nothing to say of the rules adds no line', () => {
  assert.equal(renderSessionContext({ ...base, rules: { unreadable: 0, review: 0, ended: 0, waiting: 0, failed: [] } }), renderSessionContext(base));
});

test('facts that are missing or turned off are said', () => {
  const rules = { unreadable: 1, review: 0, ended: 0, waiting: 0, failed: [] };
  assert.match(renderSessionContext({ ...base, rules: { ...rules, facts: 'missing' } }), /^Node facts: missing\. Rules that need them are not checked\.$/m);
  assert.match(renderSessionContext({ ...base, rules: { ...rules, facts: 'off' } }), /^Node facts: download turned off\.$/m);
  assert.match(renderSessionContext({ ...base, rules }), /^Rules: 1 rule file cannot be read\. `gsd-atlas status` names them\.$/m);
});

test('a long list of findings leaves the rules and the notice in place', () => {
  const text = renderSessionContext({ ...base, rules: RULES, notice: { enforced: 1 }, openFindings: Array.from({ length: 1000 }, () => 'y'.repeat(100)) });
  assert.equal(text.length, CONTEXT_MAX_CHARS);
  assert.match(text, /^Rules now block edits in this repository: 1 is enforced\./m);
  assert.match(text, /^Rules: 2 rule files cannot be read;/m);
});
