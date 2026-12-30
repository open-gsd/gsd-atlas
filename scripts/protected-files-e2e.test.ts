/**
 * The protected files through the resident host (RULE-14, RULE-12; D-34, D-35, D-46; plan 05-29): a Claude Code `Edit` of
 * an approved rule is denied, a draft passes, a change made by a command is redirected, and what a person has Atlas write
 * is not held against the agent's session.
 *
 * Every rule, module and person here is invented. Every test has its own HOME, XDG and user directories and its own free
 * port, stops its host in cleanup, and downloads nothing.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { runCli } from '../src/cli/index.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient, verdictSchema } from '../src/host-client/index.ts';
import type { TellEvent, Verdict } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const PROTECTED = 'atlas/protected-files';
const RULE_FILE = 'okf/atlas/rules/logger.md';
const DRAFT = 'okf/atlas/drafts/rules/logger.md';
const PROFILE = 'okf/atlas/environment-profile.md';
const WITH_LOGGER = "import { log } from 'invented-logger';\nlog();\n";
const OLD_WAY = 'Use the team module.';
const NEW_WAY = 'Use the team log module.';

const rule = (keys: string, way: string): string =>
  `---\ntype: Governed Rule\ntitle: Use the team logger\n${keys}x-atlas-check: { kind: banned_import, specifier: invented-logger }\nx-atlas-approved-way: { text: ${way} }\n---\n`;
/** A rule that a person approved (D-25). */
const APPROVED = rule(
  'generated: { by: "human:reviewer", at: "2026-01-01T00:00:00Z" }\nverified:\n  - { by: "human:reviewer", at: "2026-01-01T00:00:00Z" }\n',
  OLD_WAY,
);
const DRAFT_TEXT = rule('status: draft\ngenerated: { by: "agent:claude-code", at: "2026-01-01T00:00:00Z" }\n', NEW_WAY);

interface Output {
  readonly permissionDecision?: string;
  readonly permissionDecisionReason?: string;
  readonly additionalContext?: string;
}

interface Made {
  readonly confirm?: boolean;
  /** Files of the folder of shared rules, which lies beside the repository. */
  readonly shared?: Readonly<Record<string, string>>;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

let calls = 0;
const nextCall = (): string => `toolu_demo_protected_${String((calls += 1))}`;

/** A repository with one approved rule, and a resident host serving it. */
async function world(t: TestContext, { confirm = true, shared }: Made = {}) {
  const repo = await createTempGitRepo({
    runner: createRealRunner({ decide: allowAll }),
    world: {
      committed: {
        'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`,
        'src/greet.ts': "export const greeting = 'hi';\n",
        [RULE_FILE]: APPROVED,
      },
    },
  });
  const user = makeTempDir();
  const business = makeTempDir();
  const sharedDir = fs.realpathSync.native(business.path);
  for (const [file, text] of Object.entries(shared ?? {})) {
    fs.mkdirSync(path.dirname(path.join(sharedDir, file)), { recursive: true });
    fs.writeFileSync(path.join(sharedDir, file), text);
  }
  const home = repo.envOverlay['HOME'] as string;
  const port = await freePort();
  const config = { host: { hookPort: port }, ...(shared === undefined ? {} : { rules: { sharedDir } }) };
  fs.writeFileSync(path.join(user.path, 'config.json'), JSON.stringify(config));
  blockTestDownloads(user.path);
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  // A case changes files the moment its command is let go. No case here is about how long a command waits, so it waits
  // for the whole look, and a busy machine does not decide one.
  const host = await serveResidentHost({ env, home, cwd: repo.dir, stderr: { write: () => true }, onStopped: () => {}, diffBeforeWaitMs: 60_000 });
  assert.ok(host.role === 'serving', `the host serves: ${host.role}`);
  t.after(async () => {
    await host.stop();
    business.cleanup();
    user.cleanup();
    repo.cleanup();
  });

  const paths = residentHostPaths(env, home);
  const client = createSocketHostClient({
    paths,
    origin: 'cli',
    build: readVersion(),
    cwd: repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });
  const ask = (kind: string, args: unknown) => client.handle({ protocol: PROTOCOL_VERSION, kind, args });
  // The command and Stop hooks of a session send as a hook: once one was heard, no other sender changes its state.
  const hooks = createSocketHostClient({
    paths,
    origin: 'hook',
    build: readVersion(),
    cwd: repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });

  /** Confirm the profile as a person at the command line does. */
  async function confirmProfile(): Promise<void> {
    const preview = await ask('profile_preview', { repo: repo.dir });
    assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
    const { sha256 } = preview.data as { readonly sha256: string };
    const confirmed = await ask('profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
  }
  if (confirm) await confirmProfile();

  const payload = (fixture: string): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo.dir)) as Record<string, unknown>;
  const greeting = toTellEvent('SessionStart', payload('session-start-startup.json'));
  assert.ok(greeting !== undefined);

  async function tell(event: TellEvent): Promise<Verdict> {
    const answer = await hooks.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event });
    assert.equal(answer.ok, true, JSON.stringify(answer.diagnostics));
    return verdictSchema.parse(answer.data);
  }
  await tell(greeting);

  async function hook(body: Record<string, unknown>): Promise<Output> {
    // Each call has its own id; with a repeated one the stored verdict answers.
    body['tool_use_id'] = nextCall();
    const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    assert.equal(reply.status, 200);
    const text = await reply.text();
    return text === '' ? {} : (claudeHookOutputSchema.parse(JSON.parse(text)).hookSpecificOutput as Output);
  }

  const onDisk = (file: string): string => path.resolve(repo.dir, file);
  const session = greeting.session;

  return {
    repo: repo.dir,
    commit: () => repo.commitAll('what is in the worktree'),
    sharedDir,
    ask,
    tell,
    confirmProfile,
    onDisk,
    put(file: string, text: string): void {
      fs.mkdirSync(path.dirname(onDisk(file)), { recursive: true });
      fs.writeFileSync(onDisk(file), text);
    },
    read: (file: string): string => fs.readFileSync(onDisk(file), 'utf8'),
    write(file: string, content: string): Promise<Output> {
      return hook({ ...payload('pre-tool-use-write.json'), tool_input: { file_path: onDisk(file), content } });
    },
    edit(file: string, from: string, to: string): Promise<Output> {
      return hook({ ...payload('pre-tool-use-edit.json'), tool_input: { file_path: onDisk(file), old_string: from, new_string: to } });
    },
    /** What the host says before and after a command, which shares one id (the Bash hook of a host). */
    async command(run: () => unknown): Promise<Verdict> {
      const event = { id: nextCall(), action: 'command' as const, session };
      await tell({ ...event, kind: 'before_action' });
      await run();
      return tell({ ...event, kind: 'after_action' });
    },
    stop: (): Promise<Verdict> => tell({ id: nextCall(), kind: 'stop', session }),
    /** `gsd-atlas rules approve` at a terminal where a person types their id. */
    async approve(file: string): Promise<void> {
      const stderr: string[] = [];
      const exit = await runCli(['rules', 'approve', file], {
        client,
        version: readVersion,
        stdout: { write: () => true },
        stderr: { write: (text) => stderr.push(text) },
        cwd: repo.dir,
        isTTY: true,
        stdoutIsTTY: true,
        prompt: () => Promise.resolve('reviewer'),
      });
      assert.equal(exit, 0, stderr.join(''));
    },
  };
}

const denies = (output: Output, ...parts: readonly string[]): void => {
  assert.equal(output.permissionDecision, 'deny', JSON.stringify(output));
  for (const part of parts) assert.ok(output.permissionDecisionReason?.includes(part), output.permissionDecisionReason);
};
const passes = (output: Output): void => assert.equal(output.permissionDecision, undefined, output.permissionDecisionReason);
const brokenIn = (verdict: Verdict): unknown[] =>
  verdict.kind === 'proceed' ? [] : [verdict, ...(verdict.more_breaks ?? [])].map((broken) => [broken.rule.id, broken.path]);
const elsewhereIn = (verdict: Verdict): string[] => (verdict.elsewhere ?? []).map((file) => file.path);

test('an edit of an approved rule is denied, its draft passes, and approving it makes the new text apply', async (t) => {
  const made = await world(t);
  denies(await made.edit(RULE_FILE, OLD_WAY, NEW_WAY), PROTECTED, DRAFT);
  denies(await made.write(RULE_FILE, DRAFT_TEXT), PROTECTED, DRAFT);
  denies(await made.write(DRAFT, DRAFT_TEXT.replace('agent:claude-code', 'human:reviewer')), 'agent:codex');

  passes(await made.write(DRAFT, DRAFT_TEXT));
  made.put(DRAFT, DRAFT_TEXT);
  passes(await made.write(DRAFT, DRAFT_TEXT));
  denies(await made.write('src/farewell.ts', WITH_LOGGER), 'repo/logger', OLD_WAY);

  await made.approve(DRAFT);
  denies(await made.write('src/other.ts', WITH_LOGGER), 'repo/logger', NEW_WAY);
});

test('another name for a protected file does not open it', async (t) => {
  const made = await world(t);
  made.put('docs/notes.md', 'Notes.\n');
  fs.symlinkSync(path.join('..', RULE_FILE), made.onDisk('docs/logger.md'));
  fs.symlinkSync(path.join('..', 'okf', 'atlas', 'rules'), made.onDisk('docs/rules'));
  denies(await made.edit('docs/logger.md', OLD_WAY, NEW_WAY), PROTECTED, RULE_FILE);
  denies(await made.write('docs/rules/clock.md', 'Text.\n'), PROTECTED, 'okf/atlas/rules/clock.md');
  denies(await made.write('OKF/Atlas/rules/logger.md', 'Text.\n'), PROTECTED);
  passes(await made.write('docs/notes.md', 'More notes.\n'));
});

test('a file of the shared folder is not written from another repository', async (t) => {
  const made = await world(t, { shared: { 'rules/clock.md': 'Text.\n' } });
  denies(await made.write(path.join(made.sharedDir, 'rules', 'clock.md'), 'Other text.\n'), PROTECTED, "business's own repository");
});

test('the approved rule stays in force while a draft waits', async (t) => {
  const made = await world(t);
  const changed = APPROVED.replace(OLD_WAY, 'Do as you like.');
  const after = await made.command(() => made.put(RULE_FILE, changed));
  assert.equal(after.kind, 'redirect', JSON.stringify(after));
  assert.deepEqual(brokenIn(after), [[PROTECTED, RULE_FILE]]);
  assert.ok(after.already_written === true && after.draft_path === DRAFT, JSON.stringify(after));
  // The text the command wrote carries an approval that stood for other words: the committed version is the rule.
  denies(await made.write('src/farewell.ts', WITH_LOGGER), 'repo/logger', OLD_WAY);
  assert.notEqual((await made.stop()).kind, 'proceed');

  // The file is put back and the change waits as a draft.
  const restored = await made.command(() => {
    made.put(RULE_FILE, APPROVED);
    made.put(DRAFT, DRAFT_TEXT);
  });
  assert.equal(restored.kind, 'proceed', JSON.stringify(restored));
  assert.equal((await made.stop()).kind, 'proceed');
});

test('a command that writes a draft that is none is redirected until it is one', async (t) => {
  const made = await world(t);
  const after = await made.command(() => made.put(DRAFT, DRAFT_TEXT.replace('status: draft', 'status: stable')));
  assert.deepEqual(brokenIn(after), [[PROTECTED, DRAFT]]);
  const fixed = await made.command(() => made.put(DRAFT, DRAFT_TEXT));
  assert.equal(fixed.kind, 'proceed', JSON.stringify(fixed));
  assert.equal((await made.stop()).kind, 'proceed');
});

test("a person's approval is not held against the session", async (t) => {
  const made = await world(t);
  made.put(DRAFT, DRAFT_TEXT);
  const after = await made.command(() => made.approve(DRAFT));
  assert.ok(made.read(RULE_FILE).includes(NEW_WAY));
  assert.equal(after.kind, 'proceed', JSON.stringify(after));
  assert.ok(elsewhereIn(after).includes(RULE_FILE), JSON.stringify(after));
  assert.equal((await made.stop()).kind, 'proceed');

  // What a person confirmed is not the session's either.
  made.put('package.json', made.read('package.json').replace('>=24.0.0', '>=24.1.0'));
  const before = made.read(PROFILE);
  const confirmed = await made.command(() => made.confirmProfile());
  assert.notEqual(made.read(PROFILE), before);
  assert.equal(confirmed.kind, 'proceed', JSON.stringify(confirmed));

  // A change the command then makes on top of it is its own.
  const again = await made.command(() => made.put(RULE_FILE, APPROVED));
  assert.equal(again.kind, 'proceed', 'the committed version is back');
  const own = await made.command(() => made.put(RULE_FILE, APPROVED.replace(OLD_WAY, 'Do as you like.')));
  assert.deepEqual(brokenIn(own), [[PROTECTED, RULE_FILE]]);
});

test("a person's approval ends the redirect of the command that wrote the same file", async (t) => {
  const made = await world(t);
  const after = await made.command(() => made.put(RULE_FILE, APPROVED.replace(OLD_WAY, 'Do as you like.')));
  assert.equal(after.kind, 'redirect', JSON.stringify(after));
  made.put(DRAFT, DRAFT_TEXT);
  await made.approve(DRAFT);
  assert.equal((await made.stop()).kind, 'proceed');
});

test('a shell edit of the profile does not end enforcement', async (t) => {
  const made = await world(t);
  await made.commit();
  const text = made.read(PROFILE);
  assert.ok(text.includes('node: 24.0.0'), text);

  const changed = await made.command(() => made.put(PROFILE, text.replace('node: 24.0.0', 'node: 99.0.0')));
  assert.equal(changed.kind, 'redirect', JSON.stringify(changed));
  assert.deepEqual(brokenIn(changed), [[PROTECTED, PROFILE]]);
  const afterEdit = await made.edit(RULE_FILE, OLD_WAY, NEW_WAY);
  denies(afterEdit, PROTECTED, DRAFT);
  // This rule takes no exception, so its block offers none.
  assert.ok(!afterEdit.permissionDecisionReason?.includes('ask for an exception'), afterEdit.permissionDecisionReason);

  await made.command(() => fs.rmSync(made.onDisk(PROFILE)));
  denies(await made.edit(RULE_FILE, OLD_WAY, NEW_WAY), PROTECTED, DRAFT);
});

test('before the profile is confirmed an edit of a rule passes with advice, and a command and Stop say nothing', async (t) => {
  const made = await world(t, { confirm: false });
  const edit = await made.edit(RULE_FILE, OLD_WAY, NEW_WAY);
  passes(edit);
  assert.ok(edit.additionalContext?.includes('Atlas only recommends'), JSON.stringify(edit));
  const after = await made.command(() => made.put(RULE_FILE, APPROVED.replace(OLD_WAY, NEW_WAY)));
  for (const told of [after, await made.stop()]) {
    assert.equal(told.kind, 'proceed', JSON.stringify(told));
    assert.deepEqual(
      Object.keys(told).filter((key) => ['advice', 'unchecked', 'elsewhere', 'context'].includes(key)),
      [],
      JSON.stringify(told),
    );
  }
});
