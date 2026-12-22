import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import Ajv2020Module from 'ajv/dist/2020.js';

import { runSchemaBuild } from '../../scripts/schema-lib.ts';
import * as adapterSeam from '../host-client/index.ts';
import { INTENTS as SEAM_INTENTS, eventId as seamEventId, verdictSchema as seamVerdictSchema } from '../host-client/index.ts';
import { TOOL_NAMES } from '../query/tools.ts';
import { makeTempDir } from '../test-kit/index.ts';
import {
  ACTIONS,
  EVENT_KINDS,
  GUIDE_SCHEMA_ID,
  GUIDE_SCHEMA_VERSION,
  INTENTS,
  INTENT_TOOL_NAMES,
  TELL_TOOL_NAME,
  askRequestSchema,
  eventId,
  guideJsonSchema,
  tellEventSchema,
  verdictSchema,
} from './index.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fileName = 'gsd-atlas-guide.schema.json';
const publishedPath = path.join(root, 'schemas', fileName);

// ajv is a CommonJS package: under nodenext the class sits on `.default` of the default import.
type AjvCtor = new (options: { allErrors: boolean }) => {
  compile(schema: object): ((data: unknown) => boolean) & { errors?: unknown };
};
const Ajv2020 = (Ajv2020Module as unknown as { default: AjvCtor }).default;

const session = { surface: 'claude-code', session_id: 's1', caller: 'agent', worktree: '/work/demo' } as const;

/** One valid event of each kind. */
function eventOf(kind: string): Record<string, unknown> {
  const base = { id: 'e_1', kind, session };
  return kind === 'before_action' || kind === 'after_action' ? { ...base, action: 'edit', paths: ['src/a.ts'] } : base;
}

const badEvents: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['before_action without an action', { id: 'e_1', kind: 'before_action', session }],
  ['after_action without an action', { id: 'e_1', kind: 'after_action', session }],
  ['unknown kind', { id: 'e_1', kind: 'rewind', session }],
  ['unknown action', { id: 'e_1', kind: 'before_action', action: 'delete', session }],
  ['unknown key', { ...eventOf('stop'), extra: 1 }],
  ['unknown session key', { ...eventOf('stop'), session: { ...session, extra: 1 } }],
  ['session without a worktree', { ...eventOf('stop'), session: { surface: 'cli', session_id: 's1', caller: 'person' } }],
  ['unknown caller', { ...eventOf('stop'), session: { ...session, caller: 'host' } }],
  ['empty id', { ...eventOf('stop'), id: '' }],
];

const badRequests: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['unknown intent', { intent: 'guess' }],
  ['no intent', { question: 'how?' }],
  ['negative budget', { intent: 'how', budget_tokens: -1 }],
  ['fractional budget', { intent: 'how', budget_tokens: 1.5 }],
  ['unknown key', { intent: 'how', extra: 1 }],
];

const fullRequest = {
  intent: 'how',
  question: 'How are files read here?',
  paths: ['src/a.ts'],
  symbols: ['read'],
  budget_tokens: 500,
  cursor: 'c1',
  worktree: '/work/demo',
  session,
} as const;

describe('intents and event kinds', () => {
  it('lists the six intents, seven actions and nine event kinds in order', () => {
    assert.deepEqual([...INTENTS], ['how', 'impact', 'history', 'check', 'plan', 'review']);
    assert.deepEqual([...ACTIONS], ['edit', 'write', 'search', 'command', 'commit', 'push', 'pull_request']);
    assert.deepEqual(
      [...EVENT_KINDS],
      ['session_start', 'session_end', 'before_compaction', 'stop', 'before_action', 'after_action', 'grilling_answer', 'decision', 'external_event'],
    );
  });

  it('names one tool per intent and one for tell, none taken by an alpha tool', () => {
    assert.deepEqual([...INTENT_TOOL_NAMES], ['atlas_how', 'atlas_impact', 'atlas_history', 'atlas_check', 'atlas_plan', 'atlas_review']);
    assert.equal(TELL_TOOL_NAME, 'atlas_tell');
    for (const name of [...INTENT_TOOL_NAMES, TELL_TOOL_NAME]) assert.ok(!(TOOL_NAMES as readonly string[]).includes(name), name);
  });
});

describe('askRequestSchema and tellEventSchema', () => {
  it('accepts an intent alone and a request with every field', () => {
    for (const intent of INTENTS) assert.equal(askRequestSchema.safeParse({ intent }).success, true, intent);
    assert.deepEqual(askRequestSchema.parse(fullRequest), fullRequest);
  });

  it('refuses a request outside the schema', () => {
    for (const [label, bad] of badRequests) assert.equal(askRequestSchema.safeParse(bad).success, false, label);
  });

  it('accepts one event of every kind', () => {
    for (const kind of EVENT_KINDS) assert.deepEqual(tellEventSchema.parse(eventOf(kind)), eventOf(kind), kind);
    const full = { ...eventOf('before_action'), proposed_content: 'x', payload: { tool: 'Edit' }, session: { ...session, agent_id: 'a1' } };
    assert.deepEqual(tellEventSchema.parse(full), full);
  });

  it('refuses an event outside the schema', () => {
    for (const [label, bad] of badEvents) assert.equal(tellEventSchema.safeParse(bad).success, false, label);
  });
});

describe('eventId', () => {
  const parts = { surface: 'claude-code', sessionId: 's1', agentId: 'a1', eventName: 'PreToolUse', toolUseId: 't1' } as const;

  it('is deterministic and has the e_ form', () => {
    assert.equal(eventId(parts), eventId({ ...parts }));
    assert.match(eventId(parts), /^e_[0-9a-f]{32}$/);
  });

  it('hashes only the named parts, with absent ones left out', () => {
    const canonical = '{"surface":"claude-code","session_id":"s1","event_name":"SessionStart","source":"startup"}';
    const expected = `e_${createHash('sha256').update(canonical).digest('hex').slice(0, 32)}`;
    const startup = { surface: 'claude-code', sessionId: 's1', eventName: 'SessionStart', source: 'startup' };
    assert.equal(eventId(startup), expected);
    assert.equal(eventId({ ...startup, agentId: '', toolUseId: '', payloadSha256: '' }), expected);
  });

  it('changes when any part changes', () => {
    const changed = [
      { ...parts, surface: 'codex' },
      { ...parts, sessionId: 's2' },
      { ...parts, agentId: 'a2' },
      { surface: parts.surface, sessionId: parts.sessionId, eventName: parts.eventName, toolUseId: parts.toolUseId },
      { ...parts, eventName: 'PostToolUse' },
      { ...parts, toolUseId: 't2' },
    ];
    const ids = new Set([eventId(parts), ...changed.map((c) => eventId(c))]);
    assert.equal(ids.size, changed.length + 1);
  });

  it('uses the source and the payload hash only when there is no tool-use id', () => {
    assert.equal(eventId({ ...parts, source: 'startup', payloadSha256: 'aa' }), eventId(parts));
    const bare = { surface: 'claude-code', sessionId: 's1', eventName: 'PreCompact', source: 'auto', payloadSha256: 'aa' };
    const ids = new Set([eventId(bare), eventId({ ...bare, source: 'manual' }), eventId({ ...bare, payloadSha256: 'bb' }), eventId({ ...bare, toolUseId: 't1' })]);
    assert.equal(ids.size, 4);
  });
});

describe('published guide schema', () => {
  const text = (): string => readFileSync(publishedPath, 'utf8').replace(/\r\n/g, '\n');

  it('equals the generated schema and names every intent and event kind', () => {
    assert.equal(text(), `${JSON.stringify(guideJsonSchema(), null, 2)}\n`);
    const document = JSON.parse(text()) as Record<string, unknown>;
    assert.equal(document.$id, GUIDE_SCHEMA_ID);
    assert.equal(document.$comment, `schema version ${String(GUIDE_SCHEMA_VERSION)}`);
    for (const value of [...INTENTS, ...ACTIONS, ...EVENT_KINDS]) assert.ok(text().includes(`"${value}"`), value);
  });

  it('accepts and refuses what the zod schemas do', () => {
    const validate = new Ajv2020({ allErrors: true }).compile(JSON.parse(text()) as object);
    assert.equal(validate(fullRequest), true);
    for (const kind of EVENT_KINDS) assert.equal(validate(eventOf(kind)), true, kind);
    for (const [label, bad] of [...badEvents, ...badRequests]) assert.equal(validate(bad), false, label);
  });

  it('is covered by the schema check', () => {
    const tmp = makeTempDir();
    try {
      cpSync(path.join(root, 'schemas'), path.join(tmp.path, 'schemas'), { recursive: true });
      const copy = path.join(tmp.path, 'schemas', fileName);
      writeFileSync(copy, readFileSync(copy, 'utf8').replace('external_event', 'external_evenT'));
      const result = runSchemaBuild(['--check'], { root: tmp.path });
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(fileName), result.stderr);
    } finally {
      tmp.cleanup();
    }
  });
});

describe('the adapter seam', () => {
  it('re-exports the Guide contract through host-client', () => {
    assert.equal(SEAM_INTENTS, INTENTS);
    assert.equal(seamEventId, eventId);
    assert.equal(seamVerdictSchema, verdictSchema);
    assert.equal(adapterSeam.tellEventSchema, tellEventSchema);
    assert.equal(adapterSeam.askRequestSchema, askRequestSchema);
    assert.equal(adapterSeam.GUIDE_SCHEMA_ID, GUIDE_SCHEMA_ID);
  });
});
