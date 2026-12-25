import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  EXIT_FAILURE,
  EXIT_LEASE_HELD,
  EXIT_NOTHING_CHECKED,
  EXIT_OK,
  EXIT_RULE_BREAK,
  EXIT_USAGE,
  brokenOffExit,
  checkExitCode,
  exitCodeFor,
  isCommitHookCheck,
} from './exit.ts';
import type { ExitInput } from './exit.ts';

const failed = (...codes: string[]): ExitInput => ({ ok: false, diagnostics: codes.map((code) => ({ code })) });

describe('exit codes', () => {
  it('are 0 ok, 1 usage, 2 failure and 3 writer lease held or busy', () => {
    assert.equal(EXIT_OK, 0);
    assert.equal(EXIT_USAGE, 1);
    assert.equal(EXIT_FAILURE, 2);
    assert.equal(EXIT_LEASE_HELD, 3);
  });
});

describe('exitCodeFor: one assertion per diagnostic code the Host and Query emit', () => {
  const usage = ['invalid_args', 'module_not_found'];
  const lease = ['lease_held', 'busy'];
  // Everything else the Host, Tenant, Query and the language provider answer with: any other failure is exit 2.
  const failure = [
    'not_indexed',
    'not_a_repo',
    'bad_cursor',
    'output_too_large',
    'unsupported_protocol',
    'unknown_kind',
    'host_closed',
    'timeout',
    'internal_error',
    'store_unavailable',
    'schema_too_new',
    'unknown_worktree',
    'tenant_closed',
    'parse_timeout',
    'parse_failed',
    'golden_mismatch',
    'golden_missing',
    'wasm_hash_mismatch',
    'manifest_invalid',
    'manifest_unreadable',
    'extension_collision',
    'command_denied',
    'spawn_failed',
  ];

  for (const code of usage) {
    it(`${code} gives 1`, () => {
      assert.equal(exitCodeFor(failed(code)), EXIT_USAGE);
    });
  }
  for (const code of lease) {
    it(`${code} gives 3`, () => {
      assert.equal(exitCodeFor(failed(code)), EXIT_LEASE_HELD);
    });
  }
  for (const code of failure) {
    it(`${code} gives 2`, () => {
      assert.equal(exitCodeFor(failed(code)), EXIT_FAILURE);
    });
  }

  it('lease_held and busy give 3 even when the envelope also carries other errors', () => {
    assert.equal(exitCodeFor(failed('not_indexed', 'lease_held')), EXIT_LEASE_HELD);
    assert.equal(exitCodeFor(failed('lease_held', 'store_unavailable')), EXIT_LEASE_HELD);
    assert.equal(exitCodeFor(failed('timeout', 'busy', 'internal_error')), EXIT_LEASE_HELD);
  });

  it('a usage code outranks a lease code, and both outrank any other failure', () => {
    assert.equal(exitCodeFor(failed('busy', 'invalid_args')), EXIT_USAGE);
    assert.equal(exitCodeFor(failed('not_indexed', 'module_not_found', 'lease_held')), EXIT_USAGE);
  });

  it('an ok envelope gives 0 even with warning diagnostics that are not usage or lease codes', () => {
    assert.equal(exitCodeFor({ ok: true, diagnostics: [] }), EXIT_OK);
    assert.equal(exitCodeFor({ ok: true, diagnostics: [{ code: 'manifest_invalid' }, { code: 'fresh_timeout' }, { code: 'user_config_ignored' }] }), EXIT_OK);
  });

  it('a missing diagnostic list gives 2 for a failed envelope and 0 for an ok one', () => {
    assert.equal(exitCodeFor({ ok: false }), EXIT_FAILURE);
    assert.equal(exitCodeFor({ ok: false, diagnostics: [] }), EXIT_FAILURE);
    assert.equal(exitCodeFor({ ok: true }), EXIT_OK);
  });
});

describe('the exit codes of check', () => {
  const found = (outcome: string, kind: string, enforcing = true) => ({ outcome, enforcing, verdict: { kind } });
  const ci = { commitHook: false };
  const hook = { commitHook: true };

  it('are 4 for a rule break and 5 when no rule that applies could be checked', () => {
    assert.equal(EXIT_RULE_BREAK, 4);
    assert.equal(EXIT_NOTHING_CHECKED, 5);
  });

  it('give 4 for a redirect and an escalation, in the commit hook too', () => {
    for (const kind of ['redirect', 'escalate']) {
      assert.equal(checkExitCode(found('checked', kind), ci), EXIT_RULE_BREAK);
      assert.equal(checkExitCode(found('checked', kind), hook), EXIT_RULE_BREAK);
    }
  });

  it('give 5 for nothing checked where rules are enforced, and 0 in the commit hook', () => {
    assert.equal(checkExitCode(found('nothing_checked', 'proceed'), ci), EXIT_NOTHING_CHECKED);
    assert.equal(checkExitCode(found('nothing_checked', 'proceed'), hook), EXIT_OK);
  });

  it('give 0 for a clean check, for no rule that applies and where nothing is enforced', () => {
    assert.equal(checkExitCode(found('checked', 'proceed'), ci), EXIT_OK);
    assert.equal(checkExitCode(found('no_rule_applies', 'proceed'), ci), EXIT_OK);
    assert.equal(checkExitCode(found('nothing_checked', 'proceed', false), ci), EXIT_OK);
  });
});

describe('a check that ended without its own exit code', () => {
  it('is known as a commit hook check however its words are ordered', () => {
    for (const argv of [
      ['check', '--staged', '--commit-hook'],
      ['--cwd', 'check-me', 'check', '--commit-hook', '--staged'],
      ['check', '--commit-hook', '--no-such-flag'],
    ]) {
      assert.equal(isCommitHookCheck(argv), true, argv.join(' '));
    }
    for (const argv of [['check', '--staged'], ['find', 'check', '--commit-hook'], ['rules', '--commit-hook'], ['hook', 'stop'], []]) {
      assert.equal(isCommitHookCheck(argv), false, argv.join(' '));
    }
  });

  it('lets a commit go ahead with a warning, unless a code was decided', () => {
    const argv = ['check', '--staged', '--commit-hook'];
    assert.equal(brokenOffExit(argv).code, EXIT_OK);
    assert.match(brokenOffExit(argv).warning ?? '', /was not checked/);
    assert.deepEqual(brokenOffExit(argv, EXIT_RULE_BREAK), { code: EXIT_RULE_BREAK, warning: null });
    assert.deepEqual(brokenOffExit(argv, EXIT_USAGE), { code: EXIT_USAGE, warning: null });
  });

  it('is a failure for every other command line', () => {
    assert.deepEqual(brokenOffExit(['check', '--staged']), { code: EXIT_FAILURE, warning: null });
  });
});
