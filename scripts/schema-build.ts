/**
 * Render the published JSON Schemas from their Zod sources (D-05).
 *
 *   node scripts/schema-build.ts [file]            write the schemas (LF endings)
 *   node scripts/schema-build.ts --check [file]    exit 1 if a file differs from the generated text
 *
 * Without `file`, every published schema under schemas/ is written or checked. `file` means the language-module manifest
 * schema alone; the argument exists so the drift check can be tested without touching the committed file. The logic lives in
 * schema-lib.ts so tests can call it in-process; this file is only the CLI wrapper.
 */
import { runSchemaBuild } from './schema-lib.ts';

const result = runSchemaBuild(process.argv.slice(2));
if (result.stdout !== '') process.stdout.write(result.stdout);
if (result.stderr !== '') process.stderr.write(result.stderr);
process.exit(result.status);
