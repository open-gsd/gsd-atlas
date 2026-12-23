/**
 * The Claude Code adapter against hook payloads written by hand from the documented shapes: what reaches the host, and
 * what goes back. Every body it produces is empty or passes the model of Claude Code's output.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import type { Envelope, HostClient, ProfileStatus, Request, Verdict } from '../host-client/index.ts';
import { claudeHookOutputSchema, createClaudeCodeHookHandler, preCompactOutput, sessionStartOutput, toPreToolUseResponse, toTellEvent } from './index.ts';

const fixture = (name: string): string => fs.readFileSync(new URL(`./__fixtures__/claude-code/${name}`, import.meta.url), 'utf8');

const UNCONFIRMED: ProfileStatus = { status: 'unconfirmed', advising_only: true };
const CONFIRMED: ProfileStatus = { status: 'confirmed', advising_only: false };

const answered = (verdict: Verdict): Envelope => ({ schema: 'gsd-atlas.verdict/1', ok: true, data: verdict, diagnostics: [] });

/** A host that answers every Request with `reply`, and records them. */
function fakeHost(reply: () => Envelope | Promise<Envelope>): { readonly client: HostClient; readonly requests: Request[] } {
  const requests: Request[] = [];
  const client: HostClient = {
    handle: async (request) => {
      requests.push(request);
      return reply();
    },
  };
  return { client, requests };
}

const proceeding = (profile: ProfileStatus): ReturnType<typeof fakeHost> => fakeHost(() => answered({ kind: 'proceed', profile }));

const preToolUse = (client: HostClient, body: string): Promise<{ status: number; body: string }> =>
  createClaudeCodeHookHandler(client).handle('claude-code', 'pre-tool-use', body);

/** The parsed body, after the output model has accepted it. */
function accepted(body: string): Record<string, string> {
  assert.notEqual(body, '', 'a body with something to say');
  return claudeHookOutputSchema.parse(JSON.parse(body)).hookSpecificOutput as Record<string, string>;
}

const PRE_TOOL_USE_FIXTURES = ['write', 'edit', 'multiedit', 'subagent', 'unknown-tool'].map((name) => `pre-tool-use-${name}.json`);

/** A block as the Guide would give it once it has rules. */
const block = (kind: 'redirect' | 'escalate'): Verdict => ({
  kind,
  rule: { id: 'demo-1', title: 'Greetings come from one module', source: 'okf/rules/demo.md' },
  approved_way: { text: 'Import the greeting from src/greetings.ts.', example: "import { greeting } from './greetings.ts';" },
  facts: [
    { statement: 'src/greetings.ts exports greeting.', citation: { source: 'src/greetings.ts:1' } },
    { statement: 'Two modules already import it.', citation: { source: 'src/index.ts:2' } },
  ],
  profile: CONFIRMED,
});

const VERDICTS: readonly Verdict[] = [
  { kind: 'proceed', profile: UNCONFIRMED },
  { kind: 'proceed', profile: CONFIRMED },
  { kind: 'proceed', context: 'Atlas session context', degraded: ['no_rules'], profile: { status: 'changed', advising_only: false } },
  block('redirect'),
  block('escalate'),
];

/** The one event a PreToolUse body reaches the host as. */
async function eventFor(body: string): Promise<Record<string, unknown>> {
  const { client, requests } = proceeding(UNCONFIRMED);
  await preToolUse(client, body);
  assert.equal(requests.length, 1);
  return requests[0]?.args as Record<string, unknown>;
}

describe('the Claude Code adapter: PreToolUse', () => {
  it('edit fixture becomes one tell and an accepted body', async () => {
    const { client, requests } = proceeding(UNCONFIRMED);
    const reply = await preToolUse(client, fixture('pre-tool-use-edit.json'));

    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.kind, 'tell');
    assert.equal(requests[0].worktree, '/work/demo');
    const event = requests[0].args as Record<string, unknown>;
    assert.match(String(event['id']), /^e_[0-9a-f]{32}$/);
    assert.deepEqual(
      { ...event, id: '' },
      {
        id: '',
        kind: 'before_action',
        action: 'edit',
        paths: ['src/greet.ts'],
        proposed_content: "export const greeting = 'hello';",
        session: { surface: 'claude-code', session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' },
      },
    );

    assert.equal(reply.status, 200);
    const output = accepted(reply.body);
    assert.equal(output['hookEventName'], 'PreToolUse');
    assert.match(String(output['additionalContext']), /unconfirmed.*advising only/);
    assert.equal(output['permissionDecision'], undefined);
  });

  it('a confirmed proceed verdict with no context gives an empty body', async () => {
    const reply = await preToolUse(proceeding(CONFIRMED).client, fixture('pre-tool-use-edit.json'));
    assert.deepEqual(reply, { status: 200, body: '' });
  });

  it('never allow', async () => {
    for (const profile of [UNCONFIRMED, CONFIRMED]) {
      const reply = await preToolUse(proceeding(profile).client, fixture('pre-tool-use-edit.json'));
      assert.doesNotMatch(reply.body, /"allow"|"decision"/);
    }
  });

  it('Write and MultiEdit carry their action and proposed content', async () => {
    const write = await eventFor(fixture('pre-tool-use-write.json'));
    assert.equal(write['action'], 'write');
    assert.deepEqual(write['paths'], ['src/farewell.ts']);
    assert.equal(write['proposed_content'], "export const farewell = 'bye';\n");

    const multi = await eventFor(fixture('pre-tool-use-multiedit.json'));
    assert.equal(multi['action'], 'edit');
    assert.equal(multi['proposed_content'], 'const first = 2;\nconst last = 4;');
  });

  it('a subagent call has its own event id, and a repeated call has the same one', async () => {
    const subagent = JSON.parse(fixture('pre-tool-use-subagent.json')) as Record<string, unknown>;
    const { agent_id: agentId, ...main } = subagent;
    const first = await eventFor(JSON.stringify(subagent));

    assert.equal((first['session'] as Record<string, unknown>)['agent_id'], agentId);
    assert.equal((await eventFor(JSON.stringify(subagent)))['id'], first['id']);
    assert.notEqual((await eventFor(JSON.stringify(main)))['id'], first['id']);
  });

  it('malformed payload fails open', async () => {
    const { client, requests } = proceeding(UNCONFIRMED);
    let malformed = 0;
    const handler = createClaudeCodeHookHandler(client, { onMalformed: () => void (malformed += 1) });
    const edit = JSON.parse(fixture('pre-tool-use-edit.json')) as Record<string, unknown>;
    const { tool_name: _name, ...unnamed } = edit;
    const bad = [
      fixture('malformed.txt'),
      fixture('pre-tool-use-unknown-tool.json'),
      JSON.stringify(unnamed),
      JSON.stringify({ ...edit, hook_event_name: 'PostToolUse' }),
      JSON.stringify({ ...edit, cwd: 'relative/dir' }),
      JSON.stringify({ ...edit, tool_input: { file_path: '/work/demo' } }),
      '',
      'null',
      '[]',
    ];
    for (const body of bad) assert.deepEqual(await handler.handle('claude-code', 'pre-tool-use', body), { status: 200, body: '' }, body);

    assert.equal(requests.length, 0);
    assert.equal(malformed, bad.length);
    await handler.handle('claude-code', 'pre-tool-use', JSON.stringify(edit));
    assert.equal(malformed, bad.length, 'an edit it can read is not one');
  });

  it('a host that rejects, refuses or answers nonsense fails open', async () => {
    const replies: (() => Envelope | Promise<Envelope>)[] = [
      () => Promise.reject(new Error('connect ECONNREFUSED')),
      () => ({ schema: 'gsd-atlas.error/1', ok: false, data: null, diagnostics: [] }),
      () => ({ schema: 'gsd-atlas.verdict/1', ok: true, data: { kind: 'redirect' }, diagnostics: [] }),
      () => ({ schema: 'gsd-atlas.verdict/1', ok: true, data: null, diagnostics: [] }),
    ];
    for (const reply of replies) {
      const { client, requests } = fakeHost(reply);
      assert.deepEqual(await preToolUse(client, fixture('pre-tool-use-edit.json')), { status: 200, body: '' });
      assert.equal(requests.length, 1);
    }
  });

  it('another surface or event is not answered and never reaches the host', async () => {
    const { client, requests } = proceeding(UNCONFIRMED);
    const handler = createClaudeCodeHookHandler(client);
    for (const [surface, event] of [['codex', 'pre-tool-use'], ['claude-code', 'pre-compact']] as const) {
      assert.deepEqual(await handler.handle(surface, event, fixture('pre-tool-use-edit.json')), { status: 404, body: '' });
    }
    assert.equal(requests.length, 0);
  });

  it('a redirect or escalate verdict denies with the rule, the approved way and each fact', async () => {
    for (const kind of ['redirect', 'escalate'] as const) {
      const { client } = fakeHost(() => answered(block(kind)));
      const output = accepted((await preToolUse(client, fixture('pre-tool-use-edit.json'))).body);
      assert.equal(output['permissionDecision'], 'deny');
      for (const part of [
        'Greetings come from one module',
        'Import the greeting from src/greetings.ts.',
        'src/greetings.ts exports greeting.',
        'Two modules already import it.',
      ]) {
        assert.ok(output['permissionDecisionReason']?.includes(part), `${kind}: ${part}`);
      }
    }
  });

  it('every output passes the Claude Code output model', async () => {
    let bodies = 0;
    for (const name of [...PRE_TOOL_USE_FIXTURES, 'malformed.txt']) {
      for (const verdict of VERDICTS) {
        const { body } = await preToolUse(fakeHost(() => answered(verdict)).client, fixture(name));
        if (body === '') continue;
        accepted(body);
        bodies += 1;
      }
    }
    for (const input of [...VERDICTS, { unreachable: 'connect_failed' }]) {
      const body = sessionStartOutput(input);
      if (body === '') continue;
      accepted(body);
      bodies += 1;
    }
    assert.ok(bodies > 0);
  });
});

/** A session context in the shape the Guide renders it. */
const CONTEXT = [
  'Atlas session context',
  'Profile: unconfirmed - Atlas is advising only',
  'Atlas tools: atlas_how, atlas_impact',
  'Open findings: none',
  'Open checklist items:',
  '- write the migration note',
].join('\n');

const sessionVerdict = (context: string): Verdict => ({ kind: 'proceed', context, degraded: ['no_rules'], profile: UNCONFIRMED });

describe('the Claude Code adapter: SessionStart and PreCompact', () => {
  it('session and compaction payloads become session_start and before_compaction events', () => {
    const startup = toTellEvent('SessionStart', JSON.parse(fixture('session-start-startup.json')));
    const compact = toTellEvent('SessionStart', JSON.parse(fixture('session-start-compact.json')));
    const before = toTellEvent('PreCompact', JSON.parse(fixture('pre-compact-auto.json')));

    assert.equal(startup?.kind, 'session_start');
    assert.equal(compact?.kind, 'session_start');
    assert.equal(before?.kind, 'before_compaction');
    assert.equal(new Set([startup.id, compact.id, before.id]).size, 3);
    assert.equal(toTellEvent('SessionStart', JSON.parse(fixture('session-start-startup.json')))?.id, startup.id);
    assert.deepEqual(startup, {
      id: startup.id,
      kind: 'session_start',
      session: { surface: 'claude-code', session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' },
    });
    assert.equal(toTellEvent('PreCompact', JSON.parse(fixture('session-start-startup.json'))), undefined);
  });

  it('session start output carries the verdict context', () => {
    const output = accepted(sessionStartOutput(sessionVerdict(CONTEXT)));
    assert.deepEqual(output, { hookEventName: 'SessionStart', additionalContext: CONTEXT });
  });

  it('unreachable session start says edits are not blocked', () => {
    const output = accepted(sessionStartOutput({ unreachable: 'connect_failed' }));
    assert.equal(output['hookEventName'], 'SessionStart');
    for (const part of [/unreachable/, /nothing is checked/, /edits are not blocked/, /`gsd-atlas status`/, /connect_failed/]) {
      assert.match(String(output['additionalContext']), part);
    }
  });

  it('the compaction output is plain text with the profile and the open work', () => {
    const text = preCompactOutput(sessionVerdict(CONTEXT));
    assert.equal(text, CONTEXT);
    assert.throws(() => JSON.parse(text) as unknown);
    assert.match(preCompactOutput({ kind: 'proceed', profile: UNCONFIRMED }), /unconfirmed.*advising only/);
  });

  it('unreachable compaction output says Atlas was unreachable', () => {
    const text = preCompactOutput({ unreachable: 'timeout' });
    for (const part of [/Atlas was unreachable/, /nothing is checked/, /edits are not blocked/, /timeout/]) assert.match(text, part);
    assert.throws(() => JSON.parse(text) as unknown);
  });

  it('every session output stays under 10,000 characters and marks the cut', () => {
    // Line breaks lengthen when escaped, and the pair must not be split.
    const long = 'line \u{1F600}\n'.repeat(2_500).padEnd(20_000, 'x');
    const outputs = [
      sessionStartOutput(sessionVerdict(long)),
      sessionStartOutput({ unreachable: long }),
      preCompactOutput(sessionVerdict(long)),
      preCompactOutput({ unreachable: long }),
      toPreToolUseResponse(sessionVerdict(long)),
    ];
    for (const output of outputs) {
      assert.ok(output.length > 9_000 && output.length < 10_000, String(output.length));
      assert.match(output, /\[cut\]/);
      const carried = output.startsWith('{') ? String(accepted(output)['additionalContext']) : output;
      // Under the u flag this matches only the unpaired half of a surrogate pair.
      assert.doesNotMatch(carried, /\p{Surrogate}/u);
    }
    assert.match(String(accepted(outputs[1] ?? '')['additionalContext']), /edits are not blocked/);
    // A pair that would straddle the cut is left out whole.
    const straddling = preCompactOutput(sessionVerdict(`${'x'.repeat(9_992)}\u{1F600}${'x'.repeat(100)}`));
    assert.equal(straddling, `${'x'.repeat(9_992)} [cut]`);
  });
});
