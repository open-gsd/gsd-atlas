import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import Ajv2020Module from 'ajv/dist/2020.js';

import { runSchemaBuild } from '../../scripts/schema-lib.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { VERDICT_SCHEMA_ID, VERDICT_SCHEMA_VERSION, verdictJsonSchema, verdictSchema } from './index.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef, Verdict } from './index.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fileName = 'gsd-atlas-verdict.schema.json';
const publishedPath = path.join(root, 'schemas', fileName);

// ajv is a CommonJS package: under nodenext the class sits on `.default` of the default import.
type AjvCtor = new (options: { allErrors: boolean }) => {
  compile(schema: object): ((data: unknown) => boolean) & { errors?: unknown };
};
const Ajv2020 = (Ajv2020Module as unknown as { default: AjvCtor }).default;

/** Read and compile the committed file, never the in-memory schema: the file is what other projects read. */
function published(): { text: string; document: Record<string, unknown>; validate: (data: unknown) => boolean } {
  const text = readFileSync(publishedPath, 'utf8').replace(/\r\n/g, '\n');
  const document = JSON.parse(text) as Record<string, unknown>;
  return { text, document, validate: new Ajv2020({ allErrors: true }).compile(document) };
}

const unconfirmed = { status: 'unconfirmed', advising_only: true } as const;
const proceed = { kind: 'proceed', degraded: ['no_rules', 'profile_unconfirmed'], profile: unconfirmed } as const;

const block = {
  kind: 'redirect',
  rule: { id: 'r1', title: 'Read files through the Source Tree', source: 'okf/decisions/source-tree.md' },
  approved_way: { text: 'Use the confined reader.', example: 'reader.read(path)' },
  facts: [{ statement: 'The path leaves the worktree.', citation: { source: 'src/a.ts:3', read_at_version: '1', verified_by: 'grammar' } }],
  profile: unconfirmed,
} as const;

function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

describe('verdict', () => {
  it('parses a proceed verdict with degraded reasons and a profile status', () => {
    assert.deepEqual(verdictSchema.parse(proceed), proceed);
  });

  it('proceed validates against the published file', () => {
    assert.equal(published().validate(proceed), true);
    assert.equal(published().validate({ kind: 'proceed', context: 'Profile: unconfirmed', profile: unconfirmed }), true);
  });

  it('accepts a redirect and an escalate that carry rule, approved way and facts', () => {
    const { validate } = published();
    for (const kind of ['redirect', 'escalate'] as const) {
      assert.equal(verdictSchema.safeParse({ ...block, kind }).success, true, kind);
      assert.equal(validate({ ...block, kind }), true, kind);
    }
  });

  it('redirect without an approved way is rejected', () => {
    const { validate } = published();
    for (const kind of ['redirect', 'escalate'] as const) {
      for (const bad of [
        without({ ...block, kind }, 'approved_way'),
        without({ ...block, kind }, 'rule'),
        without({ ...block, kind }, 'facts'),
        { ...block, kind, facts: [] },
        without({ ...block, kind }, 'profile'),
      ]) {
        assert.equal(verdictSchema.safeParse(bad).success, false, JSON.stringify(bad));
        assert.equal(validate(bad), false, JSON.stringify(bad));
      }
    }
  });

  it('a later additive field or degraded code does not break a reader of the published file', () => {
    assert.equal(published().validate({ ...proceed, degraded: ['a_later_code'], added_later: true }), true);
  });
});

describe('published verdict schema', () => {
  it('equals the generated schema byte for byte', () => {
    assert.equal(published().text, `${JSON.stringify(verdictJsonSchema(), null, 2)}\n`);
  });

  it('carries its own id and version and names no package', () => {
    const { text, document } = published();
    assert.equal(document.$id, VERDICT_SCHEMA_ID);
    assert.equal(VERDICT_SCHEMA_ID, 'https://open-gsd.dev/gsd-atlas/verdict.schema.json');
    assert.equal(document.$comment, `schema version ${String(VERDICT_SCHEMA_VERSION)}`);
    assert.equal(VERDICT_SCHEMA_VERSION, 1);
    assert.doesNotMatch(text, /\d+\.\d+\.\d+|[\^~]\d|[<>]=?\s*\d+\.\d+/);
    assert.doesNotMatch(text, /@opengsd|gsd-core|warden/i);
  });

  it('schema check passes on the committed tree and names an edited file', () => {
    assert.equal(runSchemaBuild(['--check']).status, 0);
    const tmp = makeTempDir();
    try {
      cpSync(path.join(root, 'schemas'), path.join(tmp.path, 'schemas'), { recursive: true });
      assert.equal(runSchemaBuild(['--check'], { root: tmp.path }).status, 0);
      const copy = path.join(tmp.path, 'schemas', fileName);
      writeFileSync(copy, readFileSync(copy, 'utf8').replace('proceed', 'proceeD'));
      const result = runSchemaBuild(['--check'], { root: tmp.path });
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(fileName), result.stderr);
      assert.ok(!result.stderr.includes('atlas-lang'), result.stderr);
    } finally {
      tmp.cleanup();
    }
  });
});

// Type tests: `npm run typecheck` fails on an unused @ts-expect-error, so each line below must stay a compile error.
describe('the Verdict type', () => {
  const rule: RuleRef = block.rule;
  const approved_way: ApprovedWay = block.approved_way;
  const facts: CitedFact[] = [{ statement: 's', citation: { source: 'src/a.ts' } }];
  const profile: ProfileStatus = unconfirmed;

  it('cannot express a block without its rule, approved way and facts', () => {
    const complete: Verdict[] = [
      { kind: 'redirect', rule, approved_way, facts, profile },
      { kind: 'escalate', rule, approved_way, facts, profile },
    ];
    // @ts-expect-error a redirect needs a rule
    const redirectNoRule: Verdict = { kind: 'redirect', approved_way, facts, profile };
    // @ts-expect-error a redirect needs an approved way
    const redirectNoWay: Verdict = { kind: 'redirect', rule, facts, profile };
    // @ts-expect-error a redirect needs facts
    const redirectNoFacts: Verdict = { kind: 'redirect', rule, approved_way, profile };
    // @ts-expect-error an escalate needs a rule
    const escalateNoRule: Verdict = { kind: 'escalate', approved_way, facts, profile };
    // @ts-expect-error an escalate needs an approved way
    const escalateNoWay: Verdict = { kind: 'escalate', rule, facts, profile };
    // @ts-expect-error an escalate needs facts
    const escalateNoFacts: Verdict = { kind: 'escalate', rule, approved_way, profile };

    const incomplete = [redirectNoRule, redirectNoWay, redirectNoFacts, escalateNoRule, escalateNoWay, escalateNoFacts];
    for (const value of complete) assert.equal(verdictSchema.safeParse(value).success, true);
    for (const value of incomplete) assert.equal(verdictSchema.safeParse(value).success, false);
  });
});
