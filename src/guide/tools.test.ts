/**
 * The Guide's tool table: one tool per intent plus tell, generated from the schema (GUIDE-01; ADR 31 decision 11,
 * Proposed). MCP and the CLI register from it, so these cases are what keeps either surface from drifting.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { z } from 'zod';

import { PROTOCOL_VERSION } from '../facts/index.ts';
import { ASK_KIND, TELL_KIND } from '../host/index.ts';
import { ACTIONS, BUILT_INTENTS, EVENT_KINDS, INTENTS, INTENT_TOOL_NAMES, TELL_TOOL_NAME, askRequestSchema, tellEventSchema } from './schema.ts';
import { GUIDE_TOOLS, buildGuideRequest } from './tools.ts';
import { verdictSchema } from './verdict.ts';

const jsonOf = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' });

const session = { surface: 'mcp', session_id: 's', caller: 'agent', worktree: '/r' } as const;

describe('GUIDE_TOOLS', () => {
  it('has one tool per intent in the schema, then tell', () => {
    assert.deepEqual(
      GUIDE_TOOLS.map((tool) => tool.name),
      [...INTENT_TOOL_NAMES, TELL_TOOL_NAME],
    );
    assert.deepEqual(
      GUIDE_TOOLS.map((tool) => tool.intent),
      [...INTENTS, 'tell'],
    );
  });

  it('intents, event kinds, actions and verdict words are the written list', () => {
    assert.deepEqual(INTENTS, ['how', 'impact', 'history', 'check', 'plan', 'review']);
    assert.deepEqual(EVENT_KINDS, [
      'session_start',
      'session_end',
      'before_compaction',
      'stop',
      'before_action',
      'after_action',
      'grilling_answer',
      'decision',
      'external_event',
    ]);
    assert.deepEqual(ACTIONS, ['edit', 'write', 'search', 'command', 'commit', 'push', 'pull_request']);
    assert.deepEqual(
      verdictSchema.options.map((option) => option.shape.kind.value),
      ['proceed', 'redirect', 'escalate'],
    );
  });

  it('takes its input schemas from the Guide schema, with the intent fixed by the tool name', () => {
    const asked = jsonOf(askRequestSchema.omit({ intent: true }));
    for (const tool of GUIDE_TOOLS) if (tool.intent !== 'tell') assert.deepEqual(jsonOf(tool.inputSchema), asked, tool.name);
    const how = GUIDE_TOOLS[0];
    assert.equal(how?.inputSchema.safeParse({ symbols: ['x'] }).success, true);
    assert.equal(how.inputSchema.safeParse({ intent: 'impact' }).success, false, 'the intent is not an argument');
    assert.equal(how.inputSchema.safeParse({ nonsense: 1 }).success, false, 'unknown arguments are refused');
  });

  it('takes for tell one plain object with the fields of an event, the action optional for every kind', () => {
    const tell = GUIDE_TOOLS.find((tool) => tool.intent === 'tell')?.inputSchema;
    assert.ok(tell !== undefined);
    interface ObjectJson {
      readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
      readonly required: readonly string[];
    }
    const published = jsonOf(tell) as ObjectJson;
    const [actions, others] = (jsonOf(tellEventSchema) as { readonly oneOf: readonly [ObjectJson, ObjectJson] }).oneOf;
    assert.deepEqual(Object.keys(published.properties).sort(), Object.keys(actions.properties).sort());
    assert.deepEqual([...published.required].sort(), [...others.required].sort());
    assert.deepEqual(published.properties.kind?.enum, EVENT_KINDS);
    assert.deepEqual(published.properties.action?.enum, ACTIONS);
    // Everything an event may be, the tool takes; what it takes beyond that, the host refuses.
    for (const kind of EVENT_KINDS) assert.equal(tell.safeParse({ id: 'e1', kind, action: 'edit', session }).success, true, kind);
    assert.equal(tell.safeParse({ id: 'e1', kind: 'stop', session, nonsense: 1 }).success, false, 'unknown arguments are refused');
  });

  it('marks every question read-only and tell not, because tell is recorded', () => {
    for (const tool of GUIDE_TOOLS) assert.equal(tool.readOnlyHint, tool.name !== TELL_TOOL_NAME, tool.name);
  });

  it('says what check compares and that it can run the project’s ESLint, and calls only the unbuilt intents so', () => {
    const about = Object.fromEntries(GUIDE_TOOLS.map((tool) => [tool.intent, tool.description]));
    assert.match(about.check ?? '', /compares the working tree with the last commit/);
    assert.match(about.check ?? '', /With `base`, it compares the working tree with the merge base of `base` and `HEAD`/);
    assert.match(about.check ?? '', /can run the ESLint of the project/);
    for (const built of ['how', 'impact', 'check']) assert.doesNotMatch(about[built] ?? '', /does not have this tool/, built);
    for (const unbuilt of ['history', 'plan', 'review']) assert.match(about[unbuilt] ?? '', /does not have this tool yet/, unbuilt);
  });

  it('promises rules, the approved way and facts only for a tool that Atlas has', () => {
    const built: readonly string[] = BUILT_INTENTS;
    for (const tool of GUIDE_TOOLS.filter((each) => each.intent !== 'tell')) {
      assert.match(tool.description, /status of the environment profile/, tool.name);
      // `atlas_impact` is built and fills none of the three, so no case holds its words either way.
      if (tool.intent === 'how' || tool.intent === 'check') assert.match(tool.description, /the rules that apply, the approved way, the facts/, tool.name);
      else if (!built.includes(tool.intent)) assert.doesNotMatch(tool.description, /rules that apply|approved way|the facts/, tool.name);
    }
  });

  it('keeps every description fixed, non-empty text that says repository text is data', () => {
    for (const tool of GUIDE_TOOLS) {
      assert.ok(tool.title !== '' && tool.description !== '', tool.name);
      if (tool.intent !== 'tell') assert.match(tool.description, /untrusted_text/, tool.name);
    }
  });
});

describe('buildGuideRequest', () => {
  it('turns an intent tool into an ask request with that intent, which the input cannot override', () => {
    assert.deepEqual(buildGuideRequest('atlas_how', { symbols: ['x'], worktree: '/r', intent: 'impact' }), {
      protocol: PROTOCOL_VERSION,
      kind: ASK_KIND,
      args: { symbols: ['x'], worktree: '/r', intent: 'how' },
    });
  });

  it('turns atlas_tell into a tell request whose arguments are the event', () => {
    const event = { id: 'e1', kind: 'decision', session };
    assert.deepEqual(buildGuideRequest(TELL_TOOL_NAME, event), { protocol: PROTOCOL_VERSION, kind: TELL_KIND, args: event });
  });
});
