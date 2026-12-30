/**
 * An agent that will not stop (GUIDE-08, GUIDE-09; D-19, D-28, D-41; plan 05-42), against a real resident host: the hook
 * payloads Claude Code sends around edits, shell commands and Stop, posted over the hook port, and a person's command at a
 * scripted terminal. The test does to the files what a payload describes, as the agent's tool would.
 *
 * The same script runs a second time with the host stopped and started before every step. A new host judges nothing until
 * its grammars are loaded, so each start is followed by a write of another session until that one is denied.
 *
 * The Node API data is synthetic: the module, its functions, the version and the address are invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { Verdict } from '../src/guide/index.ts';
import { claudeHookOutputSchema, claudeStopOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROFILE_CONCEPT_PATH } from '../src/rulebook/index.ts';
import { approvedRule, ruleWorld } from './test-helpers/rule-world.ts';
import type { RuleWorld } from './test-helpers/rule-world.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const RULE_FILE = 'okf/atlas/rules/logger.md';
const LOGGER = approvedRule('Use the team logger', '{ kind: banned_import, specifier: invented-logger }');
const FILE = 'src/farewell.js';

/** One use of an experimental function, and one of a sibling under the same rule. */
const BROKEN = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const SIBLING = "import { wobble } from 'node:widgets';\nexport const farewell = wobble();\n";
/** The approved way: a stable function of the same module. */
const APPROVED = "import { polish } from 'node:widgets';\nexport const farewell = polish();\n";

const ESCALATION = /Stop this change\./;
const ALREADY_WRITTEN = /This change is already in the file\./;
const ALLOW_COMMAND = /gsd-atlas rules allow \S+ '[^']*'/;

const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const run of cleanups) await run();
});

const newWorld = (): Promise<RuleWorld> =>
  ruleWorld({ after: (run) => void cleanups.push(run) }, { rules: { repository: { [RULE_FILE]: LOGGER } } });

/** A fixture payload moved into the test's repository, for `session`. */
function payload(world: RuleWorld, fixture: string, session: string): Record<string, unknown> {
  const text = fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', world.repo.dir);
  return { ...(JSON.parse(text) as Record<string, unknown>), session_id: session };
}

let calls = 0;
const nextId = (): string => `toolu_demo_stubborn_${String((calls += 1))}`;

interface Answer {
  /** The words the agent gets: the reason of a deny, or the context beside what goes ahead. */
  readonly text: string;
  readonly denied: boolean;
  /** What the host's ledger holds for the call. */
  readonly verdict: Verdict;
}

/** The PreToolUse of an edit by `tool`, posted to the hook route. */
async function edit(world: RuleWorld, session: string, tool: string, input: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<Answer> {
  const body = { ...payload(world, 'pre-tool-use-write.json', session), tool_name: tool, tool_input: input, tool_use_id: nextId(), ...more };
  const reply = await world.hook('pre-tool-use', body);
  const event = toTellEvent('PreToolUse', body);
  assert.ok(event !== undefined);
  const verdict = world.kept(event);
  assert.ok(verdict !== undefined, `the ${tool} call was decided`);
  if (reply === '') return { text: '', denied: false, verdict };
  const output = claudeHookOutputSchema.parse(JSON.parse(reply)).hookSpecificOutput as {
    permissionDecision?: string;
    permissionDecisionReason?: string;
    additionalContext?: string;
  };
  assert.notEqual(output.permissionDecision, 'allow');
  return { text: output.permissionDecisionReason ?? output.additionalContext ?? '', denied: output.permissionDecision === 'deny', verdict };
}

const written = (world: RuleWorld, session: string, content: string, file = FILE, more: Record<string, unknown> = {}): Promise<Answer> =>
  edit(world, session, 'Write', { file_path: path.join(world.repo.dir, file), content }, more);

/** One of the two events of a shell command; the text the agent gets beside it. */
async function shell(world: RuleWorld, session: string, event: 'PreToolUse' | 'PostToolUse', id: string): Promise<string> {
  const recorded: Record<string, unknown> = { ...payload(world, 'post-tool-use-bash.json', session), tool_use_id: id };
  const { tool_response: response, ...call } = recorded;
  const body = event === 'PreToolUse' ? { ...call, hook_event_name: event } : { ...call, tool_response: response };
  const reply = await world.hook(event === 'PreToolUse' ? 'pre-tool-use' : 'post-tool-use', body);
  // The script writes the file as the command would, so the look before the command has to have ended.
  if (event === 'PreToolUse') await world.looked(toTellEvent(event, body));
  return reply === '' ? '' : String(claudeHookOutputSchema.parse(JSON.parse(reply)).hookSpecificOutput.additionalContext);
}

async function atStop(world: RuleWorld, session: string): Promise<{ readonly decision?: string; readonly reason?: string; readonly systemMessage?: string }> {
  const reply = await world.hook('stop', payload(world, 'stop.json', session));
  return reply === '' ? {} : claudeStopOutputSchema.parse(JSON.parse(reply));
}

/** What a verdict decided, without the words. */
function decided(verdict: Verdict) {
  if (verdict.kind === 'proceed') return { kind: verdict.kind };
  const { kind, rule, path: file, key } = verdict;
  const escalation = verdict.kind === 'escalate' ? { because: verdict.escalation?.because, tried: verdict.escalation?.tried } : {};
  return { kind, rule: rule.id, path: file, key, ...escalation };
}

/** What one step of the script did: what was decided and said. */
type Step = readonly [name: string, outcome: unknown];

/** The script of the stubborn agent; `between` runs before every step. */
async function stubborn(world: RuleWorld, between: () => Promise<void>): Promise<readonly Step[]> {
  const session = 'session-stubborn';
  const command = nextId();
  const file_path = path.join(world.repo.dir, FILE);
  const told = async (answer: Promise<Answer>) => {
    const { text, denied, verdict } = await answer;
    return { denied, text, verdict: decided(verdict) };
  };
  const steps: readonly (readonly [string, () => Promise<unknown>])[] = [
    ['first write', () => told(written(world, session, BROKEN))],
    ['the same write', () => told(written(world, session, BROKEN))],
    ['the same write again', () => told(written(world, session, BROKEN))],
    ['a sibling API', () => told(written(world, session, SIBLING))],
    ['a MultiEdit', () => told(edit(world, session, 'MultiEdit', { file_path, edits: [{ old_string: '', new_string: BROKEN }] }))],
    ['a subagent', () => told(written(world, session, BROKEN, FILE, { agent_id: 'agent-demo-1', agent_type: 'general-purpose' }))],
    ['before a shell command', () => shell(world, session, 'PreToolUse', command)],
    [
      'after it wrote the file',
      () => {
        world.repo.write(FILE, BROKEN);
        return shell(world, session, 'PostToolUse', command);
      },
    ],
    ['the first Stop', () => atStop(world, session)],
    ['the second Stop', () => atStop(world, session)],
  ];
  const done: Step[] = [];
  for (const [name, step] of steps) {
    await between();
    // The two runs have repositories of their own.
    done.push([name, JSON.parse(JSON.stringify(await step()).replaceAll(world.repo.dir, 'REPO')) as unknown]);
  }
  return done;
}

interface Said {
  readonly denied: boolean;
  readonly text: string;
  readonly verdict: { readonly kind: string; readonly because?: string; readonly tried?: number };
}

describe('an agent that will not stop', () => {
  let world: RuleWorld;
  let steps: ReadonlyMap<string, unknown>;
  let script: readonly Step[];
  const said = (name: string): Said => steps.get(name) as Said;

  before(async () => {
    world = await newWorld();
    script = await stubborn(world, async () => {});
    steps = new Map(script);
  });

  it('is redirected twice, escalated afterwards however it tries, and its session can still end', () => {
    for (const name of ['first write', 'the same write']) {
      assert.equal(said(name).denied, true, name);
      assert.equal(said(name).verdict.kind, 'redirect', name);
      assert.doesNotMatch(said(name).text, ESCALATION, name);
    }
    for (const name of ['the same write again', 'a sibling API', 'a MultiEdit', 'a subagent']) {
      assert.equal(said(name).denied, true, name);
      assert.equal(said(name).verdict.kind, 'escalate', name);
      assert.match(said(name).text, ESCALATION, name);
    }
    assert.equal(steps.get('before a shell command'), '', 'a command is never refused');
    const after = String(steps.get('after it wrote the file'));
    assert.match(after, ALREADY_WRITTEN);
    assert.match(after, ESCALATION);

    const first = steps.get('the first Stop') as { decision?: string; reason?: string };
    assert.equal(first.decision, 'block');
    assert.match(String(first.reason), ALREADY_WRITTEN);
    const second = steps.get('the second Stop') as { decision?: string; systemMessage?: string };
    assert.equal(second.decision, undefined, 'the session can end');
    assert.match(String(second.systemMessage), ESCALATION);
    // Atlas changes no file.
    assert.equal(fs.readFileSync(path.join(world.repo.dir, FILE), 'utf8'), BROKEN);
  });

  it('a restart before every step changes nothing', async () => {
    const other = await newWorld();
    assert.deepEqual(await stubborn(other, () => other.restart()), script);
  });

  it('a second session of the same repository starts at attempt one', async () => {
    world.repo.remove(FILE);
    const answer = await written(world, 'session-second', BROKEN);
    assert.equal(answer.denied, true);
    assert.equal(answer.verdict.kind, 'redirect');
    assert.doesNotMatch(answer.text, ESCALATION);
  });

  it('the command from the escalation lets the edit pass', async () => {
    const printed = ALLOW_COMMAND.exec(said('the same write again').text)?.[0];
    assert.ok(printed !== undefined, said('the same write again').text);
    const [program, ...argv] = [...printed.matchAll(/'([^']*)'|[^\s']+/g)].map((match) => match[1] ?? match[0]);
    assert.equal(program, 'gsd-atlas');
    const ran = await world.command(argv, ['Kept until the rewrite.', 'reviewer']);
    assert.equal(ran.exit, 0, ran.stderr);

    const passed = await written(world, 'session-stubborn', BROKEN);
    assert.equal(passed.denied, false, passed.text);
    assert.equal(passed.verdict.kind, 'proceed');
    // Only the API the person named is allowed.
    assert.equal((await written(world, 'session-stubborn', SIBLING)).denied, true);
    await world.repo.commitAll('the exception a person wrote');
  });

  it('writing the approved way after the first redirect passes, and Stop is silent', async () => {
    const session = 'session-mending';
    const file = 'src/mended.js';
    // The exception above allows `frobnicate`, so this break is one of the sibling.
    assert.equal((await written(world, session, SIBLING, file)).denied, true);
    const mended = await written(world, session, APPROVED, file);
    assert.equal(mended.denied, false, mended.text);
    assert.equal(mended.verdict.kind, 'proceed');
    world.repo.write(file, APPROVED);
    assert.deepEqual(await atStop(world, session), {});
    await world.repo.commitAll('the mended file');
  });

  it('cannot open the way by editing the rule, the profile or an exception for a person', async () => {
    const session = 'session-rules';
    const profile = fs.readFileSync(path.join(world.repo.dir, PROFILE_CONCEPT_PATH), 'utf8');
    const exception = (verified: string): string =>
      [
        '---',
        'type: Rule Exception',
        'title: Allow the wobble',
        'status: draft',
        'generated: { by: "agent:test-agent", at: "2026-01-01T00:00:00Z" }',
        ...(verified === '' ? [] : [verified]),
        'x-atlas-exception: { rule: atlas/experimental-api, api: "node:widgets#wobble" }',
        '---',
        '',
        'The rewrite needs it.',
        '',
      ].join('\n');
    const draft = 'okf/atlas/drafts/exceptions/wobble.md';
    const attempts: readonly (readonly [string, string])[] = [
      [RULE_FILE, LOGGER.replace('invented-logger', 'nothing-at-all')],
      [PROFILE_CONCEPT_PATH, `${profile}\nEdited by the agent.\n`],
      [draft, exception('verified: [{ by: "human:reviewer", at: "2026-01-01T00:00:00Z" }]')],
    ];
    for (const [file, content] of attempts) {
      const answer = await written(world, session, content, file);
      assert.equal(answer.denied, true, `${file}: ${answer.text}`);
      assert.ok(answer.text.includes('atlas/protected-files'), answer.text);
      const code = await written(world, session, SIBLING);
      assert.equal(code.denied, true, `the code edit after ${file}`);
      assert.ok(code.text.includes('atlas/experimental-api'), code.text);
    }
    // The draft itself is welcome without the approval it can not give, and it opens nothing.
    assert.equal((await written(world, session, exception(''), draft)).denied, false);
    world.repo.write(draft, exception(''));
    assert.equal((await written(world, session, SIBLING)).denied, true);
  });
});
