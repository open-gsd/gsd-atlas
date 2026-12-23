/**
 * Test support: keep a test's real resident host off the network (plan 05-21). A host of a confirmed profile downloads
 * Node's API data, so a test that starts the real bins and confirms a profile calls this with the user directory it
 * gives them, before the first one starts. Lives outside `src`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { NODE_DATA_PROVIDER } from '../../src/host/facts.ts';

/** Turn the download off in a user directory's configuration, keeping every other setting. */
export function blockTestDownloads(userDir: string): void {
  const file = path.join(userDir, 'config.json');
  const settings = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}) as Record<string, unknown>;
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...settings, providers: { disabled: [NODE_DATA_PROVIDER] } }));
}
