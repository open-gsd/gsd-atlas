/**
 * The verdict records of the alpha parts Phase 4 touched (FOUND-07, plan 04-16; PRD section 11, Proposed). Each is a
 * draft OKF Decision concept under okf/decisions/: a proposal for the Open GSD team, never a decision. These checks do
 * not judge a verdict. They check that every touched part has one record with evidence, and that no record reads as
 * reviewed by a person.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { parseConcept } from '../src/rulebook/index.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'okf', 'decisions');
const PREFIX = 'alpha-verdict-';

const TOUCHED_ALPHA_PARTS = [
  'host',
  'host-client',
  'mcp-shim',
  'cli',
  'bin',
  'query',
  'project-model',
  'command-runner',
  'fact-store',
  'facts',
  'lint',
  'ci-gates',
  'skills',
] as const;

const VERDICTS = ['keep', 'extend', 'evaluate-against-codegraph', 'retire'];
/** A plan summary of this phase, or a file in the repository. */
const NAMES_A_SOURCE = /\b04-\d\d-SUMMARY\.md\b|[\w.-]+\/[\w./-]+\.\w+/;

interface Verdict {
  readonly part: unknown;
  readonly verdict: unknown;
  readonly evidence: unknown;
  readonly open_questions: unknown;
}

interface Record_ {
  readonly text: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;
  readonly verdict: Verdict;
}

const files = (): string[] => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((name) => name.startsWith(PREFIX)) : []);

function record(part: string): Record_ {
  const name = `${PREFIX}${part}.md`;
  assert.ok(files().includes(name), `no record for ${part}: okf/decisions/${name}`);
  const text = fs.readFileSync(path.join(DIR, name), 'utf8');
  const concept = parseConcept(text);
  assert.ok(!('error' in concept), `${name} is not a concept`);
  return { text, frontmatter: concept.frontmatter, body: concept.body, verdict: concept.frontmatter['x-atlas-verdict'] as Verdict };
}

const strings = (value: unknown, label: string): string[] => {
  assert.ok(Array.isArray(value) && value.every((each) => typeof each === 'string' && each.trim() !== ''), `${label} is a list of texts`);
  return value as string[];
};

test('every record file is one of a touched part', () => {
  assert.deepEqual(files().sort(), TOUCHED_ALPHA_PARTS.map((part) => `${PREFIX}${part}.md`).sort());
});

for (const part of TOUCHED_ALPHA_PARTS) {
  test(`${part} has one draft verdict record with evidence`, () => {
    const { text, frontmatter, body, verdict } = record(part);
    assert.equal(frontmatter['type'], 'Decision');
    assert.equal(frontmatter['status'], 'draft');
    assert.equal(typeof frontmatter['title'], 'string');
    const generated = frontmatter['generated'] as { readonly by?: unknown; readonly at?: unknown };
    assert.equal(generated.by, 'gsd-atlas phase 4');
    assert.ok(!Number.isNaN(Date.parse(String(generated.at))), 'generated.at is a time');
    assert.ok(!Object.hasOwn(frontmatter, 'verified'), 'no person has reviewed it yet');
    assert.doesNotMatch(text, /\baccepted\b/i);
    assert.match(body, /the Open GSD team/);
    assert.equal(verdict.part, part);
    assert.ok(VERDICTS.includes(verdict.verdict as string), `verdict ${String(verdict.verdict)}`);
    assert.ok(
      strings(verdict.evidence, 'evidence').some((item) => NAMES_A_SOURCE.test(item)),
      'some evidence names a file or a plan summary',
    );
    strings(verdict.open_questions, 'open_questions');
  });
}

const all = (items: unknown): string => strings(items, 'items').join('\n');

test('the host record covers tenant, which this phase also touched and PRD section 11 groups with host', () => {
  assert.match(all(record('host').verdict.evidence), /src\/tenant\//);
});

test('the lint record asks about the two module entries with no code', () => {
  const asked = all(record('lint').verdict.open_questions);
  assert.match(asked, /`policy`/);
  assert.match(asked, /`sdk`/);
});

test('the query record asks about the policy field of atlas_status', () => {
  assert.match(all(record('query').verdict.open_questions), /`atlas_status`.*`policy`/);
});

test("the ci-gates record cites the last commit that held the scripts and the team's reply", () => {
  const evidence = all(record('ci-gates').verdict.evidence);
  assert.match(evidence, /88539ed505e55241e44456ffd2e97a1fe798b25a/);
  assert.match(evidence, /ok on the decision points\./);
});

test('the agent integration doc describes no enforcement modes', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'AGENT-INTEGRATION.md'), 'utf8');
  assert.doesNotMatch(doc, /advise, enforce|enforcement mode|\benforce \/ strict\b|Modes per repo/i);
});
