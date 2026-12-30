/**
 * What a person still has to review outlives the host (plan 06-14): a judgement meets an exception whose fact changed,
 * the host is stopped, and the next one still lists it. Real bins and a real resident host; the module is invented.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { ruleWorld } from './test-helpers/rule-world.ts';

/** An approved exception that recorded another fact than the one the catalog states now. */
const EXCEPTION = `---
type: Rule Exception
x-atlas-exception: { rule: atlas/experimental-api, api: "node:widgets#wobble", fact-sha256: "${'0'.repeat(64)}" }
generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }
verified:
  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }
---
A reason.
`;

test('an exception to review is still listed by the host after a restart', async (t) => {
  const world = await ruleWorld({ after: (run) => t.after(run) }, { rules: { repository: { 'okf/atlas/exceptions/wobble.md': EXCEPTION } } });
  const reply = await world.hook('pre-tool-use', {
    session_id: 'session-review',
    cwd: world.repo.dir,
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: path.join(world.repo.dir, 'src', 'spin.js'), content: "import { wobble } from 'node:widgets';\nexport const spin = wobble();\n" },
    tool_use_id: 'toolu_review_1',
  });
  assert.ok(!reply.includes('"deny"'), `the exception lets the use through: ${reply}`);
  const review = async (): Promise<readonly string[]> =>
    (await world.data<{ readonly bundle: { readonly repository: { readonly review: readonly string[] } } }>(['rules', '--json'])).bundle.repository.review;
  assert.deepEqual(await review(), ['repo/wobble']);

  await world.restart();
  assert.deepEqual(await review(), ['repo/wobble']);
});
