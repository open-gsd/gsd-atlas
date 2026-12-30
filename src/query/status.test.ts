import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import type { StoreStatus } from '../fact-store/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import type { GovernorStatus } from '../governor/index.ts';
import { createHarness } from './harness.test.ts';
import type { Harness } from './harness.test.ts';
import type { CodeMapState, GuideStatus, IndexerStatusLike, RuleCounts, RuleStatus, StatusPort } from './index.ts';
import { BUG_HINT, HOOK_PORT_HINT, codeMapLines, guideLines, worktreeLines } from './status.ts';

async function world(t: TestContext): Promise<Harness> {
  const harness = await createHarness();
  t.after(() => harness.cleanup());
  return harness;
}

interface Snapshot {
  readonly repo: string | null;
  readonly worktrees: readonly { worktree: string; seq: number; staleCount: number }[];
  readonly states: readonly { worktree: string; state: string; reason: string }[];
  readonly store: { schemaVersion: number; sizeBytes: number; writerLeaseHeld: boolean; rebuilt: boolean };
  readonly indexer: {
    watchMode: string;
    queued: number;
    running: number;
    failed: number;
    reconciling: boolean;
    lastReconcileAt: number | null;
    lastIndexedAt: number | null;
    excluded: { byDefaults: number; byAtlasignore: number } | null;
  } | null;
  readonly governor: { queued: number; running: number; leases: number };
  readonly citations: { filesWithGaps: number };
  readonly tiers: readonly { module: string; grammar: boolean; precise: boolean; platform: boolean }[];
  readonly policy: string;
  readonly health: string;
  readonly reasons: readonly string[];
}

const snapshotOf = (envelope: Envelope): Snapshot => envelope.data as Snapshot;

function statusRequest(h: Harness, args: Record<string, unknown> = {}): Request {
  return { protocol: 1, kind: 'atlas_status', args: { repo: h.dir, ...args }, worktree: h.dir };
}

interface Overrides {
  readonly store?: Partial<StoreStatus>;
  readonly indexer?: Partial<IndexerStatusLike> | null;
  readonly staleCount?: number;
}

/** A healthy set of ports; each test breaks exactly the part it is about. */
function ports(h: Harness, overrides: Overrides = {}): StatusPort {
  const store: StoreStatus = {
    schemaVersion: 1,
    worktrees: [{ worktree: h.dir, seq: 7, stalePaths: overrides.staleCount ?? 0, files: 3, citationGapFiles: 0 }],
    sizeBytes: 4096,
    writerLeaseHeld: true,
    built: true,
    ...overrides.store,
  };
  const indexer: IndexerStatusLike | null =
    overrides.indexer === null
      ? null
      : {
          queued: 0,
          running: 0,
          failed: [],
          lastIndexedAt: 5000,
          watchMode: 'native',
          reconciling: false,
          lastReconcile: { at: 4000 },
          ...overrides.indexer,
        };
  const governor: GovernorStatus = { queued: 1, running: 2, leases: 3, leasedBytes: 4 };
  return {
    store: () => Promise.resolve(store),
    indexer: () => indexer,
    governor: () => governor,
    tiers: () => [
      {
        module: 'typescript',
        tiers: [
          { tier: 'grammar', active: true },
          { tier: 'precise', active: false },
          { tier: 'platform', active: false },
        ],
      },
    ],
    worktreeStates: () => [],
    policy: () => 'off',
  };
}

describe('atlas_status: state from injected ports', () => {
  it('reports the watermark, store, indexer, governor, tiers and the policy mode, with health ok', async (t) => {
    const h = await world(t);

    const envelope = await h.query({ status: ports(h) }).ask(statusRequest(h));

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    assert.equal(envelope.schema, 'gsd-atlas.atlas-status/1');
    assert.deepEqual(snapshotOf(envelope), {
      repo: h.dir,
      worktrees: [{ worktree: h.dir, seq: 7, staleCount: 0 }],
      states: [],
      store: { schemaVersion: 1, sizeBytes: 4096, writerLeaseHeld: true, rebuilt: false },
      // Changed on purpose by quick task 261021-re7: the indexer part gains `excluded`, null until a Reconcile recorded it.
      indexer: { watchMode: 'native', queued: 0, running: 0, failed: 0, reconciling: false, lastReconcileAt: 4000, lastIndexedAt: 5000, excluded: null },
      governor: { queued: 1, running: 2, leases: 3 },
      citations: { filesWithGaps: 0 },
      tiers: [{ module: 'typescript', grammar: true, precise: false, platform: false }],
      policy: 'off',
      health: 'ok',
      reasons: [],
    });
    assert.equal('degraded' in envelope, false);
  });

  it('citations filesWithGaps: the sum of the files with a citation gap over the listed worktrees, 0 and present when there is none', async (t) => {
    const h = await world(t);
    const two: StoreStatus = {
      schemaVersion: 2,
      worktrees: [
        { worktree: h.dir, seq: 7, stalePaths: 0, files: 9, citationGapFiles: 2 },
        { worktree: `${h.dir}-feature`, seq: 3, stalePaths: 0, files: 4, citationGapFiles: 3 },
        { worktree: `${h.dir}-quiet`, seq: 1, stalePaths: 0, files: 1, citationGapFiles: 0 },
      ],
      sizeBytes: 1,
      built: true,
      writerLeaseHeld: true,
    };
    const summed = await h.query({ status: ports(h, { store: two }) }).ask(statusRequest(h));
    assert.deepEqual(snapshotOf(summed).citations, { filesWithGaps: 5 });

    const none = await h.query({ status: ports(h, { store: { worktrees: [] } }) }).ask(statusRequest(h));
    assert.deepEqual(snapshotOf(none).citations, { filesWithGaps: 0 });
  });

  it('gap does not degrade health: a gap is the only finding, and health stays ok with no reason and no degraded code', async (t) => {
    const h = await world(t);
    const store: StoreStatus = {
      schemaVersion: 2,
      worktrees: [{ worktree: h.dir, seq: 7, stalePaths: 0, files: 3, citationGapFiles: 3 }],
      sizeBytes: 1,
      built: true,
      writerLeaseHeld: true,
    };
    const envelope = await h.query({ status: ports(h, { store }) }).ask(statusRequest(h));
    assert.equal(envelope.ok, true);
    assert.equal(snapshotOf(envelope).health, 'ok');
    assert.deepEqual(snapshotOf(envelope).reasons, []);
    assert.deepEqual(snapshotOf(envelope).citations, { filesWithGaps: 3 });
    assert.equal('degraded' in envelope, false);
    assert.deepEqual(envelope.diagnostics, [], 'a count only: no note, no file name');
  });

  it('a daemon without an Indexer reports indexer null and is still ok', async (t) => {
    const h = await world(t);

    const envelope = await h.query({ status: ports(h, { indexer: null }) }).ask(statusRequest(h));

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    assert.equal(snapshotOf(envelope).indexer, null);
    assert.equal(snapshotOf(envelope).health, 'ok');
  });
});

describe('atlas_status health: degraded, with the reasons from a fixed list', () => {
  const CASES: readonly (readonly [string, Overrides, string | undefined])[] = [
    ['follower', { store: { writerLeaseHeld: false } }, 'follower'],
    ['rebuilding', { store: { rebuiltAfterCorruption: { movedTo: '/somewhere/old.db', at: 9 } } }, 'rebuilding'],
    ['reconciling', { indexer: { reconciling: true } }, 'reconciling'],
    ['stale_files', { staleCount: 2 }, 'stale'],
    ['watch_fallback', { indexer: { watchMode: 'reconcile-only' } }, undefined],
    ['indexer_failures', { indexer: { failed: [{ worktree: '/r', path: 'src/secret/failed.ts' }] } }, undefined],
  ];

  for (const [reason, overrides, code] of CASES) {
    it(`${reason}: health is degraded with that reason${code === undefined ? '' : ` and the degraded code ${code}`}`, async (t) => {
      const h = await world(t);

      const envelope = await h.query({ status: ports(h, overrides) }).ask(statusRequest(h));

      assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
      assert.equal(snapshotOf(envelope).health, 'degraded');
      assert.deepEqual(snapshotOf(envelope).reasons, [reason]);
      if (code === undefined) assert.equal('degraded' in envelope, false, 'this reason has no degraded code');
      else assert.deepEqual(envelope.degraded, [code]);
    });
  }

  it('several reasons combine in the fixed order', async (t) => {
    const h = await world(t);
    const broken = ports(h, {
      store: { writerLeaseHeld: false, rebuiltAfterCorruption: { movedTo: '/x', at: 1 } },
      indexer: { reconciling: true, watchMode: 'reconcile-only', failed: [{ worktree: '/r', path: 'a.ts' }] },
      staleCount: 1,
    });

    const envelope = await h.query({ status: broken }).ask(statusRequest(h));

    assert.deepEqual(snapshotOf(envelope).reasons, ['follower', 'rebuilding', 'reconciling', 'stale_files', 'watch_fallback', 'indexer_failures']);
    assert.deepEqual(envelope.degraded, ['stale', 'follower', 'reconciling', 'rebuilding'], 'degraded codes keep the order of the closed vocabulary');
  });
});

describe('atlas_status hints at a bug report (plan 03-32, DIAGNOSTICS 9.1)', () => {
  const HINT = 'something went wrong; run gsd-atlas bug';

  it('hint after corruption rebuild: a store that was rebuilt carries the fixed hint, and health still says why', async (t) => {
    const h = await world(t);

    const envelope = await h.query({ status: ports(h, { store: { rebuiltAfterCorruption: { movedTo: '/private/old-store.db', at: 9 } } }) }).ask(statusRequest(h));

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    assert.deepEqual(envelope.hints, [HINT]);
    assert.equal(BUG_HINT, HINT);
    assert.deepEqual(snapshotOf(envelope).reasons, ['rebuilding']);
    assert.equal(JSON.stringify(envelope).includes('old-store'), false, 'the hint is a fixed sentence and names no path');
  });

  it('hint after internal error: the recorder port says one of the last answers was an internal error', async (t) => {
    const h = await world(t);
    const flagged: StatusPort = { ...ports(h), recentInternalError: () => true };

    const envelope = await h.query({ status: flagged }).ask(statusRequest(h));

    assert.equal(envelope.ok, true);
    assert.deepEqual(envelope.hints, [HINT]);
    assert.equal(snapshotOf(envelope).health, 'ok', 'the hint does not change health or add a reason');
    assert.equal('degraded' in envelope, false);
  });

  it('no hint when healthy: a store that was not rebuilt and a recorder without an internal error add nothing', async (t) => {
    const h = await world(t);

    const plain = await h.query({ status: ports(h) }).ask(statusRequest(h));
    assert.equal('hints' in plain, false);

    const quiet: StatusPort = { ...ports(h), recentInternalError: () => false };
    const checked = await h.query({ status: quiet }).ask(statusRequest(h));
    assert.equal('hints' in checked, false);
  });

  it('a recorder port that throws is treated as no internal error', async (t) => {
    const h = await world(t);
    const broken: StatusPort = {
      ...ports(h),
      recentInternalError: () => {
        throw new Error('the recorder is gone');
      },
    };

    const envelope = await h.query({ status: broken }).ask(statusRequest(h));

    assert.equal(envelope.ok, true);
    assert.equal('hints' in envelope, false);
  });
});

describe('atlas_status reports state, not benefit or content', () => {
  it('value-statistics scan: no source text, no paths beyond the repository root, none of tokens, saved, avoided or calls', async (t) => {
    const h = await world(t);
    await h.addFile('src/secret/hidden.ts', 'export function hiddenSourceMarker() {}\n', [{ name: 'hiddenSourceMarker', line: 0, col: 16 }]);
    const busy = ports(h, {
      staleCount: 3,
      indexer: { failed: [{ worktree: h.dir, path: 'src/secret/failed.ts' }], reconciling: true },
      store: { rebuiltAfterCorruption: { movedTo: '/private/old-store.db', at: 9 } },
    });

    const envelope = await h.query({ status: busy }).ask(statusRequest(h));

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    const serialized = JSON.stringify(envelope.data);
    // As JSON writes it: a Windows path has its backslashes doubled (found by plan 02-26 on Windows CI).
    const rootAsJson = JSON.stringify(h.dir).slice(1, -1);
    assert.equal(serialized.includes(rootAsJson), true, 'the repository root is the one path it names');
    const withoutRoot = serialized.replaceAll(rootAsJson, '<root>');
    for (const word of ['tokens', 'saved', 'avoided', 'calls']) assert.equal(withoutRoot.includes(word), false, word);
    for (const leak of ['hiddenSourceMarker', 'secret', 'failed.ts', 'old-store', '.ts']) assert.equal(withoutRoot.includes(leak), false, leak);
    assert.equal(withoutRoot.includes('/'), false, 'no path other than the repository root appears');
    assert.equal('untrusted_text' in envelope, false);
    assert.equal('citations' in envelope, false);
  });

  it('without a status port the tool answers unavailable instead of throwing', async (t) => {
    const h = await world(t);

    const envelope = await h.query().ask(statusRequest(h));

    assert.equal(envelope.ok, false);
    assert.equal(envelope.schema, 'gsd-atlas.error/1');
    assert.equal(envelope.diagnostics[0]?.code, 'unavailable');
  });

  it('rejects unknown extra arguments with invalid_args', async (t) => {
    const h = await world(t);

    const envelope = await h.query({ status: ports(h) }).ask(statusRequest(h, { surprise: true }));

    assert.equal(envelope.ok, false);
    assert.equal(envelope.diagnostics[0]?.code, 'invalid_args');
  });

  it('a port that throws becomes an unavailable envelope', async (t) => {
    const h = await world(t);
    const broken: StatusPort = { ...ports(h), store: () => Promise.reject(new Error('the store is gone')) };

    const envelope = await h.query({ status: broken }).ask(statusRequest(h));

    assert.equal(envelope.ok, false);
    assert.equal(envelope.diagnostics[0]?.code, 'unavailable');
    assert.equal(JSON.stringify(envelope).includes('the store is gone'), false, 'the port error text is not echoed');
  });
});

describe('atlas_status: how many files the index left out (quick task 261021-re7, D-03)', () => {
  it('reports the counts of the last Reconcile as numbers only, and null before any Reconcile recorded them', async (t) => {
    const h = await world(t);
    const withCounts = await h
      .query({ status: ports(h, { indexer: { lastReconcile: { at: 4000, excluded: { byDefaults: 12, byAtlasignore: 3 } } } }) })
      .ask(statusRequest(h));
    assert.deepEqual(snapshotOf(withCounts).indexer?.excluded, { byDefaults: 12, byAtlasignore: 3 });

    const before = await h.query({ status: ports(h, { indexer: { lastReconcile: null } }) }).ask(statusRequest(h));
    assert.equal(snapshotOf(before).indexer?.excluded, null);
    assert.equal(snapshotOf(before).indexer?.lastReconcileAt, null);

    const none = await h.query({ status: ports(h, { indexer: null }) }).ask(statusRequest(h));
    assert.equal(snapshotOf(none).indexer, null);
  });

  it('the counts add no health reason and no degraded code: a repository that hides many files stays ok', async (t) => {
    const h = await world(t);
    const envelope = await h
      .query({ status: ports(h, { indexer: { lastReconcile: { at: 4000, excluded: { byDefaults: 99999, byAtlasignore: 99999 } } } }) })
      .ask(statusRequest(h));
    assert.equal(snapshotOf(envelope).health, 'ok');
    assert.deepEqual(snapshotOf(envelope).reasons, []);
    assert.equal('degraded' in envelope, false);
  });

  it('holds no path: the envelope text has only the numbers', async (t) => {
    const h = await world(t);
    const envelope = await h
      .query({ status: ports(h, { indexer: { lastReconcile: { at: 4000, excluded: { byDefaults: 1, byAtlasignore: 2 } } } }) })
      .ask(statusRequest(h));
    const excluded = snapshotOf(envelope).indexer?.excluded;
    assert.deepEqual(Object.keys(excluded ?? {}).sort(), ['byAtlasignore', 'byDefaults']);
    for (const value of Object.values(excluded ?? {})) assert.equal(Number.isSafeInteger(value), true);
  });
});

const GUIDE: GuideStatus = {
  profile: 'unconfirmed',
  advising_only: true,
  difference: [],
  hook_port: 'listening',
  hook_refusals: { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null },
  host: { transport: 'unix-socket', pid: 42, started_at: '2026-12-22T12:00:00.000Z', previous: null },
  outages: { count: 0, last_reason: null, last_at: null, since: null, pending: { count: 0, last_reason: null, last_at: null, since: null } },
};

/** The healthy ports, on a resident host. */
const resident = (h: Harness, guide: Partial<GuideStatus> = {}): StatusPort => ({
  ...ports(h),
  guide: () => Promise.resolve({ ...GUIDE, ...guide }),
});

const guideOf = async (h: Harness, port: StatusPort): Promise<GuideStatus> => {
  const envelope = await h.query({ status: port }).ask(statusRequest(h));
  assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
  return (envelope.data as { guide: GuideStatus }).guide;
};

describe('status: the resident host part', () => {
  it('status shows unconfirmed, advising only', async (t) => {
    const h = await world(t);
    const guide = await guideOf(h, resident(h));
    assert.equal(guide.profile, 'unconfirmed');
    assert.equal(guide.advising_only, true);
    assert.equal(guideLines(guide)[0], 'profile unconfirmed: Atlas is advising only');
  });

  it('shows a changed profile with the field that differs', async (t) => {
    const h = await world(t);
    const difference = [{ field: 'node_floor', confirmed: '>=20', proposed: '>=22' }];
    const guide = await guideOf(h, resident(h, { profile: 'changed', advising_only: false, difference }));
    assert.deepEqual(guide.difference, difference);
    assert.equal(guideLines(guide)[0], 'profile changed since a person confirmed it, and the confirmed one applies: node_floor >=20 -> >=22');
    assert.equal(guideLines({ ...guide, profile: 'confirmed', difference: [] })[0], 'profile confirmed');
  });

  it('says that a change to the profile waits for a person', () => {
    const waiting: GuideStatus = { ...GUIDE, profile: 'confirmed', advising_only: false, pending: 'no_concept' };
    assert.equal(guideLines(waiting)[0], 'profile confirmed; a change to it waits for a person (no_concept), and the committed one applies');
    assert.match(guideLines({ ...waiting, profile: 'changed' })[0] ?? '', /^profile changed .*; a change to it waits for a person \(no_concept\)/);
  });

  it('shows a declared range that is the only difference, with both values', async (t) => {
    const h = await world(t);
    const difference = [{ field: 'typescript_declared', confirmed: '^6.0.3', proposed: '^7.0.0' }];
    const guide = await guideOf(h, resident(h, { profile: 'changed', advising_only: false, difference }));
    assert.equal(
      guideLines(guide)[0],
      'profile changed since a person confirmed it, and the confirmed one applies: typescript_declared ^6.0.3 -> ^7.0.0',
    );
  });

  it('says when the hook port is in use', async (t) => {
    const h = await world(t);
    const guide = await guideOf(h, resident(h, { hook_port: 'in_use' }));
    assert.equal(guide.hook_port, 'in_use');
    assert.match(guideLines(guide)[1] ?? '', /hook port in use, so hooks do not reach this host/);
  });

  it('says which hook calls the host refused, since when, and what to do about it', async (t) => {
    const h = await world(t);
    const last_at = '2026-12-22T12:30:00.000Z';
    const hook_refusals = { token_rejected: 3, token_unreadable: 1, malformed: 2, last_at };
    const guide = await guideOf(h, resident(h, { hook_refusals }));
    assert.deepEqual(guide.hook_refusals, hook_refusals);
    assert.equal(
      guideLines(guide)[2],
      `hook calls this host refused: 3 with a wrong token, 1 while the token file held no token, 2 that it could not read as an edit; last at ${last_at}. Nothing was checked for them. Run gsd-atlas init to give the hooks the current token`,
    );
    const one = guideLines({ ...guide, hook_refusals: { token_rejected: 0, token_unreadable: 0, malformed: 1, last_at } });
    assert.match(one[2] ?? '', /^hook calls this host refused: 1 that it could not read as an edit; last at /);
    assert.equal(one.length, 4, 'the outages stay last');
  });

  it('says that the hook port is outside the range and to run init, while the host stays healthy', async (t) => {
    const h = await world(t);
    const envelope = await h.query({ status: resident(h, { hook_port_hint: HOOK_PORT_HINT }) }).ask(statusRequest(h));
    const snapshot = envelope.data as { health: string; reasons: readonly string[]; guide: GuideStatus };
    assert.equal(snapshot.health, 'ok');
    assert.deepEqual(snapshot.reasons, []);
    assert.equal(snapshot.guide.hook_port_hint, HOOK_PORT_HINT);
    assert.match(HOOK_PORT_HINT, /^hook_port_outside_range: .*Run gsd-atlas init/);
    // Right after the line of the host, which says where the port stands.
    assert.equal(guideLines(snapshot.guide)[2], HOOK_PORT_HINT);
  });

  it('has no word of a range while the host says nothing of one', async (t) => {
    const h = await world(t);
    const guide = await guideOf(h, resident(h));
    assert.equal(guide.hook_port_hint, undefined);
    assert.ok(!guideLines(guide).some((line) => line.includes('hook_port_outside_range')));
  });

  it('writes one line each for the profile, the host and the outages', async (t) => {
    const h = await world(t);
    assert.deepEqual(guideLines(await guideOf(h, resident(h))), [
      'profile unconfirmed: Atlas is advising only',
      'host pid 42 (unix-socket) since 2026-12-22T12:00:00.000Z, hook port listening; no host before it is known',
      'outages: none told to a session by this host',
    ]);
    const after = guideLines({
      ...GUIDE,
      host: { ...GUIDE.host, previous: { started_at: '2026-12-22T09:00:00.000Z', exit: 'none_recorded' } },
      outages: { ...GUIDE.outages, count: 2, last_reason: 'host_died', last_at: '2026-12-22T12:00:00.000Z', since: '2026-12-22T09:00:00.000Z' },
    });
    assert.match(after[1] ?? '', /the host before it, started 2026-12-22T09:00:00\.000Z, recorded no exit$/);
    assert.equal(after[2], 'outages told to a session by this host: 2, last host_died at 2026-12-22T12:00:00.000Z, no host from 2026-12-22T09:00:00.000Z');
    const stopped = { started_at: '2026-12-22T09:00:00.000Z', exit: { at: '2026-12-22T10:00:00.000Z', reason: 'drain' } };
    assert.match(guideLines({ ...GUIDE, host: { ...GUIDE.host, previous: stopped } })[1] ?? '', /the host before it ended \(drain\) at 2026-12-22T10:00:00\.000Z$/);
  });

  it('names the outages no session has been told of yet, last, and only while some wait', async (t) => {
    const h = await world(t);
    const last_at = '2026-12-22T12:00:00.000Z';
    const pending = { count: 2, last_reason: 'timeout', last_at, since: null };
    const lines = guideLines(await guideOf(h, resident(h, { outages: { ...GUIDE.outages, pending } })));
    assert.deepEqual(lines, [...guideLines(GUIDE), `outages no session has been told of yet: 2, last timeout at ${last_at}`]);
    const since = '2026-12-22T09:00:00.000Z';
    assert.equal(
      guideLines({ ...GUIDE, outages: { ...GUIDE.outages, pending: { ...pending, since } } }).at(-1),
      `outages no session has been told of yet: 2, last timeout at ${last_at}, no host from ${since}`,
    );
  });

  it('names the last outage told when this host has told none', () => {
    const last_at = '2026-12-22T12:00:00.000Z';
    const since = '2026-12-22T09:00:00.000Z';
    const none = 'outages: none told to a session by this host';
    const outages = { ...GUIDE.outages, last_reason: 'host_died', last_at };
    assert.equal(guideLines({ ...GUIDE, outages }).at(-1), `${none}; the last one told was host_died at ${last_at}`);
    assert.equal(guideLines({ ...GUIDE, outages: { ...outages, since } }).at(-1), `${none}; the last one told was host_died at ${last_at}, no host from ${since}`);
    assert.equal(guideLines(GUIDE).at(-1), none);
  });

  it('carries no guide part on a host that is not resident, or whose port throws', async (t) => {
    const h = await world(t);
    for (const port of [ports(h), { ...ports(h), guide: () => Promise.reject(new Error('unreadable')) }]) {
      const envelope = await h.query({ status: port }).ask(statusRequest(h));
      assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
      assert.equal('guide' in (envelope.data as object), false);
    }
  });
});

const RULES: RuleStatus = {
  enforced: 5,
  advice: 1,
  facts: { state: 'ready', read_at: '2026-12-23T00:00:00.000Z', failed: [] },
  unreadable: [],
  pending: [],
  review: [],
  ended: [],
  drafts: [],
  sources_failed: [],
};

/** The lines between the profile's and the host's: the rules part. */
const ruleLinesOf = (guide: GuideStatus): string[] => {
  const lines = guideLines(guide);
  return lines.slice(1, lines.findIndex((line) => line.startsWith('host pid ')));
};

describe('status: the rules part', () => {
  const confirmed: GuideStatus = { ...GUIDE, profile: 'confirmed', advising_only: false };
  const facts = (given: Partial<NonNullable<RuleStatus['facts']>>): string[] =>
    ruleLinesOf({ ...confirmed, rules: { ...RULES, facts: { state: 'ready', read_at: null, failed: [], ...given } } });

  it('is in atlas_status and counts the rules, with no line for what there is none of', async (t) => {
    const h = await world(t);
    const guide = await guideOf(h, resident(h, { ...confirmed, rules: RULES }));
    assert.deepEqual(guide.rules, RULES);
    assert.deepEqual(ruleLinesOf(guide), ['rules: 5 enforced, 1 advice only', 'Node facts: ready, read 2026-12-23']);
  });

  it('an exception whose fact changed is listed for review', () => {
    const rules = { ...RULES, review: ['repo/frobnicate'], ended: ['repo/old', 'shared/older'], drafts: ['okf/atlas/drafts/next.md'] };
    assert.deepEqual(ruleLinesOf({ ...confirmed, rules }).slice(2), [
      'drafts that wait for approval: okf/atlas/drafts/next.md',
      'exceptions to review, because the fact behind them changed: repo/frobnicate',
      'exceptions that ended: repo/old, shared/older',
    ]);
  });

  it('says where the facts stand', () => {
    assert.equal(facts({ state: 'building' })[1], 'Node facts: being downloaded');
    assert.equal(facts({ state: 'off' })[1], 'Node facts: download turned off');
    assert.equal(facts({ state: 'missing' })[1], 'Node facts: missing, none has been downloaded');
    const failed = [{ source: 'https://example.invalid/index.json', reason: 'offline' }];
    assert.equal(facts({ state: 'missing', failed })[1], 'Node facts: missing; https://example.invalid/index.json failed (offline)');
  });

  it('lists a source that failed once', () => {
    const failed = [{ source: 'https://example.invalid/index.json', reason: 'offline' }];
    const sources_failed = [...failed, { source: 'shared', reason: 'folder_missing' }];
    const missing = ruleLinesOf({ ...confirmed, rules: { ...RULES, facts: { state: 'missing', read_at: null, failed }, sources_failed } });
    assert.deepEqual(missing.slice(2), ['source failed: shared (folder_missing)']);
    const ready = ruleLinesOf({ ...confirmed, rules: { ...RULES, facts: { state: 'ready', read_at: null, failed }, sources_failed } });
    assert.deepEqual(ready.slice(2), ['source failed: https://example.invalid/index.json (offline)', 'source failed: shared (folder_missing)']);
  });

  it('holds only the unreadable files without a profile', () => {
    const rules = { ...RULES, enforced: 0, advice: 0, facts: undefined, unreadable: [{ path: 'okf/a.md', problem: 'no_frontmatter' }] };
    assert.deepEqual(ruleLinesOf({ ...GUIDE, rules }), ['rule files that cannot be read: 1', 'cannot read okf/a.md (no_frontmatter)']);
  });
});

describe('status: the agent hosts that were heard', () => {
  const seen = '2026-12-23T10:00:00.000Z';
  const lines = (claude: string | null, codex: string | null): string[] =>
    guideLines({ ...GUIDE, surfaces: { claude_code: { last_seen: claude }, codex: { last_seen: codex } } }).slice(2, 4);

  it('says when each was last seen, and for Codex how a new hook is trusted', () => {
    assert.deepEqual(lines(null, null), ['Claude Code: not seen yet', 'Codex: not seen yet; it runs a new hook only after it is trusted with /hooks']);
    assert.deepEqual(lines(seen, seen), [`Claude Code: last seen ${seen}`, `Codex: last seen ${seen}`]);
  });
});

const COUNTS: RuleCounts = { recording: true, verdicts: {}, findings: {}, unchecked: {} };

/** The lines about the counts: those between the profile's and the host's. */
const countLinesOf = (counts: Partial<RuleCounts>): string[] => ruleLinesOf({ ...GUIDE, counts: { ...COUNTS, ...counts } });

describe('status: the counts part', () => {
  it('says that there is no count yet', () => {
    assert.deepEqual(countLinesOf({}), ['rule counts: none yet']);
  });

  it('says why nothing is recorded', () => {
    assert.deepEqual(countLinesOf({ recording: false, reason: 'disabled' }), ['rule counts: not recording (disabled)']);
  });

  it('gives verdicts by moment, what was followed and overruled, and the unchecked by reason', () => {
    const lines = countLinesOf({
      verdicts: { commit: { redirect: 1 }, before_edit: { redirect: 2, proceed: 3 }, asked: { proceed: 1 } },
      findings: {
        api_availability: { followed_first_time: 3, followed_after_redirect: 1, person_allowed: 1 },
        authored: { followed_first_time: 1, reached_commit: 2, rule_lowered: 1, advice_committed_unchanged: 4 },
      },
      unchecked: { sdk_facts_missing: 1, parse_failed: 2 },
    });
    assert.deepEqual(lines, [
      'rule verdicts: before an edit: 3 proceed, 2 redirect; at a commit: 1 redirect; when asked: 1 proceed',
      'rules followed: 4 at once, 1 after a redirect; breaks that reached a commit: 2',
      'a person overruled a rule: 2 (uses allowed 1, rules lowered 1)',
      'advice committed unchanged: 4',
      'rules not checked: parse_failed 2, sdk_facts_missing 1',
    ]);
  });

  it('keeps the counts it has, and says that some are missing', () => {
    const lines = countLinesOf({ recording: false, reason: 'queue_full', verdicts: { stop: { escalate: 1 } } });
    assert.deepEqual([lines[0], lines[1], lines.at(-1)], [
      'rule counts: not recording (queue_full)',
      'rule verdicts: at stop: 1 escalate',
      'rules not checked: none',
    ]);
  });
});

describe('atlas_status worktree states (ADR 65)', () => {
  const root = (name: string): string => `/work/repo/${name}`;
  const withStates = (h: Harness, states: ReturnType<StatusPort['worktreeStates']>): StatusPort => ({
    ...ports(h),
    worktreeStates: () => states,
  });
  const asked = { worktree: root('main'), state: 'awake', reason: 'requested' } as const;
  const resting = { worktree: root('wt-a'), state: 'asleep', reason: 'not_used_yet' } as const;

  it('each known worktree is listed with its state and reason, under its full root', async (t) => {
    const h = await world(t);

    const envelope = await h.query({ status: withStates(h, [asked, resting]) }).ask(statusRequest(h));

    assert.deepEqual(snapshotOf(envelope).states, [asked, resting]);
  });

  it('a sleeping worktree is no fault', async (t) => {
    const h = await world(t);
    const all = [resting, { ...resting, worktree: root('wt-b') }];

    const envelope = await h.query({ status: withStates(h, all) }).ask(statusRequest(h));

    assert.equal(snapshotOf(envelope).health, 'ok');
    assert.deepEqual(snapshotOf(envelope).reasons, []);
    assert.equal('degraded' in envelope, false);
  });

  it('a worktree that could not be woken adds worktree_failed and leaves the others as they are', async (t) => {
    const h = await world(t);
    const failed = { worktree: root('wt-b'), state: 'asleep', reason: 'wake_failed' } as const;

    const envelope = await h.query({ status: withStates(h, [asked, resting, failed]) }).ask(statusRequest(h));

    assert.equal(snapshotOf(envelope).health, 'degraded');
    assert.deepEqual(snapshotOf(envelope).reasons, ['worktree_failed']);
    assert.equal('degraded' in envelope, false, 'this reason has no degraded code');
    assert.deepEqual(snapshotOf(envelope).states, [asked, resting, failed]);
  });

  it('the text form is one line for each worktree: its name, its state and why', () => {
    const lines = worktreeLines([
      asked,
      resting,
      { worktree: root('wt-b'), state: 'asleep', reason: 'wake_failed' },
      { worktree: root('wt-c'), state: 'asleep', reason: 'follower' },
      { worktree: root('wt-d'), state: 'waking', reason: 'requested' },
      { worktree: root('wt-e'), state: 'awake', reason: 'git_unreadable' },
    ]);

    assert.deepEqual(lines, [
      'main: awake (asked about)',
      'wt-a: asleep (not used yet)',
      'wt-b: asleep (could not be woken)',
      'wt-c: asleep (another process holds the writer)',
      'wt-d: waking (asked about)',
      'wt-e: awake (git cannot read it)',
    ]);
  });
});

const CODE_MAP: CodeMapState = {
  back_ends: [{ id: 'alpha', state: 'ready', version: '1.2.3', tiers: ['grammar', 'precise'], synced: 'current', watermark: 12 }],
  routing: [
    { kind: 'definitions', languages: ['typescript', 'javascript'], back_ends: ['alpha'] },
    { kind: 'dead_code', languages: ['typescript', 'javascript'], back_ends: [] },
  ],
};

describe('atlas_status: the Code Map', () => {
  it('carries code_map for the asked worktree when the port gives it', async (t) => {
    const h = await world(t);
    const asked: string[] = [];
    const codeMap = (worktree: string) => {
      asked.push(worktree);
      return Promise.resolve(CODE_MAP);
    };

    const envelope = await h.query({ status: { ...ports(h), codeMap } }).ask(statusRequest(h));

    assert.deepEqual((envelope.data as { code_map?: CodeMapState }).code_map, CODE_MAP);
    assert.deepEqual(asked, [h.dir]);
    assert.equal(snapshotOf(envelope).health, 'ok', 'the Code Map adds no health reason');
  });

  it('answers without code_map when the port fails, and does not repeat its text', async (t) => {
    const h = await world(t);
    const codeMap = () => Promise.reject(new Error('/Users/someone/graph.db'));

    const envelope = await h.query({ status: { ...ports(h), codeMap } }).ask(statusRequest(h));

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    assert.equal('code_map' in (envelope.data as object), false);
    assert.equal(JSON.stringify(envelope).includes('someone'), false);
  });
});

describe('status: the lines of the Code Map', () => {
  const [alpha] = CODE_MAP.back_ends as readonly [CodeMapState['back_ends'][number]];
  const linesOf = (over: Partial<typeof alpha>): string[] => codeMapLines({ ...CODE_MAP, back_ends: [{ ...alpha, ...over }] });

  it('says each back-end in words, then which questions it answers', () => {
    assert.deepEqual(codeMapLines(CODE_MAP), [
      'code map: alpha 1.2.3: grammar and precise tiers, no change waits to be read',
      'code map: Atlas asks alpha about definitions',
      'code map: Atlas has no part for dead code',
    ]);
    assert.equal(linesOf({ state: 'behind', synced: 'behind', tiers: ['grammar'] })[0], 'code map: alpha 1.2.3: grammar tier, can be behind the files');
    assert.equal(
      linesOf({ synced: 'none', as_of: 'last_request' })[0],
      'code map: alpha 1.2.3: grammar and precise tiers, has not read the files, as it was at the last use of the worktree',
    );
  });

  it('gives words for a state that is not ready and for why a back-end failed, never a bare code', () => {
    const off = { version: null, tiers: [], synced: 'none', watermark: null } as const;
    assert.equal(linesOf({ ...off, state: 'not_installed' })[0], 'code map: alpha: not installed');
    assert.equal(linesOf({ ...off, state: 'failed', reason: 'internal_error' })[0], 'code map: alpha: failed, because of an internal error');
    assert.equal(linesOf({ ...off, state: 'failed', reason: 'no_index' })[0], 'code map: alpha: failed, because it has no index for this worktree');
    assert.equal(linesOf({ ...off, state: 'failed', reason: 'closed' })[0], 'code map: alpha: failed, because it was closed');
  });

  it('names the languages only where they differ, and the back-end asked beside the answer', () => {
    const lines = codeMapLines({
      back_ends: [],
      routing: [
        { kind: 'impact', languages: ['typescript'], back_ends: ['codegraph', 'alpha'], shadow: 'alpha' },
        { kind: 'impact', languages: ['javascript'], back_ends: ['alpha'] },
      ],
    });
    assert.deepEqual(lines, [
      'code map: Atlas asks codegraph, then alpha, about impact (typescript), and also asks alpha, to compare',
      'code map: Atlas asks alpha about impact (javascript)',
    ]);
  });

  it('are eight at most', () => {
    const routing = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((name) => ({ kind: name, languages: ['typescript'], back_ends: [name] }));
    const lines = codeMapLines({ back_ends: CODE_MAP.back_ends, routing });
    assert.equal(lines.length, 8);
    assert.equal(lines.at(-1), 'code map: 4 more lines, which `gsd-atlas status --json` gives');
  });
});
