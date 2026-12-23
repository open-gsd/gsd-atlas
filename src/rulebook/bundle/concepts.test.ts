import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONCEPT_MAX_BYTES, CONCEPT_TYPES, readExceptionConcept, readLoweringConcept, readRuleConcept } from './concepts.ts';
import type { ConceptResult } from './concepts.ts';

const file = (frontmatter: string, body = ''): string => `---\n${frontmatter}---\n${body}`;

const RULE = `type: Governed Rule
title: Use the project logger
x-atlas-check:
  kind: banned_import
  specifier: example-logger
  folders: [src/app/, lib]
x-atlas-approved-way:
  text: Import the logger from src/log.
  example: "import { log } from './log.ts'"
x-atlas-platforms: [node]
`;

const EXCEPTION = `type: Rule Exception
x-atlas-exception:
  rule: atlas/experimental-api
  api: node:widgets#frobnicate
  in: src/legacy.ts
  until: 2026-12-31
`;
const REASON = 'The old path stays until the rewrite lands.\n';

const LOWERING = `type: Rule Lowering
x-atlas-lowering:
  rule: atlas/deprecated-api
`;

const HASH = 'a'.repeat(64);

function value<T>(result: ConceptResult<T>): T {
  assert.ok(result.ok, `the concept reads: ${JSON.stringify(result)}`);
  return result.value;
}

const rule = (frontmatter: string, body = '') => readRuleConcept('logger', file(frontmatter, body));
const exception = (frontmatter: string, body = REASON) => readExceptionConcept('legacy', file(frontmatter, body));
const lowering = (frontmatter: string, body = REASON) => readLoweringConcept('deprecated', file(frontmatter, body));
const checkRule = (check: string, rest = '') => rule(`type: Governed Rule\ntitle: T\nx-atlas-check: ${check}\n${rest}`);
const refused = (result: ConceptResult<unknown>, problem: string, field?: string, message?: string): void => {
  assert.deepEqual(result, field === undefined ? { ok: false, problem } : { ok: false, problem, field }, message);
};

test('a rule without a check is guidance', () => {
  const guidance = value(rule('type: Governed Rule\ntitle: Prefer small modules\n', 'Keep a module small.\n'));
  assert.equal(guidance.check, null);
  assert.equal(guidance.approved_way, null);
  assert.equal(guidance.title, 'Prefer small modules');
  assert.equal(guidance.body, 'Keep a module small.\n');
  assert.equal(guidance.id, 'logger');
  assert.deepEqual(guidance.sources, []);
  assert.deepEqual(guidance.platforms, []);
  assert.deepEqual(guidance.ignored_keys, []);

  const advice = value(checkRule('{kind: banned_symbol, symbol: "node:widgets#frobnicate"}'));
  assert.equal(advice.approved_way, null);
});

test('each check kind reads with its fields', () => {
  const banned = value(rule(RULE));
  assert.deepEqual(banned.check, { kind: 'banned_import', specifier: 'example-logger', folders: ['src/app', 'lib'] });
  assert.deepEqual(banned.approved_way, { text: 'Import the logger from src/log.', example: "import { log } from './log.ts'" });
  assert.deepEqual(banned.platforms, ['node']);

  assert.deepEqual(value(checkRule('{kind: banned_import, specifier: "@acme/gears/*"}')).check, {
    kind: 'banned_import',
    specifier: '@acme/gears/*',
    folders: null,
  });
  assert.deepEqual(value(checkRule('{kind: banned_symbol, symbol: "global#frobGlobal"}')).check, { kind: 'banned_symbol', symbol: 'global#frobGlobal' });
  assert.deepEqual(value(checkRule('{kind: required_lint_rule, linter_rule: "@typescript-eslint/no-floating-promises"}')).check, {
    kind: 'required_lint_rule',
    linter_rule: '@typescript-eslint/no-floating-promises',
    options: null,
  });
  assert.deepEqual(value(checkRule('{kind: required_lint_rule, linter_rule: no-frob, options: [{ignoreVoid: false}]}')).check, {
    kind: 'required_lint_rule',
    linter_rule: 'no-frob',
    options: [{ ignoreVoid: false }],
  });
});

test('folders are inside the repository', () => {
  const folders = (list: string) => checkRule(`{kind: banned_import, specifier: example-logger, folders: ${list}}`);
  for (const list of ['["/abs"]', '["../x"]', '["a/../b"]', '["./a"]', '["a//b"]', '["C:/x"]', "['a\\b']", '[""]', '["."]', '[]', 'src', '[1]']) {
    refused(folders(list), 'invalid_value', 'folders', list);
  }
});

test('an unknown check is named', () => {
  refused(checkRule('{kind: banned_regex, pattern: x}'), 'unknown_check', 'kind');
  refused(checkRule('{kind: constructor}'), 'unknown_check', 'kind');
  refused(checkRule('{specifier: example-logger}'), 'missing_field', 'kind');
  for (const check of ['', 'banned_import', '[banned_import]']) refused(checkRule(check), 'invalid_value', 'x-atlas-check', check);
  // A misspelt key would widen the rule without a word, so the check is refused.
  refused(checkRule('{kind: banned_import, specifier: example-logger, folder: [src]}'), 'invalid_value', 'x-atlas-check');
});

test('a missing field is named', () => {
  refused(rule('type: Governed Rule\n'), 'missing_field', 'title');
  refused(rule('type: Governed Rule\ntitle:\n'), 'missing_field', 'title');
  refused(rule('type: Governed Rule\ntitle: "  "\n'), 'missing_field', 'title');
  refused(rule('type: Governed Rule\ntitle: 3\n'), 'invalid_value', 'title');
  refused(checkRule('{kind: banned_import}'), 'missing_field', 'specifier');
  refused(checkRule('{kind: banned_symbol}'), 'missing_field', 'symbol');
  refused(checkRule('{kind: required_lint_rule}'), 'missing_field', 'linter_rule');
  refused(rule('type: Governed Rule\ntitle: T\nx-atlas-approved-way: {example: x}\n'), 'missing_field', 'text');
  refused(exception(EXCEPTION, ''), 'missing_field', 'reason');
  refused(exception(EXCEPTION, ' \r\n\r\n'), 'missing_field', 'reason');
  refused(lowering(LOWERING, ''), 'missing_field', 'reason');
  refused(exception('type: Rule Exception\n'), 'missing_field', 'rule');
  refused(exception('type: Rule Exception\nx-atlas-exception: {api: lib#frobText}\n'), 'missing_field', 'rule');
  refused(exception('type: Rule Exception\nx-atlas-exception: {rule: atlas/experimental-api}\n'), 'missing_field', 'api');
  refused(lowering('type: Rule Lowering\n'), 'missing_field', 'rule');
});

test('an exception and a lowering read with their fields', () => {
  const allowed = value(exception(`${EXCEPTION}  fact-sha256: ${HASH}\n`));
  assert.equal(allowed.rule, 'atlas/experimental-api');
  assert.equal(allowed.api, 'node:widgets#frobnicate');
  assert.equal(allowed.in, 'src/legacy.ts');
  assert.equal(allowed.until, '2026-12-31');
  assert.equal(allowed.fact_sha256, HASH);
  assert.equal(allowed.reason, 'The old path stays until the rewrite lands.');

  const whole = value(exception('type: Rule Exception\nx-atlas-exception: {rule: repo/logger, api: example-logger}\n'));
  assert.deepEqual([whole.in, whole.until, whole.expires_at, whole.fact_sha256], [null, null, null, null]);

  const lowered = value(lowering(LOWERING));
  assert.equal(lowered.rule, 'atlas/deprecated-api');
  assert.equal(lowered.reason, 'The old path stays until the rewrite lands.');

  refused(exception(`${EXCEPTION}  folder: src\n`), 'invalid_value', 'x-atlas-exception');
  refused(exception(`${EXCEPTION}  fact-sha256: abc\n`), 'invalid_value', 'fact-sha256');
  refused(exception('type: Rule Exception\nx-atlas-exception: {rule: repo/logger, api: example-logger, in: ../x}\n'), 'invalid_value', 'in');
  refused(lowering('type: Rule Lowering\nx-atlas-lowering: {rule: atlas/deprecated-api, api: lib#frobText}\n'), 'invalid_value', 'x-atlas-lowering');
});

test('until is a calendar date that holds through the end of that day in UTC', () => {
  const until = (date: string) => exception(EXCEPTION.replace('2026-12-31', date));
  assert.equal(value(until('2026-12-31')).expires_at, Date.parse('2027-01-01T00:00:00.000Z'));
  assert.equal(value(until('"2028-02-29"')).expires_at, Date.parse('2028-03-01T00:00:00.000Z'));
  for (const date of ['2026-02-29', '2026-13-01', '2026-12-31T00:00:00Z', '31.12.2026', '2026-1-2', 'soon', '20261231']) {
    refused(until(date), 'invalid_value', 'until', date);
  }
});

test('an api that is not a symbol key and an id outside the alphabet are refused', () => {
  const api = (key: string) => exception(`type: Rule Exception\nx-atlas-exception:\n  rule: atlas/experimental-api\n  api: ${JSON.stringify(key)}\n`);
  for (const key of [
    'node:widgets',
    'node:widgets/promises#spin',
    'node:widgets#Gear.make',
    'node:process#frob',
    'global#frobGlobal',
    'lib#Gear.make',
    'example-logger',
    '@acme/gears/lib#gear',
    './local/gear.ts#spin',
    '#internal/gear#spin',
  ]) {
    assert.equal(value(api(key)).api, key);
  }
  for (const key of ['node:', 'node:#spin', 'node:widgets#', '#', 'a#b#c', 'node:widgets#frob()', 'node widgets', 'lib#a..b', 'lib#.a', 'a\tb', 'x'.repeat(600)]) {
    refused(api(key), 'invalid_value', 'api', JSON.stringify(key));
  }

  const named = (id: string) => readRuleConcept(id, file('type: Governed Rule\ntitle: T\n'));
  for (const id of ['logger', 'team/no-frob', 'a.b/c-1', 'okf/decisions/1-title']) assert.equal(value(named(id)).id, id);
  for (const id of ['', 'Logger', 'no_frob', 'a b', '/a', 'a/', 'a//b', '../a', 'a/./b']) refused(named(id), 'invalid_value', 'id', id);
  for (const ruleId of ['Atlas/x', 'atlas/x y', 'atlas/../x']) {
    refused(lowering(`type: Rule Lowering\nx-atlas-lowering: {rule: ${JSON.stringify(ruleId)}}\n`), 'invalid_value', 'rule', ruleId);
  }
});

test('a status is draft, stable or deprecated, and stable when absent', () => {
  const status = (line: string) => rule(`type: Governed Rule\ntitle: T\n${line}`);
  assert.equal(value(status('')).status, 'stable');
  for (const name of ['draft', 'stable', 'deprecated']) assert.equal(value(status(`status: ${name}\n`)).status, name);
  for (const line of ['status: final\n', 'status: Stable\n', 'status:\n']) refused(status(line), 'invalid_value', 'status', line);
});

test('sources and platforms are lists', () => {
  const sources = value(rule('type: Governed Rule\ntitle: T\nsources: [{resource: "https://example.test/a"}, notes]\n')).sources;
  assert.deepEqual(sources, [{ resource: 'https://example.test/a' }, 'notes']);
  refused(rule('type: Governed Rule\ntitle: T\nsources: notes\n'), 'invalid_value', 'sources');
  for (const platforms of ['node', '[]', '[""]', '[1]']) refused(rule(`type: Governed Rule\ntitle: T\nx-atlas-platforms: ${platforms}\n`), 'invalid_value', 'x-atlas-platforms', platforms);
});

test('other OKF keys are kept', () => {
  const kept = value(rule(`${RULE}description: A note\nx-team-owner: platform\ntags: [a]\n`));
  assert.equal(kept.frontmatter['x-team-owner'], 'platform');
  assert.equal(kept.frontmatter['description'], 'A note');
  assert.deepEqual(kept.ignored_keys, []);
  assert.deepEqual(value(rule(`${RULE}x-atlas-approval: {content-sha256: ${HASH}, atlas: "1"}\nx-atlas-lifecycle-review: due\n`)).ignored_keys, []);
});

test('a rule cannot set its own derivation class', () => {
  const claims = 'x-atlas-derivation: exact_fact\n';
  for (const concept of [value(rule(`${RULE}${claims}`)), value(exception(`${EXCEPTION}${claims}`)), value(lowering(`${LOWERING}${claims}`))]) {
    assert.deepEqual(concept.ignored_keys, ['x-atlas-derivation']);
    assert.ok(!('derivation' in concept) && !('class' in concept));
  }
  // An Atlas key that belongs to another type has no effect either, and is reported.
  assert.deepEqual(value(exception(`${EXCEPTION}x-atlas-check: {kind: banned_symbol}\n`)).ignored_keys, ['x-atlas-check']);
});

test('the size limit counts bytes', () => {
  assert.equal(CONCEPT_MAX_BYTES, 262144);
  const head = file('type: Governed Rule\ntitle: T\n');
  const exact = head + 'a'.repeat(CONCEPT_MAX_BYTES - head.length);
  assert.equal(Buffer.byteLength(exact), CONCEPT_MAX_BYTES);
  assert.equal(readRuleConcept('logger', exact).ok, true);
  refused(readRuleConcept('logger', `${exact}a`), 'too_large');
  const twoByte = `${exact.slice(0, -1)}é`;
  assert.equal(twoByte.length, CONCEPT_MAX_BYTES);
  refused(readRuleConcept('logger', twoByte), 'too_large');
  refused(readExceptionConcept('legacy', `${exact}a`), 'too_large');
  refused(readLoweringConcept('deprecated', `${exact}a`), 'too_large');
});

test('a byte order mark and CRLF change no field', () => {
  const cases = [
    { read: readRuleConcept, text: file(RULE, 'Why.\n\nMore.\n') },
    { read: readExceptionConcept, text: file(EXCEPTION, 'Why.\n\nMore.\n') },
    { read: readLoweringConcept, text: file(LOWERING, 'Why.\n\nMore.\n') },
  ];
  for (const { read, text } of cases) {
    const fields = (variant: string): unknown => {
      const { body, ...rest } = value<{ readonly body: string }>(read('x', variant));
      assert.ok(body.length > 0);
      return rest;
    };
    const plain = fields(text);
    const crlf = text.replaceAll('\n', '\r\n');
    for (const variant of [`\uFEFF${text}`, crlf, `\uFEFF${crlf}`]) assert.deepEqual(fields(variant), plain);
  }
});

test('a file that cannot be read is a named problem and never a throw', () => {
  const read = (text: string) => readRuleConcept('logger', text);
  refused(read(''), 'no_frontmatter');
  refused(read('# Notes\n'), 'no_frontmatter');
  refused(read(file(': [\n')), 'invalid_yaml');
  refused(read(file('type: Governed Rule\ntitle: a\ntitle: b\n')), 'invalid_yaml');
  refused(read(file('- a\n')), 'not_a_mapping');
  refused(read(file('')), 'not_a_mapping');
  refused(read(file('title: T\n')), 'wrong_type');
  refused(read(file(EXCEPTION)), 'wrong_type');
  refused(read(file('type: governed rule\ntitle: T\n')), 'wrong_type');
  refused(readExceptionConcept('x', file(RULE)), 'wrong_type');
  refused(readLoweringConcept('x', file(RULE)), 'wrong_type');
  // Values that are not plain data would all hash alike, and one that holds itself cannot be hashed.
  for (const odd of ['!!set {a: null}', '!!omap [{a: 1}]', '!!timestamp 2026-12-23', '!!binary aGk=', '&a [*a]', '.nan', '.inf']) {
    refused(read(file(`type: Governed Rule\ntitle: T\nx-team-note: ${odd}\n`)), 'invalid_yaml', undefined, odd);
  }
  assert.deepEqual(CONCEPT_TYPES, { rule: 'Governed Rule', exception: 'Rule Exception', lowering: 'Rule Lowering', checklist: 'Checklist' });
});

test('a problem never repeats the text of the file', () => {
  const results = [
    rule('type: Governed Rule\ntitle: T\nstatus: s3cret\n'),
    checkRule('{kind: s3cret}'),
    checkRule('{kind: banned_import, specifier: example-logger, s3cret: 1}'),
    checkRule('{kind: banned_import, specifier: "s3cret value"}'),
    exception('type: Rule Exception\nx-atlas-exception: {rule: repo/logger, api: "s3cret key"}\n'),
    rule('type: s3cret\n'),
    rule('s3cret: [\n'),
  ];
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /s3cret/);
  }
});
