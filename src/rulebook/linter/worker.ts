/**
 * The linter process (RULE-08, D-12, D-48): it asks the repository's own ESLint, with the repository's own flat
 * configuration, about given file contents, for the named rules only.
 *
 * Loading a configuration runs repository code (D-47), so this is the only file that loads ESLint, and it runs in its own
 * process, started through the CommandRunner by the exact shape `eslint-worker`. It reads one request on standard input,
 * writes one reply line and exits. No file of the repository is written. No source text, linter message or error text
 * goes into the reply or anywhere else (T-05-21).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { LINTABLE_FILE, linterRequestSchema } from './protocol.ts';
import type { LinterFileResult, LinterReply, LinterRequest, LinterRule } from './protocol.ts';

// The real standard output is kept for the reply before any repository code loads; what that code writes goes nowhere.
const writeReply = process.stdout.write.bind(process.stdout);
const discard = (_chunk?: unknown, encoding?: unknown, callback?: unknown): boolean => {
  const done = typeof encoding === 'function' ? encoding : callback;
  if (typeof done === 'function') queueMicrotask(() => done());
  return true;
};
process.stdout.write = discard;
process.stdout.end = ((...args: unknown[]) => {
  discard(...args);
  return process.stdout;
}) as typeof process.stdout.end;

/** The parts of the repository's ESLint this file uses. Atlas does not depend on ESLint, so the types are its own. */
interface Message {
  readonly ruleId: string | null;
  readonly line?: number;
  readonly fatal?: boolean;
}

interface CalculatedConfig {
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly plugins?: Readonly<Record<string, unknown>>;
  readonly languageOptions?: { readonly parser?: { readonly name?: string } };
}

interface Linter {
  findConfigFile?(filePath: string): Promise<string | undefined>;
  calculateConfigForFile(filePath: string): Promise<CalculatedConfig | undefined>;
  lintText(code: string, options: { filePath: string; warnIgnored: boolean }): Promise<{ messages: Message[] }[]>;
}

type LinterClass = new (options: Record<string, unknown>) => Linter;

interface TypeScriptEslint {
  readonly plugin: unknown;
  readonly parser: unknown;
}

const PLUGIN = '@typescript-eslint';
const TYPESCRIPT_FILE = /\.(?:ts|tsx|mts|cts)$/;
const SOURCE_GLOB = '**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}';
const CONFIG_ERROR: LinterReply = { state: 'config_error' };
const NOT_INSTALLED: LinterReply = { state: 'not_installed' };

function inside(directory: string, target: string): boolean {
  const relative = path.relative(directory, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const notFound = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'MODULE_NOT_FOUND';

/**
 * The manifest and the entry of the package `name` as the repository installed it: below a `node_modules` folder inside
 * the repository, by real path, so that a package manager's links within it count. Resolution also gives the repository
 * itself, when it has that name, and a folder above it: both are undefined, and nothing of them is loaded. Throws as
 * resolution does.
 */
function installed(repo: string, fromRepo: NodeJS.Require, name: string): { readonly manifest: string; readonly entry: string } | undefined {
  const manifest = realpathSync(fromRepo.resolve(`${name}/package.json`));
  const folder = path.dirname(manifest);
  if (!inside(repo, folder) || !path.relative(repo, folder).split(path.sep).includes('node_modules')) return undefined;
  const entry = realpathSync(fromRepo.resolve(name));
  return inside(folder, entry) ? { manifest, entry } : undefined;
}

/** A calculated rule entry is `[severity, ...options]`; absent and severity 0 both mean the rule does not run. */
function isOn(entry: unknown): boolean {
  const severity: unknown = Array.isArray(entry) ? entry[0] : entry;
  return severity !== undefined && severity !== 0 && severity !== 'off';
}

/** What one file needs on top of the repository's configuration. */
interface Addition {
  /** No configuration object covers the file, so the addition has to name it. */
  readonly uncovered: boolean;
  readonly plugin: boolean;
  readonly parser: boolean;
  /** The named rules the configuration does not turn on for this file. */
  readonly off: readonly LinterRule[];
}

function additionFor(file: string, config: CalculatedConfig | undefined, rules: readonly LinterRule[]): Addition {
  const uncovered = config === undefined;
  const parser = config?.languageOptions?.parser;
  // The default parser cannot read TypeScript. A parser the project chose itself is left alone.
  const readsNoTypes = parser === undefined || parser.name === 'espree';
  return {
    uncovered,
    plugin: rules.some((rule) => rule.id.startsWith(`${PLUGIN}/`)) && !Object.hasOwn(config?.plugins ?? {}, PLUGIN),
    parser: uncovered ? LINTABLE_FILE.test(file) && (TYPESCRIPT_FILE.test(file) || file.endsWith('.jsx')) : TYPESCRIPT_FILE.test(file) && readsNoTypes,
    off: rules.filter((rule) => !isOn(config?.rules !== undefined && Object.hasOwn(config.rules, rule.id) ? config.rules[rule.id] : undefined)),
  };
}

function overrideFor(addition: Addition, typescript: TypeScriptEslint | undefined): Record<string, unknown> {
  return {
    ...(addition.uncovered ? { files: [SOURCE_GLOB] } : {}),
    ...(addition.plugin && typescript !== undefined ? { plugins: { [PLUGIN]: typescript.plugin } } : {}),
    ...(addition.parser && typescript !== undefined ? { languageOptions: { parser: typescript.parser } } : {}),
    rules: Object.fromEntries(addition.off.map((rule) => [rule.id, ['error', ...(rule.options ?? [])]])),
  };
}

async function answer(request: LinterRequest): Promise<LinterReply> {
  const repo = realpathSync(request.repoDir);
  const fromRepo = createRequire(path.join(repo, 'package.json'));

  // The version is read from the package's manifest, so an ESLint without flat configuration is never loaded.
  let eslint: ReturnType<typeof installed>;
  try {
    eslint = installed(repo, fromRepo, 'eslint');
  } catch (error) {
    return notFound(error) ? NOT_INSTALLED : CONFIG_ERROR;
  }
  if (eslint === undefined) return NOT_INSTALLED;
  const { version } = JSON.parse(readFileSync(eslint.manifest, 'utf8')) as { version?: unknown };
  if (!(Number.parseInt(String(version), 10) >= 9)) return CONFIG_ERROR;

  const files = request.files.map((file) => ({ ...file, absolute: path.resolve(repo, file.path) }));
  if (files.some((file) => path.isAbsolute(file.path) || !inside(repo, file.absolute))) return CONFIG_ERROR;

  const { ESLint } = fromRepo(eslint.entry) as { ESLint: LinterClass };
  const inspector = new ESLint({ cwd: repo });
  if (typeof inspector.findConfigFile !== 'function') return CONFIG_ERROR;

  // Every configuration file is located before the first one is loaded: one outside the repository never runs, whether it
  // is reached through a parent folder or through a link.
  for (const file of files) {
    const found = await inspector.findConfigFile(file.absolute);
    if (found === undefined || !inside(repo, found) || !inside(repo, realpathSync(found))) return CONFIG_ERROR;
  }

  let typescript: TypeScriptEslint | undefined;
  try {
    const found = installed(repo, fromRepo, 'typescript-eslint');
    if (found !== undefined) typescript = fromRepo(found.entry) as TypeScriptEslint;
  } catch (error) {
    if (!notFound(error)) return CONFIG_ERROR;
  }

  const wanted = new Set(request.rules.map((rule) => rule.id));
  const linters = new Map<string, Linter>();
  const results: LinterFileResult[] = [];
  for (const file of files) {
    const addition = additionFor(file.path, await inspector.calculateConfigForFile(file.absolute), request.rules);
    if (addition.plugin && typescript === undefined) return NOT_INSTALLED;
    // Files that need the same addition share one instance.
    const key = JSON.stringify([addition.uncovered, addition.plugin, addition.parser, addition.off.map((rule) => rule.id)]);
    let linter = linters.get(key);
    if (linter === undefined) {
      linter = new ESLint({
        cwd: repo,
        overrideConfig: [overrideFor(addition, typescript)],
        // A comment in the code is not an exception (D-15).
        allowInlineConfig: false,
        ruleFilter: ({ ruleId }: { ruleId: string }) => wanted.has(ruleId),
      });
      linters.set(key, linter);
    }
    const [linted] = await linter.lintText(file.content, { filePath: file.absolute, warnIgnored: false });
    const messages = linted?.messages ?? [];
    const parseError = messages.some((message) => message.fatal === true);
    const findings = parseError
      ? []
      : messages.flatMap(({ ruleId, line }) => (ruleId !== null && wanted.has(ruleId) ? [{ rule: ruleId, line: line ?? 0 }] : []));
    // With `warnIgnored: false`, a file the configuration ignores has no result at all.
    results.push({ path: file.path, findings, parse_error: parseError, ...(linted === undefined ? { ignored: true as const } : {}) });
  }
  return { state: 'ok', files: results };
}

async function main(): Promise<void> {
  let reply: LinterReply;
  try {
    let text = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) text += chunk;
    reply = await answer(linterRequestSchema.parse(JSON.parse(text)));
  } catch {
    // The text of an exception can carry file content, so nothing of it leaves the process.
    reply = CONFIG_ERROR;
  }
  // The leading newline keeps the reply on its own line after anything written to the file descriptor itself.
  writeReply(`\n${JSON.stringify(reply)}\n`, () => process.exit(0));
}

void main();
