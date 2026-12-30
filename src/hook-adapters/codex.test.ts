/**
 * The Codex adapter against hook payloads written by hand: what reaches the host, and what goes back. Every output it
 * prints is empty or passes the model of Codex's output, and says what the Claude Code adapter says.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import type { HostClient, ProfileStatus, TellEvent, Verdict } from '../host-client/index.ts';
import {
  CODEX_BLOCK_MAX_CHARS,
  CODEX_SURFACE,
  codexHookOutputSchema,
  codexOutput,
  createClaudeCodeHookHandler,
  toCodexEvent,
  toPreToolUseResponse,
} from './index.ts';
import type { CodexEventName, SessionOutputInput } from './index.ts';

type Payload = Record<string, unknown>;

const fixture = (name: string): Payload => JSON.parse(fs.readFileSync(new URL(`./__fixtures__/codex/${name}`, import.meta.url), 'utf8')) as Payload;

const PATCHED = 'pre-tool-use-apply-patch.json';
const PATCH = String((fixture(PATCHED)['tool_input'] as { command: unknown }).command);

const UNCONFIRMED: ProfileStatus = { status: 'unconfirmed', advising_only: true };
const CONFIRMED: ProfileStatus = { status: 'confirmed', advising_only: false };

const patching = (command: string, more: Payload = {}): Payload => ({ ...fixture(PATCHED), tool_input: { command }, ...more });
const shell = (command: string, more: Payload = {}): Payload => patching(command, { tool_name: 'Bash', tool_use_id: 'call_demo_bash_1', ...more });
const addOf = (file: string): string => `*** Begin Patch\n*** Add File: ${file}\n+export const added = 1;\n*** End Patch`;

/** The event of a payload, which has to be one. */
function event(name: CodexEventName, payload: Payload): TellEvent {
  const told = toCodexEvent(name, payload);
  assert.ok(told !== undefined, `${name} gives an event`);
  return told;
}

/** The one output, after the strict model has accepted it. */
function accepted(output: string): Record<string, unknown> {
  assert.notEqual(output, '', 'an output with something to say');
  return codexHookOutputSchema.parse(JSON.parse(output)) as Record<string, unknown>;
}

const specific = (output: string): Record<string, string> => accepted(output)['hookSpecificOutput'] as Record<string, string>;

const RULE = { id: 'demo-1', title: 'Greetings come from one module', source: 'okf/rules/demo.md' };
const WAY = { text: 'Import the greeting from src/greetings.ts.', example: "import { greeting } from './greetings.ts';" };
const FACTS = [{ statement: 'src/greetings.ts exports greeting.', citation: { source: 'src/greetings.ts:1' } }];

type Block = Exclude<Verdict, { kind: 'proceed' }>;
const block = (kind: 'redirect' | 'escalate', more: Partial<Block> = {}): Block => ({ kind, rule: RULE, approved_way: WAY, facts: FACTS, profile: CONFIRMED, ...more }) as Block;

/** What the Claude Code adapter answers on `route` when the host says `verdict`. */
async function claudeAnswer(route: string, payload: Payload, verdict: Verdict): Promise<Record<string, unknown>> {
  const client: HostClient = { handle: async () => ({ schema: 'gsd-atlas.verdict/1', ok: true, data: verdict, diagnostics: [] }) };
  const reply = await createClaudeCodeHookHandler(client).handle('claude-code', route, JSON.stringify(payload));
  return JSON.parse(reply.body) as Record<string, unknown>;
}

const CLAUDE_STOP: Payload = { session_id: 'session-demo-1', cwd: '/work/demo', hook_event_name: 'Stop', stop_hook_active: false };

test('a patch over three files is one event', () => {
  const told = event('PreToolUse', fixture(PATCHED));

  assert.equal(told.kind, 'before_action');
  assert.equal(told.action, 'edit');
  assert.deepEqual(told.paths, ['src/greet.ts', 'src/added.ts', 'src/old.ts', 'src/moved.ts']);
  assert.deepEqual(
    told.changes?.map(({ path, operation, to }) => [path, operation, to]),
    [
      ['src/greet.ts', 'edit', undefined],
      ['src/added.ts', 'write', undefined],
      ['src/old.ts', 'move', 'src/moved.ts'],
    ],
  );
  assert.deepEqual(told.session, { surface: CODEX_SURFACE, session_id: 'session-demo-1', caller: 'agent', worktree: '/work/demo' });
  assert.equal(told.proposed_content, undefined);
});

test('Edit and Write are aliases of apply_patch', () => {
  const told = event('PreToolUse', fixture(PATCHED));
  for (const tool_name of ['Edit', 'Write']) {
    assert.deepEqual(toCodexEvent('PreToolUse', { ...fixture(PATCHED), tool_name })?.changes, told.changes);
  }
});

test('a relative path is taken from the working directory, and a path outside stays outside', () => {
  const cwd = '/work/demo/packages/a';
  const paths = (file: string): readonly string[] | undefined => toCodexEvent('PreToolUse', patching(addOf(file), { cwd }))?.paths;

  assert.deepEqual(paths('src/x.ts'), ['src/x.ts']);
  assert.deepEqual(paths('./src/../src/x.ts'), ['src/x.ts']);
  assert.deepEqual(paths('/work/demo/packages/a/src/x.ts'), ['src/x.ts']);
  assert.deepEqual(paths('../b/x.ts'), ['../b/x.ts']);
  assert.deepEqual(paths('/elsewhere/x.ts'), ['../../../../elsewhere/x.ts']);
  assert.deepEqual(paths('.'), ['.']);
});

test('a text that is no patch gives no event', () => {
  for (const command of ['', 'ls', '*** Begin Patch\n*** End Patch', addOf('a.ts').replace('*** End Patch', '')]) {
    assert.equal(toCodexEvent('PreToolUse', patching(command)), undefined, command);
  }
  assert.equal(toCodexEvent('PreToolUse', { ...fixture(PATCHED), tool_input: {} }), undefined);
});

test('a patch in a heredoc of a shell call gives the same event as the patch', () => {
  const told = event('PreToolUse', fixture(PATCHED));
  const body = PATCH.trimEnd();
  for (const command of [`apply_patch <<'EOF'\n${body}\nEOF`, `apply_patch <<EOF\n${body}\nEOF\n`, `applypatch << "PATCH"\n${body}\nPATCH`]) {
    const hidden = event('PreToolUse', shell(command, { tool_use_id: 'call_demo_patch_1' }));
    assert.deepEqual([hidden.kind, hidden.action, hidden.paths, hidden.changes], [told.kind, told.action, told.paths, told.changes], command);
  }

  for (const folder of ['packages/a', "'packages/a'", '"packages/a"']) {
    const moved = event('PreToolUse', shell(`cd ${folder} && apply_patch <<'EOF'\n${addOf('x.ts')}\nEOF`));
    assert.deepEqual(moved.paths, ['packages/a/x.ts'], folder);
  }
});

test('a shell line that does more than apply a patch is a command', () => {
  const patch = addOf('x.ts');
  for (const command of [
    `apply_patch <<'EOF'\n${patch}\nEOF\nrm -rf build`,
    `apply_patch <<'EOF' && rm -rf build\n${patch}\nEOF`,
    `rm -rf build; apply_patch <<'EOF'\n${patch}\nEOF`,
    `cd $TARGET && apply_patch <<'EOF'\n${patch}\nEOF`,
    `cd a b && apply_patch <<'EOF'\n${patch}\nEOF`,
    `apply_patch <<'EOF'\n${patch}`,
    `cat <<'EOF'\n${patch}\nEOF`,
    `apply_patch <<'EOF'\nnot a patch\nEOF`,
    'npm test',
  ]) {
    const told = event('PreToolUse', shell(command));
    assert.deepEqual([told.action, told.paths, told.changes], ['command', undefined, undefined], command);
  }
});

test('an unquoted heredoc that the shell would expand is a command', () => {
  // The shell replaces these before apply_patch reads them, so the text of the call is not the patch that is applied.
  for (const line of ['+export const a = "$(rm -rf build)";', '+export const a = `id`;', '+export const a = "${HOME}";', '+export const a = "\\\\n";']) {
    const patch = `*** Begin Patch\n*** Add File: x.ts\n${line}\n*** End Patch`;
    assert.equal(event('PreToolUse', shell(`apply_patch <<EOF\n${patch}\nEOF`)).action, 'command', line);
    assert.equal(event('PreToolUse', shell(`apply_patch <<'EOF'\n${patch}\nEOF`)).action, 'edit', line);
  }
});

test('the two events of a command carry one id, and its text is not passed on', () => {
  const after = fixture('post-tool-use-bash.json');
  const { tool_response: _response, ...rest } = after;
  const before = event('PreToolUse', { ...rest, hook_event_name: 'PreToolUse' });
  const done = event('PostToolUse', after);

  assert.deepEqual([before.kind, before.action], ['before_action', 'command']);
  assert.deepEqual([done.kind, done.action], ['after_action', 'command']);
  assert.equal(done.id, before.id);
  assert.notEqual(event('PostToolUse', { ...after, tool_use_id: 'call_demo_bash_2' }).id, before.id);
  assert.doesNotMatch(JSON.stringify([before, done]), /demo-secret-value|notes\.txt/);
});

test('Stop, SessionStart and PreCompact are the events of Claude Code', () => {
  const common = { session_id: 'session-demo-1', cwd: '/work/demo' };
  const told = [
    event('Stop', fixture('stop.json')),
    event('SessionStart', { ...common, hook_event_name: 'SessionStart', source: 'compact' }),
    event('PreCompact', { ...common, hook_event_name: 'PreCompact', trigger: 'auto', turn_id: 'turn-demo-1' }),
  ];
  assert.deepEqual(
    told.map(({ kind }) => kind),
    ['stop', 'session_start', 'before_compaction'],
  );
  for (const each of told) assert.equal(each.session.surface, CODEX_SURFACE);
});

test('a subagent is told apart from its session', () => {
  const told = event('PreToolUse', { ...fixture(PATCHED), agent_id: 'agent-demo-1' });
  assert.equal(told.session.agent_id, 'agent-demo-1');
  assert.notEqual(told.id, event('PreToolUse', fixture(PATCHED)).id);
});

test('a payload that cannot be read, or of another tool, gives no event', () => {
  for (const [name, payload] of [
    ['PreToolUse', undefined],
    ['PreToolUse', { ...fixture(PATCHED), tool_name: 'update_plan' }],
    ['PreToolUse', { ...fixture(PATCHED), cwd: 'work/demo' }],
    ['PreToolUse', { ...fixture(PATCHED), session_id: '' }],
    ['PostToolUse', fixture(PATCHED)],
    ['PostToolUse', { ...fixture('post-tool-use-bash.json'), tool_use_id: '' }],
    ['Stop', fixture(PATCHED)],
  ] as const) {
    assert.equal(toCodexEvent(name, payload), undefined, `${name} ${JSON.stringify(payload)}`);
  }
});

test('a patch gets the same deny as an edit', () => {
  for (const verdict of [block('redirect'), block('escalate', { escalation: { instruction: 'Stop this change.', allow_command: 'gsd-atlas allow demo' } } as Partial<Block>)]) {
    const codex = accepted(codexOutput('PreToolUse', verdict, 'edit'));
    assert.deepEqual(codex, JSON.parse(toPreToolUseResponse(verdict)));
    assert.equal(specific(codexOutput('PreToolUse', verdict, 'edit'))['permissionDecision'], 'deny');
  }
});

test('a patch that goes ahead says only what there is to say', () => {
  assert.equal(codexOutput('PreToolUse', { kind: 'proceed', profile: CONFIRMED }, 'edit'), '');
  const advised = specific(codexOutput('PreToolUse', { kind: 'proceed', profile: UNCONFIRMED }, 'edit'));
  assert.deepEqual(Object.keys(advised), ['hookEventName', 'additionalContext']);
  assert.match(String(advised['additionalContext']), /Atlas only recommends/);
});

test('a command is never refused before it runs', () => {
  assert.equal(codexOutput('PreToolUse', block('redirect'), 'command'), '');
  assert.equal(codexOutput('PreToolUse', { kind: 'proceed', profile: UNCONFIRMED }, 'command'), '');
});

test('after a command the block is context, so that the output of the command stays', async () => {
  const verdict = block('redirect', { already_written: true, elsewhere: [{ path: 'src/other.ts' }] });
  const output = codexOutput('PostToolUse', verdict);

  assert.deepEqual(Object.keys(accepted(output)), ['hookSpecificOutput']);
  assert.equal(specific(output)['hookEventName'], 'PostToolUse');
  assert.deepEqual(accepted(output), await claudeAnswer('post-tool-use', { ...fixture('post-tool-use-bash.json') }, verdict));
  assert.match(String(specific(output)['additionalContext']), /Not from this session: src\/other\.ts$/);

  assert.equal(codexOutput('PostToolUse', { kind: 'proceed', profile: CONFIRMED }), '');
  const named = specific(codexOutput('PostToolUse', { kind: 'proceed', profile: CONFIRMED, elsewhere: [{ path: 'src/other.ts' }] }));
  assert.equal(named['additionalContext'], 'Not from this session: src/other.ts');
});

test('at Stop a redirect holds once and an escalation is told to the person', async () => {
  const foreignOnly: Verdict = { kind: 'proceed', profile: CONFIRMED, elsewhere: [{ path: 'src/late.ts' }] };
  for (const verdict of [block('redirect', { already_written: true }), block('escalate', { already_written: true }), foreignOnly]) {
    assert.deepEqual(accepted(codexOutput('Stop', verdict)), await claudeAnswer('stop', CLAUDE_STOP, verdict));
  }
  assert.equal(accepted(codexOutput('Stop', block('redirect')))['decision'], 'block');
  assert.equal(accepted(codexOutput('Stop', block('escalate')))['decision'], undefined);
  assert.equal(codexOutput('Stop', { kind: 'proceed', profile: CONFIRMED }), '');
});

test('the text for twenty breaks stays under the limit and says how many are left', () => {
  const more_breaks = Array.from({ length: 19 }, (_each, at) => ({
    rule: RULE,
    approved_way: { text: `${WAY.text} ${'and keep it short '.repeat(20)}` },
    facts: FACTS,
    path: `src/file-${String(at)}.ts`,
  }));
  const elsewhere = [{ path: 'src/other.ts' }];
  const verdict = block('redirect', { more_breaks, elsewhere } as Partial<Block>);
  const texts = [
    specific(codexOutput('PreToolUse', verdict, 'edit'))['permissionDecisionReason'],
    specific(codexOutput('PostToolUse', verdict))['additionalContext'],
    accepted(codexOutput('Stop', verdict))['reason'],
    specific(codexOutput('SessionStart', verdict))['additionalContext'],
    accepted(codexOutput('PreCompact', verdict))['systemMessage'],
  ];
  for (const text of texts) {
    assert.ok(String(text).length <= CODEX_BLOCK_MAX_CHARS, `${String(String(text).length)} characters`);
    assert.match(String(text), /Atlas does not show \d+ more breaks\. To see them, run `gsd-atlas ask check`\./);
  }
  assert.match(String(texts[1]), /Not from this session: src\/other\.ts$/);
});

test('a session event prints the context, and says when Atlas is unreachable', () => {
  const verdict: SessionOutputInput = { kind: 'proceed', context: 'Atlas session context', profile: CONFIRMED };
  assert.deepEqual(accepted(codexOutput('SessionStart', verdict)), {
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Atlas session context' },
  });
  // Codex takes no context before a compaction, so the person is shown it.
  assert.deepEqual(accepted(codexOutput('PreCompact', verdict)), { systemMessage: 'Atlas session context' });

  const gone: SessionOutputInput = { unreachable: 'timeout' };
  assert.match(String(specific(codexOutput('SessionStart', gone))['additionalContext']), /^Atlas does not give an answer\. .*\(timeout\)$/);
  assert.match(String(accepted(codexOutput('PreCompact', gone))['systemMessage']), /^Atlas gave no answer before this compaction\. /);
});

test('an unreachable host gives no decision around a tool or at Stop', () => {
  for (const name of ['PreToolUse', 'PostToolUse', 'Stop'] as const) {
    assert.equal(codexOutput(name, { unreachable: 'timeout' }), '', name);
  }
});

test('a patch that is refused is told by the files it names', () => {
  const tooLong = `*** Begin Patch\n*** Add File: src/big.js\n+${'x'.repeat(1_048_576)}\n*** Update File: src/a.js\n*** Move to: src/b.js\n@@\n-a\n+b\n*** End Patch`;
  const twice = `${addOf('src/big.js').replace('\n*** End Patch', '')}\n*** Delete File: src/big.js\n*** End Patch`;

  for (const [patch, paths] of [
    [tooLong, ['src/big.js', 'src/a.js', 'src/b.js']],
    [twice, ['src/big.js']],
  ] as const) {
    const told = event('PreToolUse', patching(patch));
    assert.equal(told.action, 'edit');
    assert.deepEqual(told.paths, paths);
    assert.equal(told.changes, undefined);
  }
  assert.equal(toCodexEvent('PreToolUse', patching('echo no patch here')), undefined);
});
