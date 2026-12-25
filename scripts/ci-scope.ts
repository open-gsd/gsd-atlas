// Says what a pull request needs from CI: a change to documentation alone runs the tests that read documentation, and
// nothing else. The CI job runs this before anything is installed, so it imports Node built-ins only.
//
//   node scripts/ci-scope.ts --base <commit> --head <commit>   writes docs_only=true|false to $GITHUB_OUTPUT
//   node scripts/ci-scope.ts --print-tests                     prints DOCS_TESTS, one per line
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/**
 * The tests that read a documentation file of this repository. They were found by tracing the file reads of the whole
 * suite, not by searching for names. A test that starts to read documentation belongs here.
 */
export const DOCS_TESTS: readonly string[] = [
  'scripts/adr.test.ts',
  'scripts/alpha-verdicts.test.ts',
  'scripts/analysis-supplementary/data.test.ts',
  'scripts/angular-pilot/driver.test.ts',
  'scripts/angular-pilot/pilot-audit-cli.test.ts',
  'scripts/angular-pilot/pilot-audit.test.ts',
  'scripts/angular-pilot/pilot-files-v2.test.ts',
  'scripts/angular-pilot/pilot-files.test.ts',
  'scripts/ci-config.test.ts',
  'scripts/cleanroom/cleanroom.test.ts',
  'scripts/docs-reference.test.ts',
  'scripts/eval/draft-census.test.ts',
  'scripts/eval/free-alternatives.test.ts',
  'scripts/git-hook-e2e.test.ts',
  'scripts/key-oracle/derive-v2.test.ts',
  'scripts/package.test.ts',
  'scripts/precise-gate.test.ts',
  'scripts/probes/probe-questions.test.ts',
  'scripts/sdk-content.test.ts',
  'src/source-tree/default-excludes.test.ts',
];

/** `okf/`, `skills/`, `CHANGELOG.md` and Markdown elsewhere are not here: they ship, or Atlas judges by them. */
const isDocumentation = (file: string): boolean =>
  file.startsWith('docs/') || file.startsWith('.planning/') || file === 'README.md' || file === 'GLOSSARY.md';

export function scopeOf(paths: readonly string[]): { docsOnly: boolean; reason: string } {
  if (paths.length === 0) return { docsOnly: false, reason: 'no changed file was found' };
  const other = paths.find((file) => !isDocumentation(file));
  // JSON quotes a line break in a name, so that no name can write a line of the log.
  if (other !== undefined) return { docsOnly: false, reason: `${JSON.stringify(other)} is not documentation` };
  return { docsOnly: true, reason: `all ${paths.length} changed files are documentation` };
}

/** Both paths of a rename are listed, so a file that leaves `src/` for `docs/` still counts as code. */
function changedPaths(base: string, head: string): string[] {
  const out = execFileSync(
    'git',
    ['diff', '--no-renames', '--no-relative', '--ignore-submodules=none', '-z', '--name-only', `${base}...${head}`, '--'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return out.split('\0').filter((file) => file !== '');
}

const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function main(args: string[]): void {
  const { values } = parseArgs({ args, options: { base: { type: 'string' }, head: { type: 'string' }, 'print-tests': { type: 'boolean' } } });
  if (values['print-tests'] === true) {
    process.stdout.write(`${DOCS_TESTS.join('\n')}\n`);
    return;
  }
  const { base = '', head = '' } = values;
  if (!COMMIT_ID.test(base) || !COMMIT_ID.test(head)) throw new Error('--base and --head each need a full commit id');
  const { docsOnly, reason } = scopeOf(changedPaths(base, head));
  process.stdout.write(`docs_only=${docsOnly}: ${reason}\n`);
  const output = process.env['GITHUB_OUTPUT'];
  if (output !== undefined && output !== '') appendFileSync(output, `docs_only=${docsOnly}\n`);
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(realpathSync(entry)).href;
}

if (isEntryPoint()) main(process.argv.slice(2));
