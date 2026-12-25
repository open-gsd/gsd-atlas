import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import Ajv2020Module from 'ajv/dist/2020.js';

import { runSchemaBuild } from '../../scripts/schema-lib.ts';
import { makeTempDir } from '../test-kit/index.ts';
import * as guide from './index.ts';
import { VERDICT_SCHEMA_ID, VERDICT_SCHEMA_VERSION, verdictJsonSchema, verdictSchema } from './index.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef, Verdict, VerdictBreak } from './index.ts';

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

/**
 * The published schema as it was before a verdict could hold several breaks. It stands for the copy a reader already
 * holds, so it is never brought up to date.
 */
const EARLIER_SCHEMA: Record<string, unknown> = (() => {
  const word = { type: 'string', minLength: 1 };
  const object = (properties: Record<string, unknown>, required: readonly string[]) => ({ type: 'object', properties, required });
  const profile = object(
    { status: { type: 'string', enum: ['unconfirmed', 'confirmed', 'changed'] }, advising_only: { type: 'boolean' } },
    ['status', 'advising_only'],
  );
  const citation = object({ source: word, read_at_version: { type: 'string' }, verified_by: { type: 'string' } }, ['source']);
  const blockOf = (kind: string) =>
    object(
      {
        kind: { type: 'string', const: kind },
        rule: object({ id: word, title: word, source: word }, ['id', 'title', 'source']),
        approved_way: object({ text: word, example: { type: 'string' } }, ['text']),
        facts: { minItems: 1, type: 'array', items: object({ statement: word, citation }, ['statement', 'citation']) },
        profile,
      },
      ['kind', 'rule', 'approved_way', 'facts', 'profile'],
    );
  const proceeding = object(
    { kind: { type: 'string', const: 'proceed' }, context: { type: 'string' }, degraded: { type: 'array', items: word }, profile },
    ['kind', 'profile'],
  );
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://open-gsd.dev/gsd-atlas/verdict.schema.json',
    title: 'Guide verdict',
    $comment: 'schema version 1',
    oneOf: [proceeding, blockOf('redirect'), blockOf('escalate')],
  };
})();

const KINDS = ['proceed', 'redirect', 'escalate'] as const;

/** A second break, of an invented rule about an invented module. */
const other = {
  rule: { id: 'atlas/experimental-api', title: 'No experimental API', source: 'okf/atlas/rules/experimental.md' },
  approved_way: { text: 'Use the stable call.' },
  facts: [{ statement: 'node:widgets#frobnicate has stability 1.1.', citation: { source: 'https://example.test/widgets' } }],
  path: 'src/b.ts',
  key: 'node:widgets#frobnicate',
} as const;

const unchecked = [
  { rule_id: 'atlas/deprecated-api', reason: 'sdk_facts_missing' },
  { rule_id: 'team/no-any', reason: 'linter_not_installed' },
] as const;

/** A verdict of `kind` with its required fields and nothing else. */
const bare = (kind: (typeof KINDS)[number]): Record<string, unknown> => (kind === 'proceed' ? { ...proceed } : { ...block, kind });

/** Both the Zod schema and the committed file say the same about `value`. */
function assertAccepted(value: unknown, label: string): void {
  assert.equal(verdictSchema.safeParse(value).success, true, label);
  assert.equal(published().validate(value), true, label);
}

function assertRefused(value: unknown, label: string): void {
  assert.equal(verdictSchema.safeParse(value).success, false, label);
  assert.equal(published().validate(value), false, label);
}

describe('several breaks in one verdict', () => {
  it('a verdict stored earlier still parses', () => {
    for (const value of [proceed, block, { ...block, kind: 'escalate' }]) {
      const stored = JSON.stringify(value);
      assert.equal(JSON.stringify(verdictSchema.parse(JSON.parse(stored))), stored);
    }
  });

  it('a redirect lists more breaks and says how many were left out', () => {
    const value = { ...block, path: 'src/a.ts', key: 'global#fetch', more_breaks: [other, { ...other, path: 'src/c.ts' }], omitted: 3 };
    assert.deepEqual(verdictSchema.parse(value), value);
    assertAccepted(value, 'two more breaks and three left out');
    for (const omitted of [-1, 1.5, '3']) assertRefused({ ...block, omitted }, `omitted ${String(omitted)}`);
  });

  it('an extra break without its rule, approved way or a fact is refused', () => {
    for (const [label, extra] of [
      ['no rule', without(other, 'rule')],
      ['no approved way', without(other, 'approved_way')],
      ['no facts', without(other, 'facts')],
      ['no fact', { ...other, facts: [] }],
    ] as const) {
      assertRefused({ ...block, more_breaks: [other, extra] }, label);
      assertRefused({ ...block, advice: [extra] }, `advice: ${label}`);
    }
  });

  it('breaks keep the order they were given', () => {
    const rules = ['team/z-last', 'team/a-first', 'team/m-middle'];
    const under = (id: string) => ({ ...other, rule: { ...other.rule, id } });
    // One key under two rules is two entries, and two equal entries stay two.
    const more_breaks = [...rules.map(under), under('team/a-first')];
    const facts = [
      { statement: 'Second in the alphabet.', citation: { source: 'z' } },
      { statement: 'First in the alphabet.', citation: { source: 'a' } },
    ];
    const value = { ...block, facts, more_breaks, advice: more_breaks, unchecked: [...unchecked].reverse() };
    assert.deepEqual(verdictSchema.parse(value), value);
  });
});

describe('unchecked rules and what else a verdict carries', () => {
  it('lists every reason a rule could not be checked, and takes one from a later release', () => {
    assert.deepEqual(
      [...guide.UNCHECKED_REASONS],
      [
        'sdk_facts_missing',
        'typescript_facts_missing',
        'engines_range_missing',
        'catalog_unavailable',
        'language_not_supported',
        'parse_failed',
        'file_too_large',
        'full_lane_only',
        'linter_disabled',
        'linter_not_installed',
        'linter_config_error',
        'linter_config_not_committed',
        'linter_timeout',
        'linter_parse_error',
        'shared_rules_unreadable',
        'user_config_ignored',
        'rule_unreadable',
  'look_unfinished',
      ],
    );
    for (const kind of KINDS) {
      for (const reason of [...guide.UNCHECKED_REASONS, 'a_later_reason']) {
        const value = { ...bare(kind), unchecked: [{ rule_id: 'team/no-any', reason }] };
        assert.deepEqual(verdictSchema.parse(value), value, `${kind} ${reason}`);
        assertAccepted(value, `${kind} ${reason}`);
      }
    }
  });

  it('carries advice, the number of rules decided and changes from elsewhere on every kind', () => {
    for (const kind of KINDS) {
      for (const checked of [0, 6]) {
        const value = { ...bare(kind), advice: [other], checked, elsewhere: [{ path: 'src/x.ts' }, { path: 'src/y.ts' }] };
        assert.deepEqual(verdictSchema.parse(value), value, kind);
        assertAccepted(value, kind);
      }
      for (const checked of [-1, 1.5]) assertRefused({ ...bare(kind), checked }, `${kind}: checked ${String(checked)}`);
    }
  });

  it('says where a draft exception goes and whether the change is already written', () => {
    for (const kind of ['redirect', 'escalate'] as const) {
      const value = { ...block, kind, draft_path: 'okf/atlas/drafts/exceptions/widgets.md', already_written: true };
      assert.deepEqual(verdictSchema.parse(value), value, kind);
      assertAccepted(value, kind);
    }
  });

  it('an escalation says why and what to do', () => {
    for (const because of ['repeated', 'another_way', 'still_open_at_stop']) {
      const escalation = { because, instruction: 'Ask a person.', allow_command: 'gsd-atlas rules allow team/no-any', tried: 2 };
      const value = { ...block, kind: 'escalate', escalation };
      assert.deepEqual(verdictSchema.parse(value), value, because);
      assertAccepted(value, because);
    }
    for (const [label, escalation] of [
      ['no instruction', { because: 'repeated' }],
      ['no reason', { instruction: 'Ask a person.' }],
      ['unknown reason', { because: 'bored', instruction: 'Ask a person.' }],
      ['negative count', { because: 'repeated', instruction: 'Ask a person.', tried: -1 }],
    ] as const) {
      assertRefused({ ...block, kind: 'escalate', escalation }, label);
    }
  });

  it('an empty text in a new text field is refused', () => {
    const fact = block.facts[0];
    const escalation = { because: 'repeated', instruction: 'Ask a person.' };
    const escalate = { ...block, kind: 'escalate' };
    for (const [label, value] of [
      ['rule.verified_by', { ...block, rule: { ...block.rule, verified_by: '' } }],
      ['rule.bundle', { ...block, rule: { ...block.rule, bundle: '' } }],
      ['rule.applies_to', { ...block, rule: { ...block.rule, applies_to: ['node', ''] } }],
      ['citation.read_at', { ...block, facts: [{ ...fact, citation: { ...fact.citation, read_at: '' } }] }],
      ['citation.url', { ...block, facts: [{ ...fact, citation: { ...fact.citation, url: '' } }] }],
      ['path', { ...block, path: '' }],
      ['key', { ...block, key: '' }],
      ['more_breaks.path', { ...block, more_breaks: [{ ...other, path: '' }] }],
      ['advice.key', { ...block, advice: [{ ...other, key: '' }] }],
      ['draft_path', { ...block, draft_path: '' }],
      ['escalation.instruction', { ...escalate, escalation: { ...escalation, instruction: '' } }],
      ['escalation.allow_command', { ...escalate, escalation: { ...escalation, allow_command: '' } }],
      ['unchecked.rule_id', { ...block, unchecked: [{ rule_id: '', reason: 'parse_failed' }] }],
      ['unchecked.reason', { ...block, unchecked: [{ rule_id: 'team/no-any', reason: '' }] }],
      ['elsewhere.path', { ...block, elsewhere: [{ path: '' }] }],
    ] as const) {
      assertRefused(value, label);
    }
  });
});

describe('a fuller rule and citation', () => {
  const full = {
    ...block.rule,
    status: 'stable',
    enforced_as: 'exact_fact',
    applies_to: ['node >=24.16', 'ci'],
    verified_by: 'a reviewer',
    bundle: 'team-rules',
  } as const;

  it('a rule names its status, enforcement and verifier', () => {
    for (const status of ['draft', 'stable', 'deprecated', 'superseded']) {
      for (const enforced_as of ['exact_fact', 'prose_interpreted', 'authored']) {
        const value = { ...block, rule: { ...full, status, enforced_as } };
        assert.deepEqual(verdictSchema.parse(value), value, `${status} ${enforced_as}`);
        assertAccepted(value, `${status} ${enforced_as}`);
      }
    }
    assertRefused({ ...block, rule: { ...full, status: 'final' } }, 'unknown status');
    assertRefused({ ...block, rule: { ...full, enforced_as: 'guess' } }, 'unknown enforcement');
    // A rule with no known verifier or status leaves the field out.
    const parsed = verdictSchema.parse(block);
    assert.ok(parsed.kind === 'redirect');
    assert.equal(JSON.stringify(parsed.rule), JSON.stringify(block.rule));
    assert.deepEqual(Object.keys(parsed.facts[0]?.citation ?? {}), ['source', 'read_at_version', 'verified_by']);
  });

  it('a citation names the date read and a link', () => {
    const fact = block.facts[0];
    const citing = (more: Record<string, unknown>) => ({ ...block, facts: [{ ...fact, citation: { ...fact.citation, ...more } }] });
    const value = citing({ read_at: '2026-12-23', url: 'https://example.test/widgets' });
    assert.deepEqual(verdictSchema.parse(value), value);
    assertAccepted(value, 'date and link');
    for (const read_at of ['yesterday', '2026-13-01', '2026-02-30', '2026-12-23T10:00:00Z']) assertRefused(citing({ read_at }), read_at);
  });

  it('a reader with the earlier schema accepts a new verdict', () => {
    const validate = new Ajv2020({ allErrors: true }).compile(EARLIER_SCHEMA);
    const fact = block.facts[0];
    const added = { advice: [other], unchecked, checked: 4, elsewhere: [{ path: 'src/x.ts' }] };
    const blocked = {
      ...block,
      ...added,
      rule: full,
      facts: [{ ...fact, citation: { ...fact.citation, read_at: '2026-12-23', url: 'https://example.test/widgets' } }],
      path: 'src/a.ts',
      key: 'global#fetch',
      more_breaks: [other],
      omitted: 2,
      already_written: true,
      draft_path: 'okf/atlas/drafts/exceptions/widgets.md',
    };
    const escalation = { because: 'still_open_at_stop', instruction: 'Ask a person.' };
    for (const value of [{ ...proceed, ...added }, blocked, { ...blocked, kind: 'escalate', escalation }]) {
      assert.equal(verdictSchema.safeParse(value).success, true, value.kind);
      assert.equal(validate(value), true, value.kind);
    }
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

  it('cannot express an extra break without its rule, approved way and facts', () => {
    const complete: VerdictBreak = { rule, approved_way, facts };
    // @ts-expect-error a break needs an approved way
    const noWay: VerdictBreak = { rule, facts };
    // @ts-expect-error a break needs facts
    const noFacts: VerdictBreak = { rule, approved_way };

    assert.equal(guide.verdictBreakSchema.safeParse(complete).success, true);
    for (const value of [noWay, noFacts]) assert.equal(guide.verdictBreakSchema.safeParse(value).success, false);
  });
});
