/**
 * The Claude Code adapter against hook payloads written by hand from the documented shapes: what reaches the host, and
 * what goes back. Every body it produces is empty or passes the model of Claude Code's output.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import type { Envelope, HostClient, ProfileStatus, Request, Verdict } from '../host-client/index.ts';
import { claudeHookOutputSchema, createClaudeCodeHookHandler } from './index.ts';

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
  return claudeHookOutputSchema.parse(JSON.parse(body)).hookSpecificOutput as Record<string, string>;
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
});
