// When an outage counts as told (WR-05): only once the reply that names it was delivered. Until then it waits in the
// log for the next session start, whatever happens to the reply, the client or this host.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { pollUntil, within } from '../../scripts/test-helpers/child-lines.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { appendOutage, hostPaths, lastToldOutage, pendingOutages, readToken, serveHostSocket } from '../host-transport/index.ts';
import type { HostPaths, OutageReason } from '../host-transport/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { composeGuide } from './guide.ts';
import type { HostGuide } from './guide.ts';
import type { RequestContext } from './types.ts';

/** Test-only ceiling, so that something which never happens fails its case and does not hang it. */
const CEILING_MS = 10_000;

const at = (second: number): string => new Date(Date.parse('2026-01-02T03:04:05.000Z') + second * 1_000).toISOString();

interface World {
  readonly paths: HostPaths;
  readonly guide: HostGuide;
  /** A Guide of its own on the same host directory, as a host that starts later composes one. */
  another(): HostGuide;
  outage(second: number, reason?: OutageReason): void;
}

function makeWorld(t: TestContext): World {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: path.join(tmp.path, 'cache'), majorVersion: 0, platform: process.platform, tmpDir: '/tmp' });
  const worktree = path.join(tmp.path, 'repo');
  fs.mkdirSync(worktree);
  const guides: HostGuide[] = [];
  const another = (): HostGuide => {
    const guide = composeGuide({
      stateDir: path.join(tmp.path, `state-${String(guides.length)}`),
      clock: systemClock,
      cwd: worktree,
      query: () => assert.fail('a session event asks no code tool'),
      resolveRepo: async () => ({ worktree, identity: { rootCommit: null }, tree: { readText: async () => ({ kind: 'missing' }) } }) as never,
      freshness: async () => 'fresh',
      outageLog: paths,
    });
    guides.push(guide);
    return guide;
  };
  t.after(async () => {
    for (const guide of guides) await guide.close();
    if (path.dirname(paths.socket) !== paths.dir) fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });
  return { paths, guide: another(), another, outage: (second, reason = 'timeout') => appendOutage(paths, { surface: 'hook', reason, at: at(second) }) };
}

const sessionStart = (id: string) => ({
  protocol: PROTOCOL_VERSION,
  kind: 'tell',
  args: { id, kind: 'session_start', session: { surface: 'claude-code', session_id: id, caller: 'agent', worktree: '/work/demo' } },
});

/** Tell `guide` of a session start whose reply is delivered, or not, when the test says so. */
function start(guide: HostGuide, id: string): { readonly reply: Promise<Envelope>; settle(delivered: boolean): Promise<void> } {
  let resolve = (_delivered: boolean): void => {};
  const delivered = new Promise<boolean>((done) => (resolve = done));
  const context: RequestContext = { origin: 'hook', allowBuild: false, delivered };
  return {
    reply: guide.tell(sessionStart(id), context),
    async settle(value) {
      resolve(value);
      await new Promise((done) => setImmediate(done));
    },
  };
}

const contextOf = (reply: Envelope): string => {
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return (reply.data as { readonly context?: string }).context ?? '';
};
const TOLD = (times: number): RegExp => new RegExp(`Atlas gave no answer ${String(times)} times? \\(`);
const counted = ({ guide }: { readonly guide: HostGuide }): readonly [told: number, pending: number] => {
  const { count, pending } = guide.outageCounts();
  return [count, pending.count];
};

describe('an outage counts as told', () => {
  test('when the reply that names it was delivered, and is then told to nobody else', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    const first = start(world.guide, 'one');
    assert.match(contextOf(await first.reply), TOLD(1));
    assert.deepEqual(counted(world), [0, 1], 'the reply is on its way');
    assert.equal(lastToldOutage(world.paths), undefined);

    await first.settle(true);
    assert.deepEqual(counted(world), [1, 0]);
    assert.equal(lastToldOutage(world.paths)?.at, at(1));
    const next = start(world.guide, 'two');
    assert.doesNotMatch(contextOf(await next.reply), /gave no answer/);
  });

  test('not when the reply was not delivered: it waits again, and the next session start is told', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    world.outage(2, 'connect_failed');
    const lost = start(world.guide, 'one');
    assert.match(contextOf(await lost.reply), TOLD(2));
    await lost.settle(false);
    assert.deepEqual(counted(world), [0, 2]);
    assert.equal(lastToldOutage(world.paths), undefined);
    assert.equal(world.guide.outageCounts().last_reason, null);

    // The same event sent again, as a client does after a broken connection, is a session start like any other.
    const again = start(world.guide, 'one');
    assert.match(contextOf(await again.reply), TOLD(2));
    await again.settle(true);
    assert.deepEqual(counted(world), [2, 0]);
  });

  test('once, when session starts overlap: each names what no other reply is carrying', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    const one = start(world.guide, 'one');
    await one.reply;
    world.outage(2);
    const two = start(world.guide, 'two');
    assert.match(contextOf(await two.reply), TOLD(1));
    const three = start(world.guide, 'three');
    assert.doesNotMatch(contextOf(await three.reply), /gave no answer/);
    assert.deepEqual(counted(world), [0, 2]);

    await two.settle(true);
    assert.deepEqual(counted(world), [1, 1]);
    await one.settle(false);
    assert.deepEqual(pendingOutages(world.paths).map((each) => each.at), [at(1)]);
    const four = start(world.guide, 'four');
    assert.match(contextOf(await four.reply), TOLD(1));
    await four.settle(true);
    assert.deepEqual(counted(world), [2, 0]);
  });

  test('without the ones logged while its reply was on the way, also when the log then passed its cap', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    const first = start(world.guide, 'one');
    await first.reply;
    for (let second = 2; second <= 101; second += 1) world.outage(second);
    await first.settle(true);
    assert.deepEqual(counted(world), [1, 100]);
    assert.equal(pendingOutages(world.paths)[0]?.at, at(2));
    const next = start(world.guide, 'two');
    assert.match(contextOf(await next.reply), TOLD(100));
  });

  test('one for one when two lines are the same', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    const first = start(world.guide, 'one');
    await first.reply;
    world.outage(1);
    await first.settle(true);
    assert.deepEqual(counted(world), [1, 1]);
  });

  test('not when the host ends before it knows: the next host tells it', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    await start(world.guide, 'one').reply;
    const successor = world.another();
    assert.deepEqual(counted({ guide: successor }), [0, 1]);
    assert.match(contextOf(await start(successor, 'two').reply), TOLD(1));
  });

  test('not when the answer became an error, however well that was delivered', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    const failing = start(world.guide, 'one');
    // The ledger is open and closes under the request, so that the verdict, which holds the note, can not be stored.
    const closing = world.guide.close();
    const outcome = await failing.reply.then(
      (reply) => reply.ok,
      () => false,
    );
    await closing;
    await failing.settle(true);
    assert.equal(outcome, false);
    assert.deepEqual(counted(world), [0, 1]);
  });

  test('as soon as the reply is returned, in a process that has no connection to lose', async (t) => {
    const world = makeWorld(t);
    world.outage(1);
    assert.match(contextOf(await world.guide.tell(sessionStart('one'))), TOLD(1));
    assert.deepEqual(counted(world), [1, 0]);
    assert.doesNotMatch(contextOf(await world.guide.tell(sessionStart('two'))), /gave no answer/);
  });
});

describe('over the socket', { skip: process.platform === 'win32' }, () => {
  /** Serve `guide`; every request waits at `gate` before the Guide has it. */
  async function serve(t: TestContext, world: World, gate: () => Promise<void>): Promise<void> {
    const server = await serveHostSocket({
      paths: world.paths,
      build: 'test',
      protocol: PROTOCOL_VERSION,
      handle: async (request, origin, allowBuild, delivered) => {
        await gate();
        return world.guide.tell(request, { origin, allowBuild, delivered });
      },
      onDrain: () => {},
    });
    t.after(() => server.close());
  }

  function post(world: World, id: string): { readonly request: http.ClientRequest; readonly reply: Promise<Envelope> } {
    const request = http.request({
      socketPath: world.paths.socket,
      method: 'POST',
      path: '/v1/handle',
      headers: { authorization: `Bearer ${String(readToken(world.paths.clientToken))}`, 'x-atlas-origin': 'hook' },
      agent: false,
    });
    const reply = new Promise<Envelope>((resolve, reject) => {
      request.on('response', (response) => {
        let text = '';
        response.setEncoding('utf8').on('data', (chunk: string) => (text += chunk));
        response.on('end', () => resolve(JSON.parse(text) as Envelope));
      });
      request.on('error', reject);
    });
    reply.catch(() => {});
    request.end(JSON.stringify(sessionStart(id)));
    return { request, reply };
  }

  for (const [title, noticed] of [
    ['a client that gave up before the answer leaves the outage waiting', true],
    ['a client that left where the host could not have noticed yet leaves it waiting too', false],
  ] as const) {
    test(title, async (t) => {
      const world = makeWorld(t);
      world.outage(1);
      let arrived = (): void => {};
      const inside = new Promise<void>((resolve) => (arrived = resolve));
      let open = (): void => {};
      const opened = new Promise<void>((resolve) => (open = resolve));
      let answered = 0;
      let served = 0;
      await serve(t, world, async () => {
        served += 1;
        arrived();
        await opened;
        setImmediate(() => (answered += 1));
      });

      const { request, reply } = post(world, 'one');
      await within(CEILING_MS, 'the request to reach the handler', inside);
      request.destroy();
      if (noticed) await new Promise((done) => setTimeout(done, 50));
      open();
      await assert.rejects(reply);
      await pollUntil(CEILING_MS, 'the handler to go on', () => answered === served);
      await new Promise((done) => setTimeout(done, 50));
      assert.deepEqual(counted(world), [0, 1]);
      assert.equal(lastToldOutage(world.paths), undefined);

      assert.match(contextOf(await post(world, 'two').reply), TOLD(1));
      assert.deepEqual(counted(world), [1, 0]);
      assert.doesNotMatch(contextOf(await post(world, 'three').reply), /gave no answer/);
    });
  }
});
