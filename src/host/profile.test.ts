// The profile request kinds of the resident host (plan 04-10): preview, confirm and status, routed to the Rulebook.
// Only a request whose origin is `cli` may confirm. The ids are made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';
import { PROFILE_KINDS } from './index.ts';
import type { HostOrigin } from './index.ts';

const PROFILE_FIXTURE = path.join(import.meta.dirname, '..', 'project-model', '__fixtures__', 'profile', 'core-like');
const CONCEPT = ['okf', 'atlas', 'environment-profile.md'] as const;

const FILES: Readonly<Record<string, string>> = Object.fromEntries(
  ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
);

const profileWorld = (t: TestContext): Promise<World> => makeWorld(t, { files: FILES });

function send(world: World, kind: string, args: unknown, origin: HostOrigin): Promise<Envelope> {
  return world.host.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: true });
}

const conceptFile = (world: World): string => path.join(world.repo.dir, ...CONCEPT);
const codes = (reply: Envelope): string[] => reply.diagnostics.map((entry) => entry.code);

interface PreviewData {
  readonly concept_text: string;
  readonly sha256: string;
  readonly proposal: { readonly platform: string };
  readonly difference_from_confirmed: readonly unknown[];
}

async function previewOf(world: World, origin: HostOrigin = 'cli'): Promise<PreviewData> {
  const reply = await send(world, 'profile_preview', { repo: world.repo.dir }, origin);
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return reply.data as PreviewData;
}

interface StatusData {
  readonly status: string;
  readonly advising_only: boolean;
  readonly reason?: string;
  readonly difference?: readonly { readonly field: string }[];
}

async function statusOf(world: World): Promise<StatusData> {
  const reply = await send(world, 'profile_status', { repo: world.repo.dir }, 'mcp');
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return reply.data as StatusData;
}

test('the three profile kinds are named', () => {
  assert.deepEqual([...PROFILE_KINDS], ['profile_preview', 'profile_confirm', 'profile_status']);
});

test('profile_preview shows what confirming would write and writes nothing', async (t) => {
  const world = await profileWorld(t);

  const preview = await previewOf(world);
  assert.match(preview.sha256, /^[0-9a-f]{64}$/);
  assert.match(preview.concept_text, /^---\ntype: Environment Profile\n/);
  assert.equal(typeof preview.proposal.platform, 'string');
  assert.deepEqual(preview.difference_from_confirmed, []);
  assert.equal(fs.existsSync(conceptFile(world)), false);
});

test('a person at the CLI confirms with the hash of the preview', async (t) => {
  const world = await profileWorld(t);
  assert.deepEqual(await statusOf(world), { status: 'unconfirmed', advising_only: true, reason: 'no_concept' });
  const { sha256 } = await previewOf(world);

  const reply = await send(world, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' }, 'cli');
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.deepEqual(reply.data, { path: CONCEPT.join('/') });
  assert.equal(fs.existsSync(conceptFile(world)), true);
  assert.equal((await statusOf(world)).status, 'confirmed');
});

for (const origin of ['hook', 'mcp'] as const) {
  test(`${origin} origin cannot confirm`, async (t) => {
    const world = await profileWorld(t);
    const { sha256 } = await previewOf(world, origin);

    const reply = await send(world, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' }, origin);
    assert.equal(reply.ok, false);
    assert.deepEqual(codes(reply), ['not_permitted']);
    assert.equal(fs.existsSync(path.join(world.repo.dir, 'okf')), false);
  });
}

/** A `fetch` that counts its requests and never answers, so a reply that waited for it would never come. */
function unanswered(): { readonly fetch: typeof fetch; readonly urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: (input) => {
      urls.push(String(input));
      return new Promise<Response>(() => {});
    },
  };
}

test('a confirmation does not wait for the download', { timeout: 30_000 }, async (t) => {
  const site = unanswered();
  const world = await makeWorld(t, { files: FILES, host: { fetch: site.fetch } });
  const { sha256 } = await previewOf(world);
  assert.deepEqual(site.urls, [], 'a preview downloads nothing');

  const reply = await send(world, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' }, 'cli');
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  for (let tries = 0; tries < 500 && site.urls.length === 0; tries += 1) await delay(10);
  assert.deepEqual(site.urls, ['https://nodejs.org/dist/index.json']);
});

test('a refused confirmation starts no download', async (t) => {
  const site = unanswered();
  const world = await makeWorld(t, { files: FILES, host: { fetch: site.fetch } });

  const reply = await send(world, 'profile_confirm', { repo: world.repo.dir, sha256: '0'.repeat(64), human_id: 'reviewer' }, 'cli');
  assert.equal(reply.ok, false);
  await delay(200);
  assert.deepEqual(site.urls, []);
});

test('profile_status reports what changed since the confirmation', async (t) => {
  const world = await profileWorld(t);
  const { sha256 } = await previewOf(world);
  await send(world, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' }, 'cli');

  writeFiles(world.repo.dir, { 'package.json': (FILES['package.json'] as string).replace('>=24.0.0', '>=26.0.0') });

  const changed = await statusOf(world);
  assert.equal(changed.status, 'changed');
  assert.equal(changed.reason, 'inputs_changed');
  assert.equal(changed.difference?.some((entry) => entry.field === 'node_floor'), true);
});

test('a confirmation that does not match the preview writes nothing', async (t) => {
  const world = await profileWorld(t);
  const repo = world.repo.dir;

  const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{ repo, human_id: 'reviewer' }, 'not_permitted'],
    [{ repo, sha256: '0'.repeat(64), human_id: 'reviewer' }, 'not_permitted'],
    [{ repo, sha256: '0'.repeat(64), human_id: 'two words' }, 'bad_request'],
    [{ repo, edits: { platforms: 'other' } }, 'not_permitted'],
    [{ repo, unknown: true }, 'invalid_args'],
  ];
  for (const [args, code] of cases) {
    const reply = await send(world, 'profile_confirm', args, 'cli');
    assert.deepEqual(codes(reply), [code], JSON.stringify(args));
  }
  assert.equal(fs.existsSync(conceptFile(world)), false);
});

test('a profile request outside a repository is refused', async (t) => {
  const world = await profileWorld(t);
  const outside = makeTempDir();
  t.after(() => outside.cleanup());

  const reply = await send(world, 'profile_status', { repo: outside.path }, 'cli');
  assert.deepEqual(codes(reply), ['not_a_repo']);
});
