/**
 * Test support: give a test's resident host a hook port of its own. A host serves the agent hook route on the port in
 * the user configuration, else on the default, which belongs to the developer's own host. A test that starts the real
 * bins calls this with the environment it gives them, before the first one starts. Lives outside `src`.
 */
import { randomInt } from 'node:crypto';
import path from 'node:path';

import { loadUserConfig, writeHookPortSetting } from '../../src/host/index.ts';

/**
 * Add `host.hookPort` to a user directory's configuration when it names none, keeping every other setting. A file Atlas
 * would ignore is left alone, so a test with a broken one starts its host before breaking it.
 * The port is picked at random below the range the operating system hands out, so two tests rarely share one, and a
 * shared one only means that the second host records `hook_port_in_use`: its socket serves as always.
 */
export function pinTestHookPort(env: Readonly<Record<string, string | undefined>>): void {
  const home = env['HOME'];
  const userDir = env['GSD_ATLAS_USER_DIR'] ?? (home === undefined ? undefined : path.join(home, '.config', 'gsd-atlas'));
  if (userDir === undefined || loadUserConfig(userDir, {}).config.host?.hookPort !== undefined) return;
  writeHookPortSetting(userDir, randomInt(20_000, 40_000));
}
