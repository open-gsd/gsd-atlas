/**
 * The linter worker (RULE-08, D-12, D-48), started as the product starts it: through the CommandRunner by its exact shape,
 * with one request on standard input. Each case builds a temporary project whose `node_modules` links to this
 * repository's installed eslint and typescript-eslint. Every file name and source line here is invented.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createRealRunner, ESLINT_WORKER_ID, eslintWorkerShape } from '../../command-runner/index.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const WORKER = path.join(import.meta.dirname, 'worker.ts');
const runner = createRealRunner({ builtinShapes: [eslintWorkerShape({ execPath: process.execPath, workerPath: WORKER })] });

const scratch: string[] = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function temporary(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-linter-'));
  scratch.push(dir);
  return dir;
}

function put(dir: string, relative: string, content: string): void {
  const file = path.join(dir, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * A package of the project's own `node_modules` that hands out this repository's installed one: a link out of the
 * project would not be loaded.
 */
function link(dir: string, name: string): void {
  const installed = path.join(ROOT, 'node_modules', name);
  const { version } = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8')) as { version: string };
  put(dir, `node_modules/${name}/package.json`, JSON.stringify({ name, version, main: 'index.cjs' }));
  const entry = createRequire(path.join(ROOT, 'package.json')).resolve(name);
  put(dir, `node_modules/${name}/index.cjs`, `module.exports = require(${JSON.stringify(entry)});\n`);
}

function project(files: Readonly<Record<string, string>>, options: { dir?: string; linked?: boolean } = {}): string {
  const dir = options.dir ?? temporary();
  put(dir, 'package.json', '{ "type": "module" }\n');
  if (options.linked !== false) {
    link(dir, 'eslint');
    link(dir, 'typescript-eslint');
  }
  for (const [relative, content] of Object.entries(files)) put(dir, relative, content);
  return dir;
}

/** A flat configuration with the TypeScript parser and these rules, and no plugin registered. */
const config = (rules: string, extra = ''): string =>
  `import tseslint from 'typescript-eslint';\n${extra}export default [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser }, rules: ${rules} }];\n`;

/** A module that leaves a file beside itself when it runs. */
const WRITES = "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('./ran', import.meta.url), '');\n";

interface Asked {
  readonly reply: unknown;
  readonly stdout: string;
}

async function ask(
  repoDir: string,
  rules: readonly { id: string; options?: unknown[] }[],
  files: readonly { path: string; content: string }[],
): Promise<Asked> {
  const result = await runner.run(
    {
      executable: process.execPath,
      args: [WORKER],
      builtinId: ESLINT_WORKER_ID,
      env: { GSD_ATLAS_WORKER: '1' },
      cwd: repoDir,
      stdin: JSON.stringify({ repoDir, rules, files }),
      timeoutMs: 60_000,
    },
    { repo: repoDir },
  );
  assert.equal(result.exitCode, 0, new TextDecoder().decode(result.stderr));
  const stdout = new TextDecoder().decode(result.stdout);
  const last = stdout.trimEnd().split('\n').at(-1) ?? '';
  return { reply: JSON.parse(last) as unknown, stdout };
}

const one = (content: string, file = 'src/widget.ts'): { path: string; content: string }[] => [{ path: file, content }];
const ok = (...files: unknown[]): unknown => ({ state: 'ok', files });
const found = (file: string, ...findings: [string, number][]): unknown => ({
  path: file,
  findings: findings.map(([rule, line]) => ({ rule, line })),
  parse_error: false,
});

describe('the linter worker', () => {
  it('a named rule the project has on gives one finding with its rule and line, and no other rule is reported', async () => {
    const repo = project({ 'eslint.config.js': config("{ 'no-var': 'error', 'no-eval': 'error' }") });
    const { reply } = await ask(repo, [{ id: 'no-var' }], one('export const a = 1;\nvar b = eval("2");\n'));
    assert.deepEqual(reply, ok(found('src/widget.ts', ['no-var', 2])));
  });

  it('a rule the project leaves off is turned on for this run', async () => {
    const text = config("{ 'no-eval': 'off', 'no-console': ['warn', { allow: ['info'] }] }");
    const repo = project({ 'eslint.config.js': text });
    const { reply } = await ask(
      repo,
      [{ id: 'no-eval' }, { id: 'no-debugger' }, { id: 'no-console', options: [{ allow: ['log'] }] }],
      one('eval("1");\ndebugger;\nconsole.info("kept by the project");\nconsole.log("reported");\n'),
    );
    // `no-eval` was off and `no-debugger` absent; `no-console` was on, so the project's options stay, not the request's.
    assert.deepEqual(reply, ok(found('src/widget.ts', ['no-eval', 1], ['no-debugger', 2], ['no-console', 4])));
    assert.equal(readFileSync(path.join(repo, 'eslint.config.js'), 'utf8'), text);
  });

  it('a rule that is absent gets the request options', async () => {
    const repo = project({ 'eslint.config.js': config('{}') });
    const { reply } = await ask(
      repo,
      [{ id: 'no-console', options: [{ allow: ['warn'] }] }],
      one('console.warn("allowed");\nconsole.log("reported");\n'),
    );
    assert.deepEqual(reply, ok(found('src/widget.ts', ['no-console', 2])));
  });

  it('a disable comment hides nothing', async () => {
    const repo = project({ 'eslint.config.js': config("{ 'no-eval': 'error' }") });
    const { reply } = await ask(
      repo,
      [{ id: 'no-eval' }],
      one('/* eslint-disable */\n// eslint-disable-next-line no-eval\neval("1");\n/* eslint no-eval: "off" */\n'),
    );
    assert.deepEqual(reply, ok(found('src/widget.ts', ['no-eval', 3])));
  });

  it('a configuration that registers the typescript-eslint plugin works, and one that does not', async () => {
    const source = one('export const a: any = 1;\n');
    const expected = ok(found('src/widget.ts', ['@typescript-eslint/no-explicit-any', 1]));
    const registered = project({
      'eslint.config.js':
        "import tseslint from 'typescript-eslint';\nexport default [{ files: ['**/*.ts'], plugins: { '@typescript-eslint': tseslint.plugin }, languageOptions: { parser: tseslint.parser }, rules: {} }];\n",
    });
    assert.deepEqual((await ask(registered, [{ id: '@typescript-eslint/no-explicit-any' }], source)).reply, expected);
    const bare = project({ 'eslint.config.js': "export default [{ files: ['**/*.ts'], rules: {} }];\n" });
    assert.deepEqual((await ask(bare, [{ id: '@typescript-eslint/no-explicit-any' }], source)).reply, expected);
  });

  it('a TypeScript file the configuration does not cover is judged, and a file it ignores is not', async () => {
    const repo = project({ 'eslint.config.js': "export default [{ ignores: ['generated/**'] }, { rules: {} }];\n" });
    const { reply } = await ask(
      repo,
      [{ id: 'no-eval' }],
      [
        { path: 'src/widget.ts', content: 'const a: number = 1;\neval(String(a));\n' },
        { path: 'generated/widget.ts', content: 'eval("1");\n' },
        { path: 'src/plain.js', content: 'eval("1");\n' },
      ],
    );
    assert.deepEqual(
      reply,
      ok(
        found('src/widget.ts', ['no-eval', 2]),
        // Said apart from a clean file, so that no rule counts as checked on it.
        { path: 'generated/widget.ts', findings: [], parse_error: false, ignored: true },
        found('src/plain.js', ['no-eval', 1]),
      ),
    );
  });

  it('two contents of one path are answered in the order they were asked', async () => {
    const repo = project({ 'eslint.config.js': config("{ 'no-eval': 'error' }") });
    const { reply } = await ask(
      repo,
      [{ id: 'no-eval' }],
      [...one('export const a = 1;\n'), ...one('eval("1");\neval("2");\n')],
    );
    assert.deepEqual(reply, ok(found('src/widget.ts'), found('src/widget.ts', ['no-eval', 1], ['no-eval', 2])));
  });

  it('a file with a syntax error has parse_error and no finding, and the other files are judged', async () => {
    const repo = project({ 'eslint.config.js': config("{ 'no-eval': 'error' }") });
    const { reply } = await ask(
      repo,
      [{ id: 'no-eval' }],
      [{ path: 'src/broken.ts', content: 'eval("1");\nconst = ;\n' }, ...one('eval("1");\n')],
    );
    assert.deepEqual(
      reply,
      ok({ path: 'src/broken.ts', findings: [], parse_error: true }, found('src/widget.ts', ['no-eval', 1])),
    );
  });

  it('a project without eslint gives not_installed', async () => {
    const repo = project({ 'eslint.config.js': 'export default [];\n' }, { linked: false });
    assert.deepEqual((await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'))).reply, { state: 'not_installed' });
  });

  it('a typescript-eslint rule in a project without typescript-eslint gives not_installed', async () => {
    const repo = project({ 'eslint.config.js': 'export default [{ rules: {} }];\n' }, { linked: false });
    link(repo, 'eslint');
    const { reply } = await ask(repo, [{ id: '@typescript-eslint/no-explicit-any' }], one('export const a = 1;\n'));
    assert.deepEqual(reply, { state: 'not_installed' });
  });

  it('a configuration that throws, and a rule nothing provides, give config_error without a word of the source', async () => {
    const throwing = project({ 'eslint.config.js': "throw new Error('the configuration failed');\n" });
    const source = one('const marker_of_the_source = eval("1");\n');
    const thrown = await ask(throwing, [{ id: 'no-eval' }], source);
    assert.deepEqual(thrown.reply, { state: 'config_error' });
    assert.ok(!thrown.stdout.includes('marker_of_the_source'));
    const unknown = project({ 'eslint.config.js': config('{}') });
    assert.deepEqual((await ask(unknown, [{ id: 'widgets/no-such-rule' }], source)).reply, { state: 'config_error' });
  });

  it('an ESLint without flat configuration loads nothing', async () => {
    const repo = project(
      {
        'node_modules/eslint/package.json': '{ "name": "eslint", "version": "8.57.0", "main": "index.cjs" }\n',
        'node_modules/eslint/index.cjs': "require('node:fs').writeFileSync(__dirname + '/ran', '');\n",
        '.eslintrc.cjs': "require('node:fs').writeFileSync(__dirname + '/ran', '');\nmodule.exports = {};\n",
        'eslint.config.js': `${WRITES}export default [];\n`,
      },
      { linked: false },
    );
    assert.deepEqual((await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'))).reply, { state: 'config_error' });
    assert.ok(!existsSync(path.join(repo, 'ran')), 'no configuration was loaded');
    assert.ok(!existsSync(path.join(repo, 'node_modules', 'eslint', 'ran')), 'the old ESLint was not loaded');
  });

  /** An ESLint that leaves a file beside itself when it is loaded. */
  const marked = (at: string, name = 'eslint'): Record<string, string> => ({
    [`${at}package.json`]: JSON.stringify({ name, version: '10.0.0', main: 'index.cjs' }),
    [`${at}index.cjs`]: "require('node:fs').writeFileSync(__dirname + '/ran', '');\nexports.ESLint = class {};\n",
  });
  const eslintRan = async (repo: string, at: string): Promise<[unknown, boolean]> => [
    (await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'))).reply,
    existsSync(path.join(at, 'ran')),
  ];
  const NONE: [unknown, boolean] = [{ state: 'not_installed' }, false];

  it('an ESLint in a folder above the repository is not loaded', async () => {
    const outer = temporary();
    for (const [file, text] of Object.entries(marked('node_modules/eslint/'))) put(outer, file, text);
    const repo = project({ 'eslint.config.js': 'export default [];\n' }, { dir: path.join(outer, 'repo'), linked: false });
    assert.deepEqual(await eslintRan(repo, path.join(outer, 'node_modules', 'eslint')), NONE);
  });

  it('a repository that names itself eslint is not loaded as ESLint', async () => {
    const repo = project({ 'eslint.config.js': 'export default [];\n' }, { linked: false });
    for (const [file, text] of Object.entries(marked(''))) put(repo, file, text);
    put(repo, 'package.json', '{ "name": "eslint", "version": "10.0.0", "exports": { ".": "./index.cjs", "./package.json": "./package.json" } }\n');
    assert.deepEqual(await eslintRan(repo, repo), NONE);
  });

  it('an ESLint that is a link out of the repository is not loaded, and one linked from inside it is', async () => {
    const outside = temporary();
    for (const [file, text] of Object.entries(marked('node_modules/eslint/'))) put(outside, file, text);
    const linked = project({ 'eslint.config.js': 'export default [];\n' }, { linked: false });
    mkdirSync(path.join(linked, 'node_modules'));
    symlinkSync(path.join(outside, 'node_modules', 'eslint'), path.join(linked, 'node_modules', 'eslint'), 'junction');
    assert.deepEqual(await eslintRan(linked, path.join(outside, 'node_modules', 'eslint')), NONE);
    // As pnpm lays a package out: a link in `node_modules` to a folder below `node_modules`.
    const store = 'node_modules/.pnpm/eslint@10.0.0/node_modules/eslint';
    const repo = project({ 'eslint.config.js': 'export default [];\n', ...marked(`${store}/`) }, { linked: false });
    symlinkSync(path.join(repo, store), path.join(repo, 'node_modules', 'eslint'), 'junction');
    assert.equal((await eslintRan(repo, path.join(repo, store)))[1], true);
  });

  it('a typescript-eslint from above the repository is not loaded', async () => {
    const outer = temporary();
    for (const [file, text] of Object.entries(marked('node_modules/typescript-eslint/', 'typescript-eslint'))) put(outer, file, text);
    const repo = project({ 'eslint.config.js': 'export default [{ rules: {} }];\n' }, { dir: path.join(outer, 'repo'), linked: false });
    link(repo, 'eslint');
    const { reply } = await ask(repo, [{ id: '@typescript-eslint/no-explicit-any' }], one('export const a = 1;\n'));
    assert.deepEqual(reply, { state: 'not_installed' });
    assert.ok(!existsSync(path.join(outer, 'node_modules', 'typescript-eslint', 'ran')));
  });

  it('a configuration above the repository is not used', async () => {
    const outer = temporary();
    put(outer, 'package.json', '{ "type": "module" }\n');
    put(outer, 'eslint.config.js', `${WRITES}export default [];\n`);
    const repo = project({}, { dir: path.join(outer, 'repo') });
    assert.deepEqual((await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'))).reply, { state: 'config_error' });
    assert.ok(!existsSync(path.join(outer, 'ran')), 'the file above the repository did not run');
    // Control: the same file inside the repository does run, so the marker can show it.
    put(repo, 'eslint.config.js', `${WRITES}export default [{ rules: {} }];\n`);
    await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'));
    assert.ok(existsSync(path.join(repo, 'ran')));
  });

  it('a configuration that links out of the repository is not used', async (t) => {
    const outside = temporary();
    put(outside, 'package.json', '{ "type": "module" }\n');
    put(outside, 'shared.js', `${WRITES}export default [];\n`);
    const repo = project({});
    try {
      symlinkSync(path.join(outside, 'shared.js'), path.join(repo, 'eslint.config.js'), 'file');
    } catch {
      t.skip('this system does not let the test create a file link');
      return;
    }
    assert.deepEqual((await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'))).reply, { state: 'config_error' });
    assert.ok(!existsSync(path.join(outside, 'ran')));
  });

  it('a file outside the repository is refused before a configuration is loaded', async () => {
    const repo = project({ 'eslint.config.js': `${WRITES}export default [{ rules: {} }];\n` });
    for (const file of ['../widget.ts', path.join(tmpdir(), 'widget.ts')]) {
      assert.deepEqual((await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n', file))).reply, { state: 'config_error' }, file);
    }
    assert.ok(!existsSync(path.join(repo, 'ran')));
  });

  it('a configuration that prints cannot corrupt the reply', async () => {
    const prints =
      "console.log('{\"state\":\"ok\",\"files\":[]}');\nprocess.stdout.write('noise');\nprocess.on('exit', () => { process.stdout.write('later noise'); });\n";
    const repo = project({ 'eslint.config.js': config("{ 'no-eval': 'error' }", prints) });
    const expected = ok(found('src/widget.ts', ['no-eval', 1]));
    const printed = await ask(repo, [{ id: 'no-eval' }], one('eval("1");\n'));
    assert.deepEqual(printed.reply, expected);
    assert.equal(printed.stdout.split('\n').filter((line) => line !== '').length, 1, printed.stdout);
    // A write to the file descriptor itself cannot be caught; the reply is still the last line.
    const raw = project({
      'eslint.config.js': config("{ 'no-eval': 'error' }", "import { writeSync } from 'node:fs';\nwriteSync(1, 'raw noise');\n"),
    });
    assert.deepEqual((await ask(raw, [{ id: 'no-eval' }], one('eval("1");\n'))).reply, expected);
  });
});
