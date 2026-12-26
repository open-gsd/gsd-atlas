/**
 * Test support: give a test's resident host a hook port of its own. A host serves the agent hook route on the port in
 * the user configuration, else on the default, which belongs to the developer's own host. A test that starts the real
 * bins calls this with the environment it gives them, before the first one starts. Lives outside `src`.
 */
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { HOOK_PORT_RANGE } from '../../src/cli/init-port.ts';
import { loadUserConfig, writeHookPortSetting } from '../../src/host/index.ts';

/** One empty file for each port a test process holds now, named by the port. Every checkout on the machine shares it. */
const CLAIMS = path.join(os.tmpdir(), `gsd-atlas-test-hook-ports-${String(process.getuid?.() ?? 'user')}`);
const CLAIM_TRIES = 1_000;

const held = new Set<string>();

function release(): void {
  for (const claim of held) fs.rmSync(claim, { force: true });
}

/**
 * A port that no other test host gets while this process runs. Of two hosts on one port only the first listens there: a
 * hook call meant for the second reaches the first, which refuses its token with 401. The range lies below the ports the
 * system hands out, so a test that asks the system for a free one does not get it either. A process that was killed
 * leaves its claims behind, which only takes those ports out of the draw. A program that is no test is not seen.
 */
export function claimHookPort(): number {
  fs.mkdirSync(CLAIMS, { recursive: true });
  for (let attempt = 0; attempt < CLAIM_TRIES; attempt += 1) {
    const port = randomInt(HOOK_PORT_RANGE.from, HOOK_PORT_RANGE.below);
    const claim = path.join(CLAIMS, String(port));
    try {
      fs.writeFileSync(claim, '', { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    if (held.size === 0) process.once('exit', release);
    held.add(claim);
    return port;
  }
  throw new Error(`no hook port is left for a test: remove ${CLAIMS} when no test runs`);
}

/**
 * Add `host.hookPort` to a user directory's configuration when it names none, keeping every other setting. A file Atlas
 * would ignore is left alone, so a test with a broken one starts its host before breaking it.
 */
export function pinTestHookPort(env: Readonly<Record<string, string | undefined>>): void {
  const home = env['HOME'];
  const userDir = env['GSD_ATLAS_USER_DIR'] ?? (home === undefined ? undefined : path.join(home, '.config', 'gsd-atlas'));
  if (userDir === undefined || loadUserConfig(userDir, {}).config.host?.hookPort !== undefined) return;
  writeHookPortSetting(userDir, claimHookPort());
}
