import { fileURLToPath } from 'node:url';

/**
 * The absolute path of the linter worker, resolved from this module's own location: `worker.ts` when this module is a
 * `.ts` file (tests and development run source) and `worker.js` when it is compiled (the published package). The same
 * rule as the compiler worker's helper. `moduleUrl` exists so a test can exercise the compiled layout.
 */
export function resolveLinterWorkerPath(moduleUrl: string = import.meta.url): string {
  const url = new URL(moduleUrl);
  return fileURLToPath(new URL(url.pathname.endsWith('.ts') ? './worker.ts' : './worker.js', url));
}
