import assert from 'node:assert/strict';
import { test } from 'node:test';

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
