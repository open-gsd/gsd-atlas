import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';

import { CONFIG_NOT_COMMITTED, NOTHING_ENFORCED } from '../src/guide/ask.ts';
import { ESCALATION_INSTRUCTION } from '../src/guide/blocks.ts';
import { GUIDE_TOOLS } from '../src/guide/tools.ts';
import { FAILURE_TEXT, SERVER_INSTRUCTIONS } from '../src/mcp-shim/server.ts';
import { TOOLS } from '../src/query/tools.ts';
import { WORDING } from '../src/rulebook/families/wording.ts';
import { AGENT_TEXTS, PENDING, faultsOf, fileTexts, sourceTexts, tableTexts } from './ste100-inventory.ts';
import type { AgentText } from './ste100-inventory.ts';
import { countWords, measureText, sentencesOf } from './ste100.ts';
import type { Finding, TextForm } from './ste100.ts';

// The measured limits of the text that agents read (FOUND-08, D-23). Every sentence here is made up for these tests
// about Atlas.

const found = (text: string, form: TextForm = 'markdown'): Finding[] => measureText(text, { form });
const rules = (text: string, form: TextForm = 'markdown'): string[] => found(text, form).map(({ rule }) => rule);

/** A sentence of `count` words that starts with `first`. */
const sentence = (count: number, first = 'Atlas'): string => `${[first, ...Array<string>(count - 1).fill('index')].join(' ')}.`;

test('an instruction of 20 words passes and one of 21 fails', () => {
  assert.deepEqual(found(`1. ${sentence(20)}`), []);
  assert.deepEqual(found(`- ${sentence(20, 'Ask')}`), []);
  assert.deepEqual(found(`1. ${sentence(21)}`), [{ where: '1:4', rule: 'long-instruction', found: '21' }]);
  assert.deepEqual(found(`- ${sentence(21, 'Ask')}`), [{ where: '1:3', rule: 'long-instruction', found: '21' }]);
  // A list item that says what not to do, and one in bold, are instructions too.
  assert.deepEqual(rules(`- Never ${sentence(20, 'index')}`), ['long-instruction']);
  assert.deepEqual(rules(`* **Ask** ${sentence(20, 'index')}`), ['long-instruction']);
  // Each sentence of a step is an instruction.
  assert.deepEqual(rules(`2. Ask Atlas first. ${sentence(21, 'The')}`), ['long-instruction']);
});

test('another sentence of 25 words passes and one of 26 fails', () => {
  assert.deepEqual(found(sentence(25)), []);
  assert.deepEqual(found(sentence(26)), [{ where: '1:1', rule: 'long-sentence', found: '26' }]);
  // A list item that does not start with a verb describes, and a paragraph is no list item.
  assert.deepEqual(found(`- ${sentence(25, 'The')}`), []);
  assert.deepEqual(rules(`- ${sentence(26, 'The')}`), ['long-sentence']);
  assert.deepEqual(found(sentence(25, 'Ask')), []);
  // Lines that wrap are one sentence.
  const wrapped = sentence(26).replace(/ index index index/, ' index\nindex index');
  assert.deepEqual(rules(wrapped), ['long-sentence']);
});

test('a paragraph of six sentences passes and one of seven fails', () => {
  const six = Array<string>(6).fill('Atlas answers.').join(' ');
  assert.deepEqual(found(six), []);
  assert.deepEqual(found(`${six} Atlas waits.`), [{ where: '1:1', rule: 'long-paragraph', found: '7' }]);
  assert.deepEqual(found(`${six}\n\nAtlas waits.`), []);
  assert.deepEqual(rules(`- ${six} Atlas waits.`), ['long-paragraph']);
});

test('a semicolon and a contraction in prose are findings', () => {
  assert.deepEqual(found('Atlas reads the file; the host waits.'), [{ where: '1:21', rule: 'semicolon', found: ';' }]);
  assert.deepEqual(found("Atlas can't read it."), [{ where: '1:10', rule: 'contraction', found: "'" }]);
  assert.deepEqual(found('It’s not indexed.'), [{ where: '1:3', rule: 'contraction', found: '’' }]);
  assert.deepEqual(rules("We're late, they've gone and you'll see.", 'string'), ['contraction', 'contraction', 'contraction']);
  // In parentheses and in a link's text it is prose still.
  assert.deepEqual(rules('Atlas waits (the host isn’t up).'), ['contraction']);
  assert.deepEqual(rules('See [the list; all of it](docs/list.md).'), ['semicolon']);
  // A possessive is no contraction.
  assert.deepEqual(found("The host's port and the agent's text."), []);
});

test('a code span, a fence and a quotation hold no finding', () => {
  assert.deepEqual(found('Atlas runs `a; b` and ``it`s; fine`` now.'), []);
  assert.deepEqual(found('```sh\necho "can\'t"; exit 1\n```\n\nAtlas waits.'), []);
  assert.deepEqual(found('- Run this:\n\n  ~~~\n  a; isn\'t b\n  ~~~\n'), []);
  assert.deepEqual(found('Atlas answers "don\'t stop; wait" here.'), []);
  assert.deepEqual(found('Atlas answers “it’s late; wait” here.'), []);
});

test('a code span counts as one word', () => {
  assert.equal(countWords('Run `npm run schema:check` now.'), 3);
  assert.equal(countWords('Read src/guide/tools.ts first.'), 3);
  assert.equal(countWords('The read-only host waits.'), 4);
  assert.equal(countWords('The text stops at 64 KiB.'), 5);
  assert.equal(countWords('It waits 30 minutes.'), 3);
  assert.equal(countWords('The host (the one process of a user) waits.'), 4);
  assert.equal(countWords('The reply is "not indexed yet" today.'), 5);
  assert.equal(countWords('See [the host page](docs/host.md) now.'), 5);
  assert.equal(countWords('Read https://example.test/a;b now.'), 3);
  assert.equal(countWords('Atlas — the host — waits.'), 4);
});

test('an abbreviation does not end a sentence', () => {
  assert.equal(sentencesOf('Ask about a name, e.g. Atlas or the host.', { form: 'string' }).length, 1);
  assert.equal(sentencesOf('Ask about one file, i.e. The host page.', { form: 'string' }).length, 1);
  assert.equal(sentencesOf('It reads docs, rules, etc. The host waits.', { form: 'string' }).length, 2);
  assert.equal(sentencesOf('It reads version 1.2.3 of tools.ts today.', { form: 'string' }).length, 1);
  assert.equal(sentencesOf('Atlas says "Not built yet." Ask again later.', { form: 'string' }).length, 2);
});

test('a heading is no sentence and a colon before a list ends one', () => {
  assert.deepEqual(sentencesOf('# Ask Atlas\n\nDo these:\n- Ask.\n- Wait.', { form: 'markdown' }), [
    { where: '3:1', words: 2, instruction: false },
    { where: '4:3', words: 1, instruction: true },
    { where: '5:3', words: 1, instruction: true },
  ]);
  const lead = `${sentence(14).slice(0, -1)}:`;
  assert.deepEqual(found(`${lead}\n- ${sentence(14, 'The')}`), []);
  assert.deepEqual(found(`${lead}\n- ${sentence(14, 'The')}`, 'string'), []);
  assert.deepEqual(found(`## ${sentence(40)}`), []);
});

test('a code fence, a table of values and front matter are skipped', () => {
  const front = ['---', 'name: atlas-example', `note: ${sentence(40)}; isn't`, 'description: Ask Atlas first.', '---', ''].join('\n');
  const table = ['| Code | Size |', '| --- | ---: |', '| `a; b` | 64 KiB |', '| not built | 3 |', ''].join('\n');
  assert.deepEqual(found(`${front}\n\`\`\`\n${sentence(40)}; isn't\n\`\`\`\n\n${table}`), []);
  // The description of a skill is read by the agent, so it is measured, at the place of its key.
  assert.deepEqual(found('---\nname: a\ndescription: Ask first; then wait.\n---\nAtlas waits.'), [
    { where: '3:1', rule: 'semicolon', found: ';' },
  ]);
  assert.deepEqual(rules(`---\ndescription: >\n  ${sentence(26)}\n---\n`), ['long-sentence']);
  // A cell of prose is no value.
  assert.deepEqual(found(`| When | Ask |\n| --- | --- |\n| Before an edit | ${sentence(26)} |`), [
    { where: '3:20', rule: 'long-sentence', found: '26' },
  ]);
  assert.deepEqual(rules('| When |\n| --- |\n| You can not edit; ask first. |'), ['semicolon']);
});

test('each slot of a string counts as one word', () => {
  assert.equal(countWords('{api} is missing in {lacking}.'), 5);
  assert.equal(countWords('Use {a better name} instead.'), 3);
  assert.deepEqual(found(`${sentence(24).slice(0, -1)} {one slot of many words}.`, 'string'), []);
});

test('in a string each line stands by itself', () => {
  const lines = [`Profile: ${sentence(14).slice(0, -1)}`, `Tools: ${sentence(14).slice(0, -1)}`].join('\n');
  assert.deepEqual(found(lines, 'string'), []);
  // In Markdown a line that wraps is the same sentence.
  assert.deepEqual(rules(lines), ['long-sentence']);
});

test('a text without a sentence gives no finding', () => {
  assert.deepEqual(found(''), []);
  assert.deepEqual(found('', 'string'), []);
  assert.deepEqual(found('\n\n'), []);
  assert.deepEqual(found('# Atlas\n\n## The host\n\n### Ports\n'), []);
  assert.deepEqual(sentencesOf('# Atlas\n', { form: 'markdown' }), []);
});

test('two spellings of one letter count alike', () => {
  const composed = 'The café index isn’t ready; the café waits.'.normalize('NFC');
  const decomposed = composed.normalize('NFD');
  assert.notEqual(composed, decomposed);
  assert.deepEqual(sentencesOf(decomposed, { form: 'string' }), sentencesOf(composed, { form: 'string' }));
  assert.equal(countWords(decomposed), countWords(composed));
  assert.deepEqual(found(decomposed), found(composed));
  assert.deepEqual(rules(decomposed), ['contraction', 'semicolon']);
});

test('findings come in the order of their place', () => {
  const text = [
    `Atlas answers; it can't wait. ${Array<string>(6).fill('Atlas answers.').join(' ')}`,
    '',
    `1. ${sentence(21)}`,
    '',
    "The host isn't up.",
  ].join('\r\n');
  const expected: Finding[] = [
    { where: '1:1', rule: 'long-paragraph', found: '7' },
    { where: '1:14', rule: 'semicolon', found: ';' },
    { where: '1:22', rule: 'contraction', found: "'" },
    { where: '3:4', rule: 'long-instruction', found: '21' },
    { where: '5:13', rule: 'contraction', found: "'" },
  ];
  assert.deepEqual(found(text), expected);
  assert.deepEqual(found(text), expected);
});

// The inventory: every text that an agent reads, and the list of those that are not rewritten yet.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ids = (texts: readonly AgentText[]): string[] => texts.map(({ id }) => id);
const given = (id: string, text: string, form: TextForm = 'string'): AgentText => ({ id, form, read: () => text });

/** The environment of a git that looks at the repository of its `-C` folder alone, also when a hook runs the tests. */
function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[name];
  return env;
}
const git = (folder: string, ...args: string[]): string =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env: gitEnv() });

function write(folder: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  writeFileSync(path.join(folder, file), text);
}

/** A repository of its own that holds `files`, with those of `tracked` added to git. */
function repository(t: TestContext, files: Readonly<Record<string, string>>, tracked = Object.keys(files)): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'ste100-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  git(folder, 'init', '--quiet');
  for (const [file, text] of Object.entries(files)) write(folder, file, text);
  git(folder, 'add', '--', ...tracked);
  return folder;
}

const skill = (name: string, body: string): string => `---\nname: ${name}\ndescription: Ask Atlas first.\n---\n\n${body}\n`;

test('every text an agent reads is in the inventory', () => {
  const listed = new Set(ids(AGENT_TEXTS));
  assert.equal(listed.size, AGENT_TEXTS.length, 'each name stands once');
  for (const text of AGENT_TEXTS) assert.notEqual(text.read().trim(), '', `${text.id} reads as nothing`);

  const skills = readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  assert.ok(skills.length > 0);
  for (const { name } of skills) assert.ok(listed.has(`skills/${name}/SKILL.md`), `skills/${name} is not listed`);
  assert.ok(listed.has('.claude/CLAUDE.md'));
  const okf = git(root, 'ls-files', '-z', '--', 'okf').split('\0').filter((file) => file.endsWith('.md'));
  assert.ok(okf.length > 0);
  for (const file of okf) assert.ok(listed.has(file), `${file} is not listed`);

  const read = new Set(AGENT_TEXTS.map((text) => text.read()));
  for (const [file, tools] of [['src/guide/tools.ts', GUIDE_TOOLS], ['src/query/tools.ts', TOOLS]] as const) {
    for (const { name, description, inputSchema } of tools) {
      assert.ok(listed.has(`${file}#${name}`), `the description of ${name} is not listed`);
      assert.ok(read.has(description));
      JSON.stringify(z.toJSONSchema(inputSchema, { io: 'input' }), (key, value: unknown) => {
        if (key === 'description' && typeof value === 'string') assert.ok(read.has(value), `a field of ${name} is not listed: ${value}`);
        return value;
      });
    }
  }
  for (const [name, text] of Object.entries(WORDING)) {
    // An example is code and no text of Atlas's.
    if (name !== 'importThenTestExample') assert.ok(read.has(text), `WORDING.${name} is not listed`);
  }
  for (const text of [SERVER_INSTRUCTIONS, FAILURE_TEXT, ESCALATION_INSTRUCTION, NOTHING_ENFORCED, CONFIG_NOT_COMMITTED]) {
    assert.ok(read.has(text), `not listed: ${text}`);
  }
  for (const file of [
    'src/guide/context.ts',
    'src/guide/blocks.ts',
    'src/guide/ask.ts',
    'src/guide/tell.ts',
    'src/host/guide.ts',
    'src/hook-adapters/block-text.ts',
    'src/hook-adapters/common.ts',
    'src/bin/hook-command.ts',
    'src/tenant/messages.ts',
    'src/rulebook/families/wording.ts',
  ]) {
    assert.ok(AGENT_TEXTS.some(({ id }) => id.startsWith(`${file}#`)), `no text of ${file} is listed`);
  }
});

test('the sentences of the front matter of an okf file are measured at their places', (t) => {
  const front = '---\ntype: Decision\nx-atlas-verdict:\n  verdict: keep\n  evidence:\n    - "Atlas waits; then it answers."\n---';
  const folder = repository(t, { '.claude/CLAUDE.md': '# Atlas\n', 'okf/a.md': `${front}\n\nAtlas waits.\n` });
  assert.deepEqual(faultsOf(fileTexts(folder), []), ['okf/a.md 6:19 semicolon ;']);
});

test('a text outside the pending list is named with rule and place', () => {
  const faults = faultsOf([given('a#long', 'Atlas waits; then it answers.'), given('a#short', 'Atlas waits.')], []);
  assert.deepEqual(faults, ['a#long 1:12 semicolon ;']);
  assert.deepEqual(faultsOf([given('a#long', 'Atlas waits; then it answers.')], ['a#long']), []);
});

test('a pending text that passes must leave the list', () => {
  assert.deepEqual(faultsOf([given('a#short', 'Atlas waits.')], ['a#short', 'a#gone']), [
    'a#short passes now: take it off the pending list',
    'a#gone is on the pending list and no text has this name: take it off the pending list',
  ]);
});

test('every text of the inventory passes or is pending', () => {
  assert.deepEqual(faultsOf(AGENT_TEXTS, PENDING), []);
  assert.equal(new Set(PENDING).size, PENDING.length, 'each pending name stands once');
});

test('a new skill and a new file of okf are measured without a change', (t) => {
  const folder = repository(t, { '.claude/CLAUDE.md': '# Atlas\n' });
  cpSync(path.join(root, 'skills'), path.join(folder, 'skills'), { recursive: true });
  write(folder, 'skills/x/SKILL.md', skill('x', 'Atlas waits; then it answers.'));
  write(folder, 'okf/decisions/new.md', '---\ntype: Decision\n---\n\nAtlas isn’t ready.\n');
  git(folder, 'add', '--', 'okf');
  const texts = fileTexts(folder).filter(({ id }) => id.startsWith('skills/x/') || id.startsWith('okf/'));
  assert.deepEqual(ids(texts), ['okf/decisions/new.md', 'skills/x/SKILL.md']);
  assert.deepEqual(faultsOf(texts, []), ['okf/decisions/new.md 5:10 contraction ’', 'skills/x/SKILL.md 6:12 semicolon ;']);
});

test('a skill or command file outside skills is found when git tracks it', (t) => {
  const body = 'Atlas waits.';
  const files = {
    '.claude/CLAUDE.md': '# Atlas\n',
    'tools/agent/SKILL.md': skill('agent', body),
    '.cursor/commands/ask.md': `${body}\n`,
    'plugin/helper.md': skill('helper', body),
    'docs/page.md': `---\nname: page\n---\n\n${body}\n`,
    '.claude/skills/installed/SKILL.md': skill('installed', body),
  };
  const folder = repository(t, files, Object.keys(files).filter((file) => !file.startsWith('.claude/skills/')));
  assert.deepEqual(ids(fileTexts(folder)).sort(), [
    '.claude/CLAUDE.md',
    '.cursor/commands/ask.md',
    'plugin/helper.md',
    'tools/agent/SKILL.md',
  ]);
});

test('a new text of a listed table or file is measured without a change', (t) => {
  assert.deepEqual(
    tableTexts('src/x.ts', 'WORDS', { one: 'Atlas waits.', more: { two: ['It answers.'] }, count: 2 }).map((text) => [text.id, text.read()]),
    [
      ['src/x.ts#WORDS.one', 'Atlas waits.'],
      ['src/x.ts#WORDS.more.two.0', 'It answers.'],
    ],
  );
  const source = [
    "import { x } from './a-module-with-a-long-name.ts';",
    "const NOTE = 'No person has approved this.';",
    "const LONG = 'Atlas was unreachable ' +",
    "  `${x} times today.`;",
    "const code = 'bad_request';",
  ].join('\n');
  const folder = repository(t, { 'src/x.ts': source });
  assert.deepEqual(
    sourceTexts(folder, 'src/x.ts').map((text) => [text.id, text.read()]),
    [
      ['src/x.ts#No person has approved', 'No person has approved this.'],
      ['src/x.ts#Atlas was unreachable {value}', 'Atlas was unreachable {value} times today.'],
    ],
  );
});

test('a quotation stands in its text word for word', () => {
  const quoted = AGENT_TEXTS.filter(({ quotations }) => quotations !== undefined);
  assert.ok(ids(quoted).includes('okf/decisions/alpha-verdict-ci-gates.md'));
  for (const { id, quotations = [] } of quoted) {
    for (const { text, why } of quotations) {
      assert.ok(readFileSync(path.join(root, id), 'utf8').includes(text), `${id} no longer holds its quotation`);
      assert.notEqual(why, '');
    }
  }
});

test('the maintainers comment of the project instructions is not measured', () => {
  const entry = AGENT_TEXTS.find(({ id }) => id === '.claude/CLAUDE.md');
  assert.ok(entry !== undefined);
  const file = readFileSync(path.join(root, '.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(!entry.read().includes('<!--'));
  // Every line keeps its number, so a finding still says where to look.
  assert.equal(entry.read().split('\n').length, file.split('\n').length);
});

test('two runs at the same time give the same findings', async () => {
  const program = [
    `import { AGENT_TEXTS } from ${JSON.stringify(new URL('./ste100-inventory.ts', import.meta.url).href)};`,
    `import { measureText } from ${JSON.stringify(new URL('./ste100.ts', import.meta.url).href)};`,
    'const found = AGENT_TEXTS.map((text) => [text.id, measureText(text.read(), { form: text.form })]);',
    'process.stdout.write(JSON.stringify(found));',
  ].join('\n');
  const files = (): string[] =>
    AGENT_TEXTS.map(({ id }) => path.join(root, id))
      .filter((file) => existsSync(file))
      .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex'));
  const before = files();
  assert.ok(before.length > 0);
  const run = async (): Promise<string> =>
    (await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', program], { cwd: root, maxBuffer: 16 * 1024 * 1024 })).stdout;
  const [first, second] = await Promise.all([run(), run()]);
  assert.ok((JSON.parse(first) as unknown[]).length === AGENT_TEXTS.length);
  assert.equal(first, second);
  assert.deepEqual(files(), before);
});
