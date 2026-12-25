/**
 * The one writer of rule files (RULE-11, RULE-12, RULE-13; D-15, D-20, D-25, D-35; plan 05-24). Every repository here is a
 * temporary folder, and every rule, module, agent and person in it is invented, but for the Node module name that a test of
 * the `node:` prefix needs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';

import { createRealRunner } from '../command-runner/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import { applyChangeSet, previewApply } from './apply.ts';
import type { ApplyInput, ApplyRequest, PreviewInput } from './apply.ts';
import type { ActiveRule } from './authored.ts';
import { approvalOf, conceptHash, readRuleConcept } from './bundle/concepts.ts';
import { inForce } from './bundle/in-force.ts';
import { loadBundle } from './bundle/load.ts';
import { createFolderReader } from './bundle/reader.ts';
import { targetOfDraft } from './drafts.ts';
import { takesException } from './exceptions.ts';
import { exceptionFileName, RULE_IDS } from './judge.ts';
import type { Finding } from './judge.ts';
import { parseConcept } from './okf/frontmatter.ts';
import { applyPrecedence, emptyRuleSet, factHash } from './precedence.ts';
import type { RuleSet } from './precedence.ts';
import { createRepositoryWriter } from './profile/confirm.ts';

// ---------------------------------------------------------------------------------------------
// Helpers: a repository on disk, read through the confined reader the Host uses.

const NOW = Date.parse('2026-12-23T12:00:00.000Z');
const AT = '2026-12-23T12:00:00.000Z';
const VERSION = '0.0.0-test';
const API = 'node:widgets#frobnicate';
const RULE = 'atlas/experimental-api';
const REASON = 'Kept until the rewrite.';
const ALLOW: ApplyRequest = { op: 'allow', rule: RULE, api: API, reason: REASON };
const LOWER: ApplyRequest = { op: 'lower', rule: 'atlas/deprecated-api', reason: 'Too much at once.' };
const ALLOWED = `okf/atlas/exceptions/${exceptionFileName(RULE, API)}.md`;

interface Repo {
  readonly root: string;
  /** A folder beside the repository, for what lies outside it. */
  readonly outside: string;
}

async function inRepo(body: (repo: Repo) => Promise<void>): Promise<void> {
  const temp = makeTempDir();
  try {
    const base = realPath(temp.path);
    const root = path.join(base, 'repo');
    const outside = path.join(base, 'outside');
    fs.mkdirSync(root);
    fs.mkdirSync(outside);
    await body({ root, outside });
  } finally {
    temp.cleanup();
  }
}

function diskFs(dir: string): ProjectFs {
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: dir });
  return { readText: (file) => tree.readText(dir, file), exists: async () => new Set<string>() };
}

const onDisk = (root: string, file: string): string => path.join(root, ...file.split('/'));
const read = (root: string, file: string): string => fs.readFileSync(onDisk(root, file), 'utf8');
function write(root: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(onDisk(root, file)), { recursive: true });
  fs.writeFileSync(onDisk(root, file), text);
}
/** Every path under `dir`, sorted. */
const listing = (dir: string): string[] =>
  fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((p) => p.split(path.sep).join('/')).sort();

/** A hand-written rule as the host would hand it in. */
function activeRule(id: string, scope: 'repository' | 'shared' = 'repository'): ActiveRule {
  const result = readRuleConcept(id, '---\ntype: Governed Rule\ntitle: Use the project logger\n---\n');
  assert.ok(result.ok);
  return { id, scope, concept: result.value, enforced: false };
}
const SET: RuleSet = { ...emptyRuleSet(), rules: [activeRule('logger'), activeRule('house/logger', 'shared')] };

const inputFor = (root: string, request: ApplyRequest, over: Partial<PreviewInput> = {}): PreviewInput => ({
  fs: diskFs(root),
  set: SET,
  request,
  now: NOW,
  ...over,
});

async function previewOf(root: string, request: ApplyRequest, over: Partial<PreviewInput> = {}) {
  const preview = await previewApply(inputFor(root, request, over));
  assert.ok(preview.ok, `the preview is made: ${JSON.stringify(preview)}`);
  return preview;
}

const signing = (root: string): Omit<ApplyInput, keyof PreviewInput | 'previewSha256'> => ({
  writer: createRepositoryWriter(root),
  humanId: 'reviewer',
  origin: 'cli',
  clock: { now: () => NOW },
  version: VERSION,
});

/** Applies as a person at the CLI would: with the hash of a preview of the same request, unless `over` says otherwise. */
async function apply(root: string, request: ApplyRequest, over: Partial<ApplyInput> = {}) {
  const input = inputFor(root, request, over);
  const previewSha256 = 'previewSha256' in over ? over.previewSha256 : (await previewOf(root, request, over)).sha256;
  return applyChangeSet({ ...input, ...signing(root), ...over, previewSha256 });
}

const concept = (root: string, file: string) => {
  const parsed = parseConcept(read(root, file));
  assert.ok(!('error' in parsed), 'the file parses');
  return parsed;
};

const verifiedOf = (root: string, file: string) => concept(root, file).frontmatter['verified'] as readonly { by: string; at: string }[];

/** `written` without the lines `shown` does not have, which must be every line `shown` has, in order. */
function addedLines(shown: string, written: string): string[] {
  const added: string[] = [];
  const left = shown.split('\n');
  let next = 0;
  for (const line of written.split('\n')) {
    if (next < left.length && line === left[next]) next += 1;
    else added.push(line);
  }
  assert.equal(next, left.length, `every shown line is written, in order:\n${written}`);
  return added;
}

const loaded = (root: string) => loadBundle({ reader: createFolderReader(path.join(root, 'okf')), adapter: 'repository', root: '' });

const finding = (rule = RULE, key = API): Finding => ({
  rule: { id: rule, title: 'A rule', source: 'a test', status: 'stable', enforced_as: 'exact_fact', applies_to: ['node'] },
  key,
  path: 'src/legacy.ts',
  approved_way: { text: 'Use the stable call.' },
  facts: [{ statement: `${key} is experimental.`, citation: { source: 'a test' } }],
});

const refusedWith = (code: 'not_permitted' | 'bad_request', reason: string) => ({ ok: false, code, reason });

// ---------------------------------------------------------------------------------------------
// Allow and lower.

test('a person allows a use and the judge honours it', async () => {
  await inRepo(async ({ root }) => {
    const request: ApplyRequest = { ...ALLOW, in: 'src/legacy.ts', until: '2026-12-31' };
    const factSha256 = factHash(finding());
    const preview = await previewOf(root, request, { factSha256 });
    assert.deepEqual(listing(root), [], 'a preview writes nothing');
    assert.equal(preview.path, ALLOWED);
    assert.equal(preview.path, targetOfDraft(`okf/atlas/drafts/exceptions/${exceptionFileName(RULE, API)}.md`));
    assert.equal(preview.replaces, false);
    assert.match(preview.sha256, /^[0-9a-f]{64}$/);
    assert.equal(
      preview.text,
      [
        '---',
        'type: Rule Exception',
        `title: Allow ${API} under ${RULE}`,
        'status: stable',
        'x-atlas-exception:',
        `  rule: ${RULE}`,
        `  api: ${API}`,
        '  in: src/legacy.ts',
        '  until: 2026-12-31',
        `  fact-sha256: ${factSha256}`,
        '---',
        '',
        REASON,
        '',
      ].join('\n'),
    );

    assert.deepEqual(await apply(root, request, { factSha256 }), { ok: true, path: ALLOWED });
    const written = read(root, ALLOWED);
    const added = addedLines(preview.text, written);
    assert.match(added.join('\n'), /^generated:\n {2}by: gsd-atlas\/0\.0\.0-test\n {2}at: (.+)\nverified:\n {2}- by: human:reviewer\n {4}at: \1\nx-atlas-approval:\n {2}content-sha256: [0-9a-f]{64}\n {2}atlas: 0\.0\.0-test$/);
    assert.deepEqual(approvalOf(concept(root, ALLOWED)), { state: 'approved', by: 'human:reviewer', at: AT });

    const bundle = await loaded(root);
    assert.deepEqual(bundle.unreadable, []);
    const set: RuleSet = { ...emptyRuleSet(), exceptions: bundle.exceptions.map((each) => ({ id: each.id, scope: 'repository', concept: each })) };
    const judged = applyPrecedence({ breaks: [finding()], advice: [] }, set, '2026-12-31');
    assert.deepEqual(judged.breaks, []);
    assert.deepEqual(judged.allowed, [{ rule: RULE, key: API, exception: `repo/${exceptionFileName(RULE, API)}` }]);
    assert.deepEqual(judged.review, []);
  });
});

test('an api is written under its node: name', async () => {
  await inRepo(async ({ root }) => {
    const preview = await previewOf(root, { ...ALLOW, api: 'fs#frobnicate' });
    assert.equal(preview.path, `okf/atlas/exceptions/${exceptionFileName(RULE, 'node:fs#frobnicate')}.md`);
    assert.match(preview.text, /\n {2}api: node:fs#frobnicate\n/);
  });
});

test('a person lowers a built-in rule', async () => {
  await inRepo(async ({ root }) => {
    const file = 'okf/atlas/lowered/deprecated-api.md';
    const preview = await previewOf(root, LOWER);
    assert.equal(preview.path, file);
    assert.equal(
      preview.text,
      '---\ntype: Rule Lowering\ntitle: Lower atlas/deprecated-api to advice\nstatus: stable\nx-atlas-lowering:\n  rule: atlas/deprecated-api\n---\n\nToo much at once.\n',
    );
    assert.deepEqual(await apply(root, LOWER), { ok: true, path: file });
    assert.equal(approvalOf(concept(root, file)).state, 'approved');

    const bundle = await loaded(root);
    const set: RuleSet = { ...emptyRuleSet(), lowerings: bundle.lowerings.map((each) => ({ id: each.id, scope: 'repository', concept: each })) };
    const judged = applyPrecedence({ breaks: [finding('atlas/deprecated-api')], advice: [] }, set, '2026-12-23');
    assert.equal(judged.breaks.length, 0);
    assert.equal(judged.advice.length, 1);
    assert.deepEqual(await apply(root, LOWER), { ok: true, path: file, already: true });
  });
});

test('what cannot be allowed is refused by name and writes nothing', async () => {
  await inRepo(async ({ root }) => {
    const cases: readonly (readonly [Partial<Extract<ApplyRequest, { op: 'allow' }>>, string])[] = [
      [{ reason: '' }, 'missing_reason'],
      [{ reason: ' \n ' }, 'missing_reason'],
      [{ reason: undefined as unknown as string }, 'missing_reason'],
      [{ rule: 'atlas/nothing' }, 'unknown_rule'],
      [{ rule: 'repo/nothing' }, 'unknown_rule'],
      [{ rule: 'logger' }, 'unknown_rule'],
      [{ api: '' }, 'invalid_api'],
      [{ api: 'two words' }, 'invalid_api'],
      [{ api: 'a#b#c#d' }, 'invalid_api'],
      [{ api: undefined as unknown as string }, 'invalid_api'],
      [{ in: '' }, 'invalid_folder'],
      [{ in: '../elsewhere' }, 'invalid_folder'],
      [{ in: 'src/../../elsewhere' }, 'invalid_folder'],
      [{ in: '/etc' }, 'invalid_folder'],
      [{ in: 'C:\\elsewhere' }, 'invalid_folder'],
      [{ until: '2026-12-22' }, 'invalid_date'],
      [{ until: '2027-02-30' }, 'invalid_date'],
      [{ until: 'next week' }, 'invalid_date'],
      [{ reason: 'x'.repeat(262_144) }, 'unreadable'],
    ];
    for (const [over, reason] of cases) {
      const request = { ...ALLOW, ...over } as ApplyRequest;
      assert.deepEqual(await previewApply(inputFor(root, request)), refusedWith('bad_request', reason), JSON.stringify(over).slice(0, 80));
      assert.deepEqual(await apply(root, request, { previewSha256: 'a'.repeat(64) }), refusedWith('bad_request', reason));
    }
    assert.deepEqual(listing(root), []);
    assert.equal((await previewApply(inputFor(root, { ...ALLOW, until: '2026-12-23' }))).ok, true, 'the last day may be today');
    assert.equal((await previewApply(inputFor(root, { ...ALLOW, rule: 'repo/logger' }))).ok, true, "a repository's own rule");
  });
});

test('a business rule cannot be allowed here', async () => {
  await inRepo(async ({ root }) => {
    for (const rule of ['shared/house/logger', 'shared/nothing']) {
      const request: ApplyRequest = { ...ALLOW, rule };
      assert.deepEqual(await previewApply(inputFor(root, request)), refusedWith('not_permitted', 'business_rule'), rule);
      assert.deepEqual(await apply(root, request, { previewSha256: 'a'.repeat(64) }), refusedWith('not_permitted', 'business_rule'));
    }
    assert.deepEqual(listing(root), []);
  });
});

test('only a built-in rule is lowered', async () => {
  await inRepo(async ({ root }) => {
    const cases = [
      ['shared/house/logger', 'not_a_builtin_rule'],
      ['repo/logger', 'not_a_builtin_rule'],
      ['atlas/nothing', 'unknown_rule'],
      ['nothing', 'unknown_rule'],
    ] as const;
    for (const [rule, reason] of cases) {
      assert.deepEqual(await previewApply(inputFor(root, { ...LOWER, rule })), refusedWith('bad_request', reason), rule);
    }
    assert.deepEqual(await previewApply(inputFor(root, { ...LOWER, reason: ' ' })), refusedWith('bad_request', 'missing_reason'));
    assert.deepEqual(listing(root), []);
  });
});

test('the rules that protect the rule files are not opened', async () => {
  await inRepo(async ({ root }) => {
    const refused = refusedWith('not_permitted', 'protected_rule');
    for (const rule of ['atlas/protected-files', 'atlas/unreviewed-approval'] as const) {
      const requests: readonly ApplyRequest[] = [{ ...ALLOW, rule }, { ...LOWER, rule }];
      for (const request of requests) {
        assert.deepEqual(await previewApply(inputFor(root, request)), refused, `${request.op} ${rule}`);
        assert.deepEqual(await apply(root, request, { previewSha256: 'a'.repeat(64) }), refused, `${request.op} ${rule}`);
      }
    }
    assert.deepEqual(listing(root), []);
  });
});

test('a block offers an exception only where one is not refused', async () => {
  await inRepo(async ({ root }) => {
    for (const id of [...RULE_IDS, 'atlas/protected-files', 'atlas/unreviewed-approval']) {
      const preview = await previewApply(inputFor(root, { ...ALLOW, rule: id }));
      assert.equal(takesException({ id }), preview.ok || preview.reason !== 'protected_rule', id);
    }
    assert.equal(takesException({ id: 'shared/house/logger', bundle: 'house' }), false);
    assert.equal(takesException({ id: 'repo/logger' }), true);
  });
});

test("an agent's approval is refused", async () => {
  await inRepo(async ({ root }) => {
    const preview = await previewOf(root, ALLOW);
    const untouchable: ProjectFs = {
      readText: async () => assert.fail('nothing is read for an agent'),
      exists: async () => assert.fail('nothing is read for an agent'),
    };
    for (const origin of ['mcp', 'hook'] as const) {
      const result = await apply(root, ALLOW, { origin, previewSha256: preview.sha256, fs: untouchable });
      assert.deepEqual(result, refusedWith('not_permitted', 'not_a_person'));
    }
    for (const previewSha256 of [undefined, '']) {
      assert.deepEqual(await apply(root, ALLOW, { previewSha256 }), refusedWith('not_permitted', 'no_preview'));
    }
    for (const humanId of ['', 'two words', 'human:reviewer', 'a'.repeat(65), 'né']) {
      const result = await apply(root, ALLOW, { previewSha256: preview.sha256, humanId });
      assert.deepEqual(result, refusedWith('bad_request', 'invalid_human_id'), humanId);
    }
    assert.deepEqual(listing(root), []);
  });
});

test('a file that changed after its preview is not written', async () => {
  await inRepo(async ({ root }) => {
    const before = await previewOf(root, ALLOW);
    const theirs = '---\ntype: Rule Exception\nx-atlas-exception: {rule: atlas/experimental-api, api: node:widgets#frobnicate}\n---\nTheirs.\n';
    write(root, ALLOWED, theirs);
    assert.deepEqual(await apply(root, ALLOW, { previewSha256: before.sha256 }), refusedWith('not_permitted', 'stale_preview'));
    assert.equal(read(root, ALLOWED), theirs);

    const second = await previewOf(root, ALLOW);
    write(root, ALLOWED, `${theirs}More.\n`);
    assert.deepEqual(await apply(root, ALLOW, { previewSha256: second.sha256 }), refusedWith('not_permitted', 'stale_preview'));
    const third = await previewOf(root, ALLOW);
    const other: ApplyRequest = { ...ALLOW, reason: 'Another reason.' };
    assert.deepEqual(await apply(root, other, { previewSha256: third.sha256 }), refusedWith('not_permitted', 'stale_preview'));
    assert.equal(read(root, ALLOWED), `${theirs}More.\n`);
  });
});

test('the same allow twice writes once', async () => {
  await inRepo(async ({ root }) => {
    assert.deepEqual(await apply(root, ALLOW), { ok: true, path: ALLOWED });
    const written = read(root, ALLOWED);
    const preview = await previewOf(root, ALLOW);
    assert.equal(preview.replaces, false);
    assert.equal(preview.text, written);
    const later = { now: () => NOW + 60_000 };
    assert.deepEqual(await apply(root, ALLOW, { clock: later }), { ok: true, path: ALLOWED, already: true });
    assert.equal(read(root, ALLOWED), written);
  });
});

test('a new folder for the same api replaces the file', async () => {
  await inRepo(async ({ root }) => {
    await apply(root, ALLOW);
    const request: ApplyRequest = { ...ALLOW, in: 'src/legacy/' };
    const preview = await previewOf(root, request);
    assert.equal(preview.path, ALLOWED);
    assert.equal(preview.replaces, true);
    assert.match(preview.text, /\n {2}in: src\/legacy\n/);

    assert.deepEqual(await apply(root, request), { ok: true, path: ALLOWED });
    const verified = verifiedOf(root, ALLOWED);
    assert.deepEqual(verified.map((each) => each.by), ['human:reviewer', 'human:reviewer']);
    assert.ok(Date.parse(verified[1]?.at ?? '') > Date.parse(verified[0]?.at ?? ''), 'the new approval is later, on one clock');
    assert.equal(approvalOf(concept(root, ALLOWED)).state, 'approved');
    assert.equal(listing(root).filter((file) => file.endsWith('.md')).length, 1);
  });
});

test('a file that is not a readable exception is never written over', async () => {
  await inRepo(async ({ root }) => {
    for (const theirs of ['Notes.\n', '---\ntype: Decision\n---\nKept.\n', '---\ntype: [\n---\n']) {
      write(root, ALLOWED, theirs);
      assert.deepEqual(await previewApply(inputFor(root, ALLOW)), refusedWith('bad_request', 'unreadable'), theirs);
      assert.equal(read(root, ALLOWED), theirs);
    }
  });
});

test('a link that leads out of the repository is not written through', { skip: process.platform === 'win32' }, async () => {
  await inRepo(async ({ root, outside }) => {
    fs.mkdirSync(path.join(root, 'okf', 'atlas'), { recursive: true });
    fs.symlinkSync(outside, path.join(root, 'okf', 'atlas', 'exceptions'));
    const result = await previewApply(inputFor(root, ALLOW));
    if (result.ok) {
      assert.deepEqual(await apply(root, ALLOW), refusedWith('bad_request', 'write_refused'));
    } else assert.deepEqual(result, refusedWith('bad_request', 'write_refused'));
    assert.deepEqual(listing(outside), []);
  });
});

test('the text written is the text shown with the approval added', async () => {
  await inRepo(async ({ root }) => {
    const request: ApplyRequest = { ...ALLOW, reason: 'Ünïcode 漢字 "quoted": yes\r\n---\r\nsecond line \ud800', in: "src/a folder: with 'marks'" };
    const preview = await previewOf(root, request);
    assert.deepEqual(await apply(root, request), { ok: true, path: ALLOWED });
    const written = read(root, ALLOWED);
    addedLines(preview.text, written);
    assert.equal(written.includes('\r'), false);
    assert.equal(written.endsWith('\n\nÜnïcode 漢字 "quoted": yes\n---\nsecond line �\n'), true);
    assert.equal(approvalOf(concept(root, ALLOWED)).state, 'approved');
    assert.deepEqual((await loaded(root)).unreadable, []);
  });
});

test('two changes run one after the other', async () => {
  await inRepo(async ({ root }) => {
    let writing = 0;
    let most = 0;
    const slow = () => {
      const writer = createRepositoryWriter(root);
      return {
        ...writer,
        async writeText(file: string, text: string) {
          writing += 1;
          most = Math.max(most, writing);
          for (let i = 0; i < 20; i += 1) await turn();
          const result = await writer.writeText(file, text);
          writing -= 1;
          return result;
        },
      };
    };
    const preview = await previewOf(root, ALLOW);
    const both = await Promise.all([1, 2].map(() => apply(root, ALLOW, { previewSha256: preview.sha256, writer: slow() })));
    assert.deepEqual(both, [{ ok: true, path: ALLOWED }, refusedWith('not_permitted', 'stale_preview')]);

    const two = await Promise.all([
      apply(root, LOWER, { writer: slow() }),
      apply(root, { ...ALLOW, rule: 'atlas/api-availability' }, { writer: slow() }),
    ]);
    assert.deepEqual(
      two.map((result) => result.ok),
      [true, true],
    );
    assert.equal(most, 1, 'one write at a time in one repository');
  });
});

// ---------------------------------------------------------------------------------------------
// Approve.

const RULE_FILE = 'okf/atlas/rules/logger.md';
const RULE_DRAFT = 'okf/atlas/drafts/rules/logger.md';
const approveOf = (file: string): ApplyRequest => ({ op: 'approve', path: file });
const EARLIER = '2026-12-21T09:00:00Z';

/** A rule a person wrote by hand, in a layout no tool would write. Nobody has approved it. */
const BY_HAND = `---
# Kept by the web team.
type: Governed Rule
title: Use the project logger # the one in src/log
x-atlas-check: {kind: banned_import, specifier: example-logger, folders: [src/app/, lib]}
x-atlas-approved-way:
    text: Import the logger from src/log.
generated: {by: "human:owner-id", at: "2026-12-20T08:00:00Z"}
sources:
- docs/logging.md
---
One logger.
`;

const DRAFT = `---
type: Governed Rule
title: Use the project logger
status: draft # proposed
generated:
  by: agent:claude-code
  at: 2026-12-22T10:00:00Z
x-atlas-approved-way:
  text: Import the logger from src/log.
---
One logger, also in tests.
`;

/** `text` with these lines in front of the line that closes the frontmatter. */
const closed = (text: string, ...lines: string[]): string => {
  const at = text.indexOf('\n---', 3) + 1;
  return `${text.slice(0, at)}${lines.map((line) => `${line}\n`).join('')}${text.slice(at)}`;
};

const hashOf = (text: string): string => {
  const parsed = parseConcept(text);
  assert.ok(!('error' in parsed));
  return conceptHash(parsed.frontmatter, parsed.body);
};

const approval = (text: string, at = AT): string[] => [
  'verified:',
  '  - by: human:reviewer',
  `    at: ${at}`,
  'x-atlas-approval:',
  `  content-sha256: ${hashOf(text)}`,
  `  atlas: ${VERSION}`,
];

const ruleOf = (text: string) => {
  const result = readRuleConcept('logger', text);
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
};

/** The set as the host hands it in when `text` is the version in force. */
const holding = (text: string): RuleSet => ({ ...SET, rules: [...SET.rules.filter((each) => each.id !== 'logger'), { id: 'logger', scope: 'repository', concept: ruleOf(text), enforced: true }] });

test('approving changes only the approval lines', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_FILE, BY_HAND);
    const preview = await previewOf(root, approveOf(RULE_FILE));
    assert.equal(preview.path, RULE_FILE);
    assert.equal(preview.text, BY_HAND);
    assert.equal(preview.replaces, false);
    assert.equal(preview.removes, undefined);

    assert.deepEqual(await apply(root, approveOf(RULE_FILE)), { ok: true, path: RULE_FILE });
    assert.equal(read(root, RULE_FILE), closed(BY_HAND, ...approval(BY_HAND)));
    assert.equal(approvalOf(concept(root, RULE_FILE)).state, 'approved');
  });
});

test('a rule with an earlier approval keeps it and gets a second', async () => {
  await inRepo(async ({ root }) => {
    const old = `${BY_HAND.slice(0, -'---\nOne logger.\n'.length)}verified:
- by: human:owner-id # the first time
  at: ${EARLIER}
x-atlas-approval: {content-sha256: ${'0'.repeat(64)}, atlas: 0.0.0-old}
# the end
---
One logger.
`;
    write(root, RULE_FILE, old);
    assert.equal(approvalOf(concept(root, RULE_FILE)).state, 'outdated');
    assert.deepEqual(await apply(root, approveOf(RULE_FILE)), { ok: true, path: RULE_FILE });
    const expected = old
      .replace(`  at: ${EARLIER}\n`, `  at: ${EARLIER}\n- by: human:reviewer\n  at: ${AT}\n`)
      .replace(/x-atlas-approval: .*\n/, `x-atlas-approval:\n  content-sha256: ${hashOf(old)}\n  atlas: ${VERSION}\n`);
    assert.equal(read(root, RULE_FILE), expected);
    assert.equal(approvalOf(concept(root, RULE_FILE)).state, 'approved');
  });
});

test('every way of writing the earlier keys keeps them', async () => {
  const entry = `{by: "human:owner-id", at: "${EARLIER}"}`;
  const head = 'type: Governed Rule\ntitle: Use the project logger\n';
  // Generated after the earlier approval, which is therefore history and not current.
  const dated = 'generated: {by: agent:codex, at: "2026-12-22T08:00:00Z"}\n';
  const layouts: readonly (readonly [string, string, number])[] = [
    ['one mapping', `${head}${dated}verified:\n  by: human:owner-id\n  at: ${EARLIER}\n`, 2],
    ['one flow mapping', `${head}${dated}verified: ${entry}\n`, 2],
    ['a flow list', `${head}${dated}verified: [${entry}]\n`, 2],
    ['an empty flow list', `${head}${dated}verified: []\n`, 1],
    ['an empty key', `${head}${dated}verified:\n`, 1],
    ['a list before another key', `verified:\n    - by: human:owner-id\n      at: ${EARLIER}\n${head}${dated}`, 2],
    ['no generated', head, 1],
    ['an empty generated', `${head}generated:\n`, 1],
    ['generated without a date', `${head}generated:\n  by: agent:codex\nstatus: stable\n`, 1],
    ['generated without a date, in one line', `${head}generated: {by: agent:codex}\n`, 1],
  ];
  for (const [name, frontmatter, count] of layouts) {
    for (const eol of ['\n', '\r\n']) {
      await inRepo(async ({ root }) => {
        const before = `\uFEFF---\n${frontmatter}---\nOne logger.\n`.replaceAll('\n', eol);
        write(root, RULE_FILE, before);
        assert.deepEqual(await apply(root, approveOf(RULE_FILE)), { ok: true, path: RULE_FILE }, name);
        const written = read(root, RULE_FILE);
        assert.deepEqual(approvalOf(concept(root, RULE_FILE)), { state: 'approved', by: 'human:reviewer', at: AT }, name);
        assert.equal(verifiedOf(root, RULE_FILE).length, count, name);
        assert.equal(written.startsWith(`\uFEFF---${eol}`), true, name);
        assert.equal(written.endsWith(`---${eol}One logger.${eol}`), true, name);
        assert.equal(written.split(eol).join('').includes('\n'), false, `${name}: one kind of line end`);
        const was = parseConcept(before);
        assert.ok(!('error' in was));
        const is = concept(root, RULE_FILE);
        const generated = was.frontmatter['generated'] as { by?: string; at?: string } | null | undefined;
        assert.deepEqual(is.frontmatter['generated'], generated?.at === undefined ? { ...generated, at: AT } : generated, name);
        for (const key of ['type', 'title', 'status']) assert.equal(is.frontmatter[key], was.frontmatter[key], `${name}: ${key}`);
      });
    }
  }
});

test('a change approved twice on one day comes into force', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_FILE, BY_HAND);
    await apply(root, approveOf(RULE_FILE));
    let committed = read(root, RULE_FILE);
    for (const title of ['Use the project logger everywhere', 'Use the project logger in tests']) {
      write(root, RULE_FILE, committed.replace(/^title: .*$/m, `title: ${title}`));
      assert.equal(inForce({ current: ruleOf(read(root, RULE_FILE)), committed: ruleOf(committed) }).version, 'committed');

      assert.deepEqual(await apply(root, approveOf(RULE_FILE), { set: holding(committed) }), { ok: true, path: RULE_FILE });
      const next = ruleOf(read(root, RULE_FILE));
      const now = inForce({ current: next, committed: ruleOf(committed) });
      assert.deepEqual([now.version, now.concept?.title], ['current', title]);
      committed = read(root, RULE_FILE);
    }
    assert.deepEqual(
      verifiedOf(root, RULE_FILE).map((each) => each.at),
      [AT, '2026-12-23T12:00:00.001Z', '2026-12-23T12:00:00.002Z'],
    );
  });
});

test('an edit under an approval written by hand can be approved', async () => {
  await inRepo(async ({ root }) => {
    // Written by hand (D-25), so no hash says what was seen, and the time is ahead of this clock.
    const committed = closed(BY_HAND, 'verified: {by: "human:owner-id", at: "2026-12-24T09:00:00Z"}');
    const edited = committed.replace('One logger.', 'Any logger.');
    write(root, RULE_FILE, edited);
    assert.equal(approvalOf(concept(root, RULE_FILE)).state, 'approved', 'the old lines still stand in the file');

    assert.deepEqual(await apply(root, approveOf(RULE_FILE), { set: holding(committed) }), { ok: true, path: RULE_FILE });
    const now = inForce({ current: ruleOf(read(root, RULE_FILE)), committed: ruleOf(committed) });
    assert.deepEqual([now.version, now.concept?.body], ['current', 'Any logger.\n']);
    assert.equal(verifiedOf(root, RULE_FILE)[1]?.at, '2026-12-24T09:00:00.001Z');
  });
});

test('a draft becomes the rule and is removed', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_DRAFT, DRAFT);
    const stable = DRAFT.replace('status: draft # proposed', 'status: stable # proposed');
    const preview = await previewOf(root, approveOf(RULE_DRAFT));
    assert.equal(preview.path, RULE_FILE);
    assert.equal(preview.removes, RULE_DRAFT);
    assert.equal(preview.replaces, false);
    assert.equal(preview.text, stable);
    assert.deepEqual(listing(root).filter((file) => file.endsWith('.md')), [RULE_DRAFT], 'a preview writes nothing');

    assert.deepEqual(await apply(root, approveOf(RULE_DRAFT)), { ok: true, path: RULE_FILE });
    assert.equal(read(root, RULE_FILE), closed(stable, ...approval(stable)));
    assert.equal(fs.existsSync(onDisk(root, RULE_DRAFT)), false);
    const bundle = await loaded(root);
    assert.deepEqual([bundle.rules.map((rule) => approvalOf(rule).state), bundle.drafts, bundle.unreadable], [['approved'], [], []]);
  });
});

test('a draft of an approved rule replaces it and keeps its approvals', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_FILE, BY_HAND);
    await apply(root, approveOf(RULE_FILE));
    const committed = read(root, RULE_FILE);
    write(root, RULE_DRAFT, DRAFT);

    const preview = await previewOf(root, approveOf(RULE_DRAFT), { set: holding(committed) });
    assert.equal(preview.replaces, true);
    assert.match(preview.text, /\nverified:\n {2}- by: human:reviewer\n {4}at: 2026-12-23T12:00:00\.000Z\n/);
    assert.deepEqual(await apply(root, approveOf(RULE_DRAFT), { set: holding(committed) }), { ok: true, path: RULE_FILE });

    addedLines(preview.text, read(root, RULE_FILE));
    assert.deepEqual(
      verifiedOf(root, RULE_FILE).map((each) => each.at),
      [AT, '2026-12-23T12:00:00.001Z'],
    );
    assert.deepEqual(concept(root, RULE_FILE).frontmatter['generated'], { by: 'agent:claude-code', at: '2026-12-22T10:00:00Z' });
    const now = inForce({ current: ruleOf(read(root, RULE_FILE)), committed: ruleOf(committed) });
    assert.deepEqual([now.version, now.concept?.body], ['current', 'One logger, also in tests.\n']);
    assert.equal(fs.existsSync(onDisk(root, RULE_DRAFT)), false);
  });
});

test('when the draft cannot be removed the rule stands and approving again only removes it', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_DRAFT, DRAFT.replace('  at: 2026-12-22T10:00:00Z\n', ''));
    const stuck = { ...createRepositoryWriter(root), remove: async () => 'failed' as const };
    assert.deepEqual(await apply(root, approveOf(RULE_DRAFT), { writer: stuck }), { ok: true, path: RULE_FILE, draftLeft: true });
    const written = read(root, RULE_FILE);
    assert.equal(approvalOf(concept(root, RULE_FILE)).state, 'approved');

    const preview = await previewOf(root, approveOf(RULE_DRAFT));
    assert.deepEqual([preview.path, preview.text, preview.removes, preview.replaces], [RULE_FILE, written, RULE_DRAFT, false]);
    assert.deepEqual(await apply(root, approveOf(RULE_DRAFT), { writer: stuck }), { ok: false, code: 'bad_request', reason: 'write_failed' });
    assert.deepEqual(await apply(root, approveOf(RULE_DRAFT)), { ok: true, path: RULE_FILE, already: true });
    assert.equal(read(root, RULE_FILE), written);
    assert.equal(fs.existsSync(onDisk(root, RULE_DRAFT)), false);
  });
});

test('a draft exception and a draft lowering are approved like the rest', async () => {
  await inRepo(async ({ root }) => {
    const generated = 'status: draft\ngenerated: {by: agent:codex, at: "2026-12-22T10:00:00Z"}\n';
    const drafts = [
      [`exceptions/${exceptionFileName('repo/logger', 'example-logger')}.md`, 'type: Rule Exception\nx-atlas-exception:\n  rule: repo/logger\n  api: example-logger\n'],
      ['lowered/deprecated-api.md', 'type: Rule Lowering\nx-atlas-lowering:\n  rule: atlas/deprecated-api\n'],
      ['checklists/release.md', 'type: Checklist\ntitle: Before a release\n'],
    ] as const;
    for (const [below, frontmatter] of drafts) {
      write(root, `okf/atlas/drafts/${below}`, `---\n${frontmatter}${generated}---\nUntil the rewrite.\n`);
      assert.deepEqual(await apply(root, approveOf(`okf/atlas/drafts/${below}`)), { ok: true, path: `okf/atlas/${below}` });
      assert.equal(approvalOf(concept(root, `okf/atlas/${below}`)).state, 'approved', below);
    }
    const bundle = await loaded(root);
    assert.deepEqual([bundle.exceptions.length, bundle.lowerings.length, bundle.checklists.length, bundle.drafts], [1, 1, 1, []]);
  });
});

test('approving what is approved says that nothing is pending', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_FILE, BY_HAND);
    await apply(root, approveOf(RULE_FILE));
    const written = read(root, RULE_FILE);
    for (const set of [SET, holding(written)]) {
      assert.deepEqual(await previewApply(inputFor(root, approveOf(RULE_FILE), { set })), refusedWith('bad_request', 'nothing_pending'));
    }
    assert.deepEqual(await apply(root, approveOf(RULE_FILE), { previewSha256: 'a'.repeat(64) }), refusedWith('bad_request', 'nothing_pending'));
    assert.equal(read(root, RULE_FILE), written);

    write(root, RULE_FILE, closed(BY_HAND, 'status: deprecated'));
    assert.deepEqual(await previewApply(inputFor(root, approveOf(RULE_FILE))), refusedWith('bad_request', 'nothing_pending'));
  });
});

test('what cannot be approved is refused by name and writes nothing', async () => {
  await inRepo(async ({ root }) => {
    const byAgent = 'status: draft\ngenerated: {by: agent:codex}\n';
    const exceptionDraft = (rule: string, more = '', body = 'Why.\n') =>
      `---\ntype: Rule Exception\nx-atlas-exception: {rule: ${rule}, api: example-logger${more}}\n${byAgent}---\n${body}`;
    const files: Readonly<Record<string, readonly [string, string]>> = {
      'okf/atlas/drafts/rules/empty.md': ['', 'unreadable'],
      'okf/atlas/drafts/rules/person.md': [DRAFT.replace('agent:claude-code', 'human:owner-id'), 'not_a_draft'],
      'okf/atlas/drafts/notes.md': [DRAFT, 'not_a_draft'],
      'okf/atlas/drafts/exceptions/no-reason.md': [exceptionDraft('repo/logger', '', ''), 'missing_reason'],
      'okf/atlas/drafts/exceptions/unknown.md': [exceptionDraft('repo/nothing'), 'unknown_rule'],
      'okf/atlas/drafts/exceptions/ended.md': [exceptionDraft('repo/logger', ', until: 2026-12-22'), 'invalid_date'],
      'okf/atlas/exceptions/no-reason.md': [`---\ntype: Rule Exception\nx-atlas-exception: {rule: repo/logger, api: a}\n---\n`, 'missing_reason'],
      'okf/atlas/rules/broken.md': ['---\ntype: [\n---\n', 'unreadable'],
      'okf/atlas/rules/no-title.md': ['---\ntype: Governed Rule\n---\n', 'unreadable'],
      'okf/atlas/rules/checklist.md': ['---\ntype: Checklist\n---\n', 'unreadable'],
      'okf/atlas/rules/dated.md': ['---\ntype: Governed Rule\ntitle: T\ngenerated: {at: yesterday}\n---\n', 'unreadable'],
      'okf/atlas/rules/named.md': ['---\ntype: Governed Rule\ntitle: T\ngenerated: a tool\n---\n', 'unreadable'],
      'okf/atlas/rules/Capital.md': ['---\ntype: Governed Rule\ntitle: T\n---\n', 'unreadable'],
      'okf/decisions/one.md': ['---\ntype: Decision\n---\n', 'not_a_draft'],
      'docs/rule.md': [BY_HAND, 'not_a_draft'],
      'okf/atlas/environment-profile.md': ['---\ntype: Environment Profile\n---\n', 'use_profile_confirm'],
      'okf/team/profile.md': ['---\ntype: Environment Profile\n---\n', 'use_profile_confirm'],
    };
    for (const [file, [text]] of Object.entries(files)) write(root, file, text);
    fs.writeFileSync(onDisk(root, 'okf/atlas/rules/bytes.md'), Buffer.concat([Buffer.from(BY_HAND), Buffer.from([0xff, 0x0a])]));
    const before = listing(root);

    const cases: readonly (readonly [string, string])[] = [
      ...Object.entries(files).map(([file, [, reason]]) => [file, reason] as const),
      ['okf/atlas/rules/bytes.md', 'unreadable'],
      ['okf/atlas/rules/missing.md', 'unreadable'],
      ['okf/atlas/drafts/rules/missing.md', 'unreadable'],
      // The shared folder is another repository's (D-24).
      ['/srv/house-rules/logger.md', 'write_refused'],
      ['../house-rules/logger.md', 'write_refused'],
      ['okf/../../house-rules/logger.md', 'write_refused'],
      ['', 'not_a_draft'],
    ];
    for (const [file, reason] of cases) {
      assert.deepEqual(await previewApply(inputFor(root, approveOf(file))), refusedWith('bad_request', reason), file);
      assert.deepEqual(await apply(root, approveOf(file), { previewSha256: 'a'.repeat(64) }), refusedWith('bad_request', reason), file);
    }
    assert.deepEqual(listing(root), before);
    for (const [file, [text]] of Object.entries(files)) assert.equal(read(root, file), text, file);
  });
});

test('a draft exception for a business rule is not approved', async () => {
  await inRepo(async ({ root }) => {
    const draftOf = (rule: string) =>
      `---\ntype: Rule Exception\nstatus: draft\ngenerated: {by: agent:codex}\nx-atlas-exception: {rule: ${rule}, api: example-logger}\n---\nWhy.\n`;
    write(root, 'okf/atlas/drafts/exceptions/shared.md', draftOf('shared/house/logger'));
    const lowered = '---\ntype: Rule Lowering\nstatus: draft\ngenerated: {by: agent:codex}\nx-atlas-lowering: {rule: repo/logger}\n---\nWhy.\n';
    write(root, 'okf/atlas/drafts/lowered/logger.md', lowered);
    assert.deepEqual(await previewApply(inputFor(root, approveOf('okf/atlas/drafts/exceptions/shared.md'))), refusedWith('not_permitted', 'business_rule'));
    assert.deepEqual(await previewApply(inputFor(root, approveOf('okf/atlas/drafts/lowered/logger.md'))), refusedWith('bad_request', 'not_a_builtin_rule'));
  });
});

test('an agent cannot approve a draft, and a file that changed is not approved', async () => {
  await inRepo(async ({ root }) => {
    write(root, RULE_DRAFT, DRAFT);
    const preview = await previewOf(root, approveOf(RULE_DRAFT));
    const asAgent = await apply(root, approveOf(RULE_DRAFT), { origin: 'mcp', previewSha256: preview.sha256 });
    assert.deepEqual(asAgent, refusedWith('not_permitted', 'not_a_person'));

    for (const [file, text] of [
      [RULE_DRAFT, DRAFT.replace('also in tests', 'except in tests')],
      [RULE_FILE, BY_HAND],
    ] as const) {
      const before = await previewOf(root, approveOf(RULE_DRAFT));
      write(root, file, text);
      assert.deepEqual(await apply(root, approveOf(RULE_DRAFT), { previewSha256: before.sha256 }), refusedWith('not_permitted', 'stale_preview'), file);
      assert.equal(read(root, file), text);
    }
    assert.equal(fs.existsSync(onDisk(root, RULE_DRAFT)), true);
  });
});
