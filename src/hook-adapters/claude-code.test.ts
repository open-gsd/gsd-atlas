/**
 * The Claude Code adapter against hook payloads written by hand from the documented shapes: what reaches the host, and
 * what goes back. Every body it produces is empty or passes the model of Claude Code's output.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import type { Envelope, HostClient, ProfileStatus, Request, TellEvent, Verdict } from '../host-client/index.ts';
import {
  claudeHookOutputSchema,
  claudeStopOutputSchema,
  createClaudeCodeHookHandler,
  preCompactOutput,
  sessionStartOutput,
  toPreToolUseResponse,
  toTellEvent,
} from './index.ts';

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

const PRE_TOOL_USE_FIXTURES = ['write', 'edit', 'multiedit', 'subagent', 'unknown-tool', 'xcode-write', 'xcode-update'].map((name) => `pre-tool-use-${name}.json`);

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
        changes: [
          {
            path: 'src/greet.ts',
            operation: 'edit',
            edits: [{ old_text: "export const greeting = 'hi';", new_text: "export const greeting = 'hello';", replace_all: false }],
          },
        ],
        session: { surface: 'claude-code', session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' },
      },
    );

    assert.equal(reply.status, 200);
    const output = accepted(reply.body);
    assert.equal(output['hookEventName'], 'PreToolUse');
    assert.match(String(output['additionalContext']), /unconfirmed\. Atlas only recommends/);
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

  it('a Write carries its proposed content and a MultiEdit its edits', async () => {
    const write = await eventFor(fixture('pre-tool-use-write.json'));
    assert.equal(write['action'], 'write');
    assert.deepEqual(write['paths'], ['src/farewell.ts']);
    assert.equal(write['proposed_content'], "export const farewell = 'bye';\n");

    const multi = await eventFor(fixture('pre-tool-use-multiedit.json'));
    assert.equal(multi['action'], 'edit');
    assert.equal(multi['proposed_content'], undefined);
    assert.equal(write['changes'], undefined);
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

  it('another surface is not answered and never reaches the host', async () => {
    const { client, requests } = proceeding(UNCONFIRMED);
    const reply = await createClaudeCodeHookHandler(client).handle('codex', 'pre-tool-use', fixture('pre-tool-use-edit.json'));
    assert.deepEqual(reply, { status: 404, body: '' });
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

  it('an escalation denies with the instruction first and the allow command last', async () => {
    const command = "gsd-atlas rules allow demo-1 'greetings'";
    const escalated = { ...block('escalate'), escalation: { because: 'repeated' as const, instruction: 'Stop this change.', allow_command: command } };
    const output = accepted((await preToolUse(fakeHost(() => answered(escalated)).client, fixture('pre-tool-use-edit.json'))).body);
    const reason = String(output['permissionDecisionReason']);
    assert.ok(reason.startsWith('Stop this change.\nApproved way:'), reason);
    assert.ok(reason.endsWith(`\n${command}`), reason);
  });

  it('a long block stays under the limit after escaping and keeps whole breaks', () => {
    // Every quote and line break is two characters once escaped.
    const { kind: _kind, profile: _profile, ...one } = block('redirect') as Extract<Verdict, { kind: 'redirect' }>;
    const quoted = { ...one, facts: [{ statement: '"'.repeat(1_500), citation: { source: 'src/greetings.ts:1' } }] };
    const long: Verdict = { ...quoted, kind: 'redirect', more_breaks: Array.from({ length: 20 }, () => quoted), profile: CONFIRMED };

    for (const body of [toPreToolUseResponse(long), sessionStartOutput(long)]) {
      assert.ok(body.length < 10_000, String(body.length));
      const carried = Object.values(accepted(body)).find((value) => value.includes('Atlas stopped this change.')) ?? '';
      assert.match(carried, /Atlas does not show \d+ more breaks\. To see them, run `gsd-atlas ask check`\./);
      assert.doesNotMatch(carried, /\[cut\]/);
    }
    const compaction = preCompactOutput(long);
    assert.ok(compaction.length <= 9_000, String(compaction.length));
    assert.match(compaction, /Atlas does not show \d+ more breaks/);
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

/** The event of a tool call with these arguments, made in the fixtures' directory. */
function called(tool_name: string, tool_input: Record<string, unknown>): TellEvent | undefined {
  const base = JSON.parse(fixture('pre-tool-use-edit.json')) as Record<string, unknown>;
  return toTellEvent('PreToolUse', { ...base, tool_name, tool_input });
}

/** What an event says it does, without its id and session. */
function described(event: TellEvent | undefined): Record<string, unknown> {
  assert.ok(event !== undefined, 'an event');
  const { id: _id, session: _session, kind, ...rest } = event;
  assert.equal(kind, 'before_action');
  return rest;
}

const FILE = 'src/greet.ts';
const edit = (old_text: string, new_text: string): Record<string, string> => ({ old_string: old_text, new_string: new_text });
const edited = (...edits: readonly Record<string, unknown>[]): Record<string, unknown> => ({
  action: 'edit',
  paths: [FILE],
  changes: [{ path: FILE, operation: 'edit', edits }],
});

describe('the Claude Code adapter: what an edit changes', () => {
  it('an Edit carries its old and new text', () => {
    const file_path = `/work/demo/${FILE}`;
    assert.deepEqual(described(called('Edit', { file_path, ...edit('a', 'b'), replace_all: true })), edited({ old_text: 'a', new_text: 'b', replace_all: true }));
    // An empty new text deletes, and a call that does not name the flag replaces one place.
    assert.deepEqual(described(called('Edit', { file_path, ...edit('a', '') })), edited({ old_text: 'a', new_text: '' }));
  });

  it('a MultiEdit carries its edits in order', () => {
    assert.deepEqual(
      described(toTellEvent('PreToolUse', JSON.parse(fixture('pre-tool-use-multiedit.json')))),
      edited({ old_text: 'const first = 1;', new_text: 'const first = 2;' }, { old_text: 'const last = 3;', new_text: 'const last = 4;' }),
    );
  });

  it('an edit that lacks its old text carries no changes', () => {
    const file_path = FILE;
    const unread = { action: 'edit', paths: [FILE] };
    for (const [tool, input] of [
      ['Edit', { file_path, new_string: 'b' }],
      ['Edit', { file_path, old_string: 'a' }],
      ['MultiEdit', { file_path, edits: [edit('a', 'b'), { new_string: 'd' }] }],
      ['MultiEdit', { file_path, edits: [edit('a', 'b'), edit('', 'd')] }],
      ['MultiEdit', { file_path, edits: [] }],
      ['MultiEdit', { file_path, edits: 'all of them' }],
      ['mcp__xcode__XcodeUpdate', { filePath: FILE }],
    ] as const) {
      assert.deepEqual(described(called(tool, input)), unread, `${tool} ${JSON.stringify(input)}`);
    }
  });

  it('an empty old text creates the file, so it is sent as a write', () => {
    const made = { action: 'write', paths: [FILE], proposed_content: 'a\n' };
    assert.deepEqual(described(called('Edit', { file_path: FILE, ...edit('', 'a\n') })), made);
    assert.deepEqual(described(called('MultiEdit', { file_path: FILE, edits: [edit('', 'a\n')] })), made);
    assert.deepEqual(described(called('MultiEdit', { file_path: FILE, edits: [edit('', 'a\n'), edit('a', 'b')] })), {
      action: 'write',
      paths: [FILE],
      changes: [
        { path: FILE, operation: 'write', content: 'a\n' },
        { path: FILE, operation: 'edit', edits: [{ old_text: 'a', new_text: 'b' }] },
      ],
    });
  });

  it('an Xcode write is an edit', () => {
    assert.deepEqual(described(toTellEvent('PreToolUse', JSON.parse(fixture('pre-tool-use-xcode-write.json')))), {
      action: 'write',
      paths: ['src/farewell.ts'],
      proposed_content: "export const farewell = 'bye';\n",
    });
    assert.deepEqual(
      described(toTellEvent('PreToolUse', JSON.parse(fixture('pre-tool-use-xcode-update.json')))),
      edited({ old_text: "export const greeting = 'hi';", new_text: "export const greeting = 'hello';", replace_all: true }),
    );
    for (const name of ['file_path', 'filePath', 'path']) {
      assert.deepEqual(described(called('mcp__xcode__XcodeWrite', { [name]: FILE, content: 'x' })), { action: 'write', paths: [FILE], proposed_content: 'x' });
      assert.deepEqual(described(called('mcp__xcode__XcodeUpdate', { [name]: FILE, ...edit('a', 'b'), replace_all: false })), edited({ old_text: 'a', new_text: 'b', replace_all: false }));
      assert.deepEqual(described(called('mcp__xcode__XcodeUpdate', { [name]: FILE, oldString: 'a', newString: 'b' })), edited({ old_text: 'a', new_text: 'b' }));
    }
  });

  it('an Xcode move and remove are a move and a delete', () => {
    const to = 'src/hello.ts';
    for (const input of [{ sourcePath: FILE, destinationPath: to }, { source_path: FILE, destination_path: to }, { path: FILE, destination: to }]) {
      assert.deepEqual(described(called('mcp__xcode__XcodeMV', input)), {
        action: 'edit',
        paths: [FILE, to],
        changes: [{ path: FILE, operation: 'move', to }],
      });
    }
    assert.deepEqual(described(called('mcp__xcode__XcodeRM', { path: FILE })), { action: 'edit', paths: [FILE], changes: [{ path: FILE, operation: 'delete' }] });
  });

  it('an Xcode payload without a path gives no event and counts as malformed', async () => {
    const { client, requests } = proceeding(UNCONFIRMED);
    let malformed = 0;
    const handler = createClaudeCodeHookHandler(client, { onMalformed: () => void (malformed += 1) });
    const base = JSON.parse(fixture('pre-tool-use-xcode-write.json')) as Record<string, unknown>;
    const bad = [
      { ...base, tool_input: { content: 'x' } },
      { ...base, tool_input: { filePath: '', content: 'x' } },
      { ...base, tool_input: { filePath: 7, content: 'x' } },
      { ...base, tool_name: 'mcp__xcode__XcodeMV', tool_input: { sourcePath: FILE } },
      { ...base, tool_name: 'mcp__xcode__XcodeMV', tool_input: { destinationPath: FILE } },
      { ...base, tool_name: 'mcp__xcode__XcodeRM', tool_input: {} },
    ];
    for (const body of bad) assert.deepEqual(await handler.handle('claude-code', 'pre-tool-use', JSON.stringify(body)), { status: 200, body: '' });
    assert.deepEqual([requests.length, malformed], [0, bad.length]);
  });

  it('a read, a search and an unknown tool give no event', () => {
    for (const tool of ['Read', 'Grep', 'mcp__xcode__XcodeRead', 'mcp__xcode__XcodeWriteAll', 'XcodeWrite', 'mcp__XcodeWrite']) {
      assert.equal(called(tool, { file_path: FILE, filePath: FILE, content: 'x' }), undefined, tool);
    }
  });
});

/** A session context in the shape the Guide renders it. */
const CONTEXT = [
  'Atlas session context',
  'Profile: unconfirmed. Atlas only recommends.',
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
    for (const part of [/does not give an answer/, /does not check changes/, /stops no edit/, /`gsd-atlas status`/, /connect_failed/]) {
      assert.match(String(output['additionalContext']), part);
    }
  });

  it('the compaction output is plain text with the profile and the open work', () => {
    const text = preCompactOutput(sessionVerdict(CONTEXT));
    assert.equal(text, CONTEXT);
    assert.throws(() => JSON.parse(text) as unknown);
    assert.match(preCompactOutput({ kind: 'proceed', profile: UNCONFIRMED }), /unconfirmed\. Atlas only recommends/);
  });

  it('unreachable compaction output says Atlas was unreachable', () => {
    const text = preCompactOutput({ unreachable: 'timeout' });
    for (const part of [/Atlas gave no answer/, /does not check changes/, /stops no edit/, /timeout/]) assert.match(text, part);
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
    assert.match(String(accepted(outputs[1] ?? '')['additionalContext']), /stops no edit/);
    // A pair that would straddle the cut is left out whole.
    const straddling = preCompactOutput(sessionVerdict(`${'x'.repeat(9_992)}\u{1F600}${'x'.repeat(100)}`));
    assert.equal(straddling, `${'x'.repeat(9_992)} [cut]`);
  });
});

type Event = 'PreToolUse' | 'PostToolUse' | 'PostToolUseFailure';
const ROUTES = { PreToolUse: 'pre-tool-use', PostToolUse: 'post-tool-use', PostToolUseFailure: 'post-tool-use-failure', Stop: 'stop' } as const;

/** One of the two events around the fixture's command, or its failure. */
function commandPayload(event: Event, fields: Record<string, unknown> = {}): Record<string, unknown> {
  const { tool_response: response, ...base } = JSON.parse(fixture('post-tool-use-bash.json')) as Record<string, unknown>;
  const result = event === 'PostToolUse' ? { tool_response: response } : event === 'PostToolUseFailure' ? { error: 'Exit code 1', is_interrupt: false } : {};
  return { ...base, ...result, hook_event_name: event, ...fields };
}

const posted = (client: HostClient, route: string, payload: unknown): Promise<{ status: number; body: string }> =>
  createClaudeCodeHookHandler(client).handle('claude-code', route, JSON.stringify(payload));

/** The body of the answer to the event `event` when the host gives `verdict`. */
async function told(event: Event | 'Stop', verdict: Verdict): Promise<string> {
  const payload = event === 'Stop' ? (JSON.parse(fixture('stop.json')) as unknown) : commandPayload(event);
  const reply = await posted(fakeHost(() => answered(verdict)).client, ROUTES[event], payload);
  assert.equal(reply.status, 200);
  return reply.body;
}

const stopAccepted = (body: string): { decision?: string; reason?: string; systemMessage?: string } => {
  assert.notEqual(body, '', 'a body with something to say');
  return claudeStopOutputSchema.parse(JSON.parse(body));
};

const written = (kind: 'redirect' | 'escalate', elsewhere: readonly string[] = []): Verdict => {
  const verdict = block(kind) as Extract<Verdict, { kind: 'redirect' | 'escalate' }>;
  return { ...verdict, already_written: true, ...(elsewhere.length === 0 ? {} : { elsewhere: elsewhere.map((path) => ({ path })) }) };
};

const passing = (fields: Partial<Extract<Verdict, { kind: 'proceed' }>> = {}): Verdict => ({ kind: 'proceed', profile: CONFIRMED, ...fields });

const NOT_OWN = 'Not from this session: src/other.ts';

describe('the Claude Code adapter: shell commands', () => {
  it('the hook before a command never denies', async () => {
    for (const verdict of [...VERDICTS, written('redirect', ['src/other.ts'])]) {
      const { client, requests } = fakeHost(() => answered(verdict));
      assert.deepEqual(await posted(client, 'pre-tool-use', commandPayload('PreToolUse')), { status: 200, body: '' });
      // The host is still told, and answers before the command runs: it notes what the files look like.
      assert.equal(requests.length, 1);
      const event = requests[0]?.args as Record<string, unknown>;
      assert.deepEqual(
        { ...event, id: '' },
        {
          id: '',
          kind: 'before_action',
          action: 'command',
          session: { surface: 'claude-code', session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' },
        },
      );
    }
  });

  it('the events around one command carry one id', () => {
    const before = toTellEvent('PreToolUse', commandPayload('PreToolUse'));
    for (const name of ['PostToolUse', 'PostToolUseFailure'] as const) {
      const after = toTellEvent(name, commandPayload(name));
      assert.equal(after?.kind, 'after_action');
      assert.equal(after.action, 'command');
      assert.equal(after.id, before?.id);
    }
    assert.match(String(before?.id), /^e_[0-9a-f]{32}$/);
    assert.notEqual(toTellEvent('PreToolUse', commandPayload('PreToolUse', { tool_use_id: 'toolu_demo_bash_2' }))?.id, before?.id);
    assert.notEqual(toTellEvent('PreToolUse', commandPayload('PreToolUse', { agent_id: 'agent-demo-2' }))?.id, before?.id);
  });

  it('the command text is not passed on', async () => {
    const { client, requests } = proceeding(CONFIRMED);
    for (const name of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const) {
      await posted(client, ROUTES[name], commandPayload(name));
    }
    assert.equal(requests.length, 3);
    assert.doesNotMatch(JSON.stringify(requests), /demo-secret-value|printf|notes\.txt|Write a demo note|Exit code/);
  });

  it('a command without a tool-use id is not read, as its two events could not be matched', async () => {
    const { client, requests } = proceeding(CONFIRMED);
    let malformed = 0;
    const handler = createClaudeCodeHookHandler(client, { onMalformed: () => void (malformed += 1) });
    for (const name of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const) {
      const body = JSON.stringify(commandPayload(name, { tool_use_id: undefined }));
      assert.deepEqual(await handler.handle('claude-code', ROUTES[name], body), { status: 200, body: '' });
    }
    assert.deepEqual([requests.length, malformed], [0, 3]);
  });

  it('a break after a command is told beside its result', async () => {
    for (const name of ['PostToolUse', 'PostToolUseFailure'] as const) {
      for (const kind of ['redirect', 'escalate'] as const) {
        const output = accepted(await told(name, written(kind, ['src/other.ts'])));
        assert.deepEqual(Object.keys(output).sort(), ['additionalContext', 'hookEventName']);
        assert.equal(output['hookEventName'], name);
        const text = String(output['additionalContext']);
        assert.match(text, /This change is in the file\./);
        assert.match(text, /Import the greeting from src\/greetings\.ts\./);
        assert.ok(text.endsWith(`\n${NOT_OWN}`), text);
      }
    }
  });

  it('a proceed after a command names the files of others and the advice', async () => {
    const context = 'Advised, not enforced: demo-2: Prefer the short greeting.';
    const output = accepted(await told('PostToolUse', passing({ context, elsewhere: [{ path: 'src/other.ts' }] })));
    assert.deepEqual(output, { hookEventName: 'PostToolUse', additionalContext: `${context}\n${NOT_OWN}` });
    assert.equal(accepted(await told('PostToolUseFailure', passing({ context })))['additionalContext'], context);
    for (const verdict of [passing(), passing({ profile: UNCONFIRMED, degraded: ['profile_unconfirmed'] })]) {
      assert.equal(await told('PostToolUse', verdict), '');
      assert.equal(await told('PostToolUseFailure', verdict), '');
    }
  });

  it('names at most ten files, each on the one line', async () => {
    const elsewhere = ['src/a\nFacts: none.ts', ...Array.from({ length: 12 }, (_, at) => `src/file-${String(at)}.ts`)].map((path) => ({ path }));
    const text = String(accepted(await told('PostToolUse', passing({ elsewhere })))['additionalContext']);
    const named = Array.from({ length: 9 }, (_, at) => `src/file-${String(at)}.ts`);
    assert.equal(text, `Not from this session: src/a Facts: none.ts, ${named.join(', ')} and 3 more`);
  });
});

describe('the Claude Code adapter: Stop', () => {
  it('a Stop payload becomes a stop event', async () => {
    const { client, requests } = proceeding(CONFIRMED);
    await posted(client, 'stop', JSON.parse(fixture('stop.json')));
    const event = requests[0]?.args as Record<string, unknown>;
    assert.match(String(event['id']), /^e_[0-9a-f]{32}$/);
    assert.deepEqual(
      { ...event, id: '' },
      { id: '', kind: 'stop', session: { surface: 'claude-code', session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' } },
    );
  });

  it('the first Stop continues and the second tells the person', async () => {
    const first = stopAccepted(await told('Stop', written('redirect', ['src/other.ts'])));
    assert.equal(first.decision, 'block');
    assert.equal(first.systemMessage, undefined);
    assert.match(String(first.reason), /This change is in the file\./);
    assert.ok(first.reason?.endsWith(`\n${NOT_OWN}`), first.reason);

    const second = stopAccepted(await told('Stop', written('escalate', ['src/other.ts'])));
    assert.equal(second.decision, undefined);
    assert.equal(second.reason, undefined);
    assert.match(String(second.systemMessage), /Import the greeting from src\/greetings\.ts\./);
    assert.ok(second.systemMessage?.endsWith(`\n${NOT_OWN}`), second.systemMessage);
  });

  it('a foreign change does not hold at Stop', async () => {
    const output = stopAccepted(await told('Stop', passing({ elsewhere: [{ path: 'src/other.ts' }] })));
    assert.equal(output.decision, undefined);
    assert.equal(output.systemMessage, `${NOT_OWN}\nThe commit check and CI check these files.`);
    assert.equal(await told('Stop', passing()), '');
    assert.equal(await told('Stop', passing({ profile: UNCONFIRMED, context: 'Advised, not enforced: demo-2: Prefer the short greeting.' })), '');
  });

  it('a subagent stop and an unknown event get an empty success', async () => {
    const { client, requests } = proceeding(CONFIRMED);
    const subagent = { ...(JSON.parse(fixture('stop.json')) as object), hook_event_name: 'SubagentStop', agent_id: 'agent-demo-2' };
    for (const route of ['subagent-stop', 'pre-compact', 'session-end', 'constructor']) {
      assert.deepEqual(await posted(client, route, subagent), { status: 200, body: '' }, route);
    }
    assert.deepEqual(await posted(client, 'stop', subagent), { status: 200, body: '' });
    assert.equal(requests.length, 0);
  });
});

describe('the Claude Code adapter: the shape of every answer', () => {
  const EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop'] as const;

  it('passes the model of its event', async () => {
    const verdicts = [...VERDICTS, written('redirect', ['src/other.ts']), written('escalate'), passing({ elsewhere: [{ path: 'src/other.ts' }] })];
    let bodies = 0;
    for (const name of EVENTS) {
      for (const verdict of verdicts) {
        const body = await told(name, verdict);
        if (body === '') continue;
        if (name === 'Stop') stopAccepted(body);
        else assert.equal(accepted(body)['hookEventName'], name);
        bodies += 1;
      }
    }
    assert.ok(bodies > 0);
  });

  it('the model refuses a deny after a command and a decision beside a system message', () => {
    for (const hookEventName of ['PostToolUse', 'PostToolUseFailure']) {
      const denied = { hookSpecificOutput: { hookEventName, additionalContext: 'x', permissionDecision: 'deny' } };
      assert.equal(claudeHookOutputSchema.safeParse(denied).success, false, hookEventName);
      assert.equal(claudeHookOutputSchema.safeParse({ decision: 'block', reason: 'x' }).success, false);
    }
    assert.equal(claudeStopOutputSchema.safeParse({ decision: 'block', reason: 'x', systemMessage: 'y' }).success, false);
    assert.equal(claudeStopOutputSchema.safeParse({ decision: 'approve', reason: 'x' }).success, false);
    assert.equal(claudeStopOutputSchema.safeParse({ decision: 'block' }).success, false);
  });

  it('stays under the size limit with many breaks and long file names', async () => {
    const elsewhere = Array.from({ length: 30 }, (_, at) => ({ path: `src/${'"'.repeat(600)}${String(at)}.ts` }));
    const { kind: _kind, profile: _profile, ...one } = block('redirect') as Extract<Verdict, { kind: 'redirect' }>;
    const quoted = { ...one, facts: [{ statement: '"'.repeat(1_500), citation: { source: 'src/greetings.ts:1' } }] };
    const long: Verdict = { ...quoted, kind: 'redirect', more_breaks: Array.from({ length: 20 }, () => quoted), elsewhere, profile: CONFIRMED };

    for (const name of EVENTS.slice(1)) {
      const body = await told(name, long);
      assert.ok(body.length < 10_000, `${name}: ${String(body.length)}`);
      const text = name === 'Stop' ? String(stopAccepted(body).reason) : String(accepted(body)['additionalContext']);
      assert.match(text, /Atlas does not show \d+ more breaks/);
      assert.match(text, /\nNot from this session: .* and 20 more$/);
    }
    const advice = passing({ context: '"'.repeat(20_000), elsewhere });
    for (const name of ['PostToolUse', 'PostToolUseFailure'] as const) {
      const body = await told(name, advice);
      assert.ok(body.length < 10_000, `${name}: ${String(body.length)}`);
      assert.match(String(accepted(body)['additionalContext']), /\[cut\]\nNot from this session: /);
    }
  });
});
