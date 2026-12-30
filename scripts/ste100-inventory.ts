/**
 * Every text that an agent reads (FOUND-08, D-21, D-22), and the list of those that are not rewritten yet. A file is read
 * from disk and a table of words by import. A function that builds its words is called here with sample values, each a
 * `{slot}` or a number. A module whose functions need a store or a ledger has its sentences read from its source, until
 * the plan that rewrites it exports a table.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { LineCounter, parseDocument, visit } from 'yaml';
import { z } from 'zod';

import { runHookCommand } from '../src/bin/hook-command.ts';
import { ADVICE_MAX, ESCALATION_INSTRUCTION, judgementContext } from '../src/guide/blocks.ts';
import { renderSessionContext } from '../src/guide/context.ts';
import type { SessionContext } from '../src/guide/context.ts';
import { GUIDE_TOOLS } from '../src/guide/tools.ts';
import { renderBlock } from '../src/hook-adapters/block-text.ts';
import { passingContext, sessionSaid, stopSaid } from '../src/hook-adapters/common.ts';
import { FAILURE_TEXT, SERVER_INSTRUCTIONS } from '../src/mcp-shim/server.ts';
import { TOOLS } from '../src/query/tools.ts';
import { BUILTIN_FAMILIES, WORDING } from '../src/rulebook/families/wording.ts';
import { buildNotes, leaseHeldEnvelope, notIndexedEnvelope, notIndexedNoStore, storeUnavailableEnvelope } from '../src/tenant/messages.ts';
import { measureText } from './ste100.ts';
import type { TextForm } from './ste100.ts';

export interface AgentText {
  /** A path for a file; `path#name` for a text of the code. */
  readonly id: string;
  readonly form: TextForm;
  /** Passages that are quoted word for word, so each is measured as one word and is not rewritten. */
  readonly quotations?: readonly { readonly text: string; readonly why: string }[];
  read(): string;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const fixed = (id: string, text: string): AgentText => ({ id, form: 'string', read: () => text });

/** Each string of a table, under the keys that lead to it. A table that grows is measured as it stands. */
export function tableTexts(file: string, name: string, value: unknown): AgentText[] {
  if (typeof value === 'string') return [fixed(`${file}#${name}`, value)];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, each]) => tableTexts(file, `${name}.${key}`, each));
}

/** The text of a literal, of a template or of a `+` of them, with `{value}` in the place of what is computed. */
function literalOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `{value}${span.literal.text}`).join('');
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
  const [left, right] = [literalOf(node.left), literalOf(node.right)];
  return left === undefined && right === undefined ? undefined : `${left ?? '{value}'}${right ?? '{value}'}`;
}

/** Each string of a source file that has three words or more of its own, named by its first four. An import line is code. */
export function sourceTexts(root: string, file: string): AgentText[] {
  const source = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const texts: AgentText[] = [];
  const names = new Map<string, number>();
  const visit = (node: ts.Node): void => {
    const text = literalOf(node);
    if (text === undefined) return ts.forEachChild(node, visit);
    const words = text.trim().split(/\s+/);
    const own = words.filter((word) => /[a-z]/i.test(word.replaceAll('{value}', '')));
    if (own.length < 3 || text.startsWith('import ')) return;
    const name = words.slice(0, 4).join(' ');
    const count = (names.get(name) ?? 0) + 1;
    names.set(name, count);
    texts.push(fixed(`${file}#${name}${count === 1 ? '' : ` (${String(count)})`}`, text));
  };
  visit(source);
  return texts;
}

/** Text quoted word for word, by the file that holds it. */
const QUOTATIONS: Readonly<Record<string, NonNullable<AgentText['quotations']>>> = {
  'okf/decisions/alpha-verdict-ci-gates.md': [{ text: 'ok on the decision points.', why: "the Open GSD team's reply, word for word" }],
};

/** Claude Code takes the comments out of this file before an agent reads it. Each line keeps its number. */
const withoutComments = (text: string): string => text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));

/**
 * A concept of `okf/` says much in its front matter. Each value there of three words or more becomes a list item of its
 * own, at its line and column; the other lines of the front matter are emptied.
 */
function withFrontSentences(text: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/.exec(text);
  if (front === null) return text;
  const yaml = front[1] as string;
  const lines = front[0].split('\n').map(() => '');
  const lineCounter = new LineCounter();
  visit(parseDocument(yaml, { lineCounter }), {
    Scalar(key, node) {
      if (key === 'key' || typeof node.value !== 'string' || node.value.trim().split(/\s+/).length < 3) return;
      const start = node.range?.[0] ?? 0;
      const { line, col } = lineCounter.linePos(start + (yaml[start] === '"' || yaml[start] === "'" ? 1 : 0));
      // Line 1 of the file is the opening mark, so line n of the YAML is line n + 1 of the file.
      lines[line] = `${(lines[line] ?? '').padEnd(col - 3)}- ${node.value.replace(/\s+/g, ' ')}`;
    },
  });
  return lines.join('\n') + text.slice(front[0].length);
}

function fileText(root: string, file: string): AgentText {
  const quotations = QUOTATIONS[file];
  return {
    id: file,
    form: 'markdown',
    ...(quotations === undefined ? {} : { quotations }),
    read() {
      const text = readFileSync(path.join(root, file), 'utf8');
      const masked = (quotations ?? []).reduce((rest, quoted) => rest.replaceAll(quoted.text, 'X'.repeat(quoted.text.length)), text);
      if (file === '.claude/CLAUDE.md') return withoutComments(masked);
      return file.startsWith('okf/') ? withFrontSentences(masked) : masked;
    },
  };
}

/** The Markdown files that git tracks. It throws where git cannot say, so that the list is never short without a word. */
function trackedMarkdown(root: string): string[] {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[name];
  const listed = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', '*.md'], { encoding: 'utf8', env });
  return listed.split('\0').filter((file) => file !== '');
}

/** A skill, a command or an agent, by the name of its file, its folder or the keys of its front matter. */
function isSkillOrCommand(root: string, file: string): boolean {
  if (path.posix.basename(file) === 'SKILL.md' || /(?:^|\/)(?:commands|agents)\//.test(file)) return true;
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path.join(root, file), 'utf8'))?.[1] ?? '';
  return /^name:/m.test(front) && /^description:/m.test(front);
}

/**
 * The files an agent reads: every Markdown file below `skills/`, the project instructions, what git tracks below `okf/`,
 * and each tracked skill or command file elsewhere. Installed files that git does not track are another project's.
 */
export function fileTexts(root: string): AgentText[] {
  const skills = path.join(root, 'skills');
  const onDisk = existsSync(skills)
    ? readdirSync(skills, { recursive: true, encoding: 'utf8' }).map((file) => `skills/${file.split(path.sep).join('/')}`)
    : [];
  const tracked = trackedMarkdown(root).filter((file) => file.startsWith('okf/') || isSkillOrCommand(root, file));
  const files = new Set([...onDisk.filter((file) => file.endsWith('.md')), '.claude/CLAUDE.md', ...tracked]);
  return [...files].sort().map((file) => fileText(root, file));
}

/** The descriptions of a tool's arguments, at any depth. */
function fieldTexts(file: string, tool: string, schema: z.ZodType): AgentText[] {
  const texts: AgentText[] = [];
  const walk = (node: unknown, at: readonly string[]): void => {
    if (typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'description' && typeof value === 'string') texts.push(fixed(`${file}#${[tool, ...at].join('.')}`, value));
      else walk(value, ['properties', 'items', 'anyOf', 'oneOf'].includes(key) || Array.isArray(node) ? at : [...at, key]);
    }
  };
  walk(z.toJSONSchema(schema, { io: 'input' }), []);
  return texts;
}

/** Each text once: an argument that several tools share is named after the first of them. */
const once = (texts: readonly AgentText[]): AgentText[] => [...new Map(texts.map((text) => [text.read(), text])).values()];

function toolTexts(): AgentText[] {
  return [
    ...GUIDE_TOOLS.map(({ name, description }) => fixed(`src/guide/tools.ts#${name}`, description)),
    ...once(GUIDE_TOOLS.flatMap(({ name, inputSchema }) => fieldTexts('src/guide/schema.ts', name, inputSchema))),
    ...TOOLS.map(({ name, description }) => fixed(`src/query/tools.ts#${name}`, description)),
    ...once(TOOLS.flatMap(({ name, inputSchema }) => fieldTexts('src/query/tools.ts', name, inputSchema))),
    fixed('src/mcp-shim/server.ts#SERVER_INSTRUCTIONS', SERVER_INSTRUCTIONS),
    fixed('src/mcp-shim/server.ts#FAILURE_TEXT', FAILURE_TEXT),
  ];
}

/** The session context, in the states that say different words. */
function contextTexts(): AgentText[] {
  const base: SessionContext = {
    profile: { status: 'unconfirmed', advising_only: true },
    openFindings: [],
    openChecklist: [],
    intents: ['{tool}'],
    notBuilt: [],
  };
  const rules = (count: number, facts: NonNullable<SessionContext['rules']>['facts']): SessionContext => ({
    ...base,
    rules: { unreadable: count, review: count, ended: count, waiting: count, failed: ['{source}'], facts },
  });
  const states: Readonly<Record<string, SessionContext>> = {
    'advising only': { ...base, notBuilt: ['{tool}'], openFindings: ['{finding}'], outage: '{note}' },
    changed: { ...rules(2, 'building'), profile: { status: 'changed', advising_only: false }, notice: { enforced: 2 } },
    'one of each': { ...rules(1, 'missing'), notice: { enforced: 1 } },
    'facts off': rules(0, 'off'),
  };
  return Object.entries(states).map(([name, state]) => fixed(`src/guide/context.ts#renderSessionContext(${name})`, renderSessionContext(state)));
}

const PROFILE = { status: 'confirmed', advising_only: false } as const;

const BREAK = {
  rule: { id: '{rule}', title: '{title}', source: '{source}', verified_by: '{reviewer}', status: '{status}' },
  approved_way: { text: '{way}', example: '{example}' },
  facts: [
    {
      statement: '{statement}',
      citation: { source: '{source}', url: '{url}', read_at: '{day}', read_at_version: '{version}', verified_by: '{reviewer}' },
    },
  ],
  path: '{path}',
  key: '{key}',
};

/** The text of a block in the states that say different words. */
function blockTexts(): AgentText[] {
  const states = {
    redirect: { kind: 'redirect', ...BREAK },
    'already written': {
      kind: 'escalate',
      ...BREAK,
      already_written: true,
      more_breaks: [BREAK],
      omitted: 1,
      draft_path: '{draft}',
      escalation: { because: 'repeated', instruction: '{instruction}', allow_command: '{command}', tried: 2 },
    },
    'no instruction': { kind: 'escalate', ...BREAK, omitted: 2 },
  };
  return Object.entries(states).map(([name, state]) => {
    const verdict = { ...state, checked: 1, profile: PROFILE } as unknown as Parameters<typeof renderBlock>[0];
    return fixed(`src/hook-adapters/block-text.ts#renderBlock(${name})`, renderBlock(verdict, { maxChars: 10_000 }));
  });
}

/** What both hook adapters say beside a block. */
function commonTexts(): AgentText[] {
  const proceed = { kind: 'proceed', checked: 0, profile: { status: 'unconfirmed', advising_only: true } } as const;
  const elsewhere = Array.from({ length: 11 }, () => ({ path: '{path}' }));
  const blockOf = (): (() => string) => () => '';
  const said: Readonly<Record<string, string>> = {
    passingContext: passingContext({ ...proceed, context: '{context}' }),
    'sessionSaid(profile)': sessionSaid('SessionStart', proceed, blockOf)(10_000),
    'sessionSaid(unreachable at start)': sessionSaid('SessionStart', { unreachable: '{reason}' }, blockOf)(10_000),
    'sessionSaid(unreachable before compaction)': sessionSaid('PreCompact', { unreachable: '{reason}' }, blockOf)(10_000),
    'stopSaid(elsewhere)': stopSaid({ ...proceed, elsewhere }, blockOf)?.render(10_000) ?? '',
  };
  return Object.entries(said).map(([name, text]) => fixed(`src/hook-adapters/common.ts#${name}`, text));
}

function verdictTexts(): AgentText[] {
  const advice = Array.from({ length: ADVICE_MAX + 1 }, () => ({
    rule: { id: '{rule}', title: '{title}', source: '{source}' },
    approved_way: { text: '{way}' },
    facts: [],
    target: '{path}',
    key: '{key}',
  }));
  const unchecked = [
    { rule_id: '{rule}', reason: 'full_lane_only' },
    { rule_id: '{rule}', reason: 'sdk_facts_missing' },
  ] as const;
  return [
    fixed('src/guide/blocks.ts#ESCALATION_INSTRUCTION', ESCALATION_INSTRUCTION),
    fixed('src/guide/blocks.ts#judgementContext', judgementContext({ advice, unchecked }) ?? ''),
  ];
}

/** The warnings of the command hooks, which end before a host is asked. */
async function hookCommandTexts(): Promise<AgentText[]> {
  const warned = async (name: string, event: string): Promise<AgentText> => {
    let text = '';
    await runHookCommand({
      event,
      stdin: [],
      stdout: { write: () => true },
      stderr: { write: (chunk) => (text += chunk) },
      env: {},
      home: ROOT,
      cwd: ROOT,
      clock: { after: () => () => {} },
    });
    return fixed(`src/bin/hook-command.ts#${name}`, text);
  };
  return Promise.all([warned('unknown_hook', '{event}'), warned('hook_payload_unreadable', 'session-start')]);
}

function tenantTexts(): AgentText[] {
  const holder = { pid: 1, version: '{version}' };
  const envelopes = {
    notIndexedNoStore: notIndexedNoStore(),
    notIndexedEnvelope: notIndexedEnvelope(holder),
    leaseHeldEnvelope: leaseHeldEnvelope(holder),
    storeUnavailableEnvelope: storeUnavailableEnvelope(),
    buildNotes: { diagnostics: buildNotes([], true) },
  };
  return Object.entries(envelopes).map(([name, { diagnostics }]) => fixed(`src/tenant/messages.ts#${name}`, diagnostics?.[0]?.message ?? ''));
}

function ruleTexts(): AgentText[] {
  const file = 'src/rulebook/families/wording.ts';
  // The example is code that an agent may copy, so no limit of prose holds for it.
  const { importThenTestExample: _code, ...words } = WORDING;
  return [
    ...tableTexts(file, 'WORDING', words),
    ...BUILTIN_FAMILIES.flatMap(({ id, title, approved_way }) => tableTexts(file, id, { title, way: approved_way?.text })),
  ];
}

export const AGENT_TEXTS: readonly AgentText[] = [
  ...fileTexts(ROOT),
  ...toolTexts(),
  ...contextTexts(),
  ...verdictTexts(),
  ...sourceTexts(ROOT, 'src/guide/ask.ts'),
  ...sourceTexts(ROOT, 'src/guide/tell.ts'),
  ...sourceTexts(ROOT, 'src/host/guide.ts'),
  ...blockTexts(),
  ...commonTexts(),
  ...(await hookCommandTexts()),
  ...tenantTexts(),
  ...ruleTexts(),
];

/** What of the texts is not as it should be: a finding outside the pending list, or a name on it that has no reason. */
export function faultsOf(texts: readonly AgentText[], pending: readonly string[]): string[] {
  const waiting = new Set(pending);
  const faults = texts.flatMap((text) => {
    const findings = measureText(text.read(), { form: text.form });
    if (!waiting.has(text.id)) return findings.map(({ where, rule, found }) => `${text.id} ${where} ${rule} ${found}`);
    return findings.length === 0 ? [`${text.id} passes now: take it off the pending list`] : [];
  });
  const names = new Set(texts.map(({ id }) => id));
  const unknown = pending.filter((id) => !names.has(id));
  return [...faults, ...unknown.map((id) => `${id} is on the pending list and no text has this name: take it off the pending list`)];
}

/** The texts that are not rewritten yet. The list may only shrink: a text that passes has to leave it. */
export const PENDING: readonly string[] = [
  '.claude/CLAUDE.md',
  'okf/decisions/alpha-verdict-ci-gates.md',
  'okf/decisions/alpha-verdict-fact-store.md',
  'okf/decisions/alpha-verdict-host.md',
  'okf/decisions/alpha-verdict-mcp-shim.md',
  'okf/decisions/alpha-verdict-query.md',
  'okf/decisions/alpha-verdict-skills.md',
  'skills/gsd-atlas-module-author/SKILL.md',
  'skills/gsd-atlas/SKILL.md',
  'src/guide/tools.ts#atlas_how',
  'src/guide/tools.ts#atlas_impact',
  'src/guide/tools.ts#atlas_history',
  'src/guide/tools.ts#atlas_check',
  'src/guide/tools.ts#atlas_plan',
  'src/guide/tools.ts#atlas_review',
  'src/guide/tools.ts#atlas_tell',
  'src/query/tools.ts#code_impact',
  'src/query/tools.ts#code_explain',
  'src/query/tools.ts#code_find.kind',
  'src/query/tools.ts#code_find.mode',
  'src/query/tools.ts#code_impact.limit',
  'src/query/tools.ts#code_explain.cwd',
  'src/query/tools.ts#code_impact.depth',
  'src/mcp-shim/server.ts#SERVER_INSTRUCTIONS',
  'src/mcp-shim/server.ts#FAILURE_TEXT',
  'src/guide/context.ts#renderSessionContext(changed)',
  'src/guide/context.ts#renderSessionContext(one of each)',
  'src/guide/ask.ts#The ESLint config is',
  'src/host/guide.ts#{value}; it was not',
  'src/hook-adapters/block-text.ts#renderBlock(redirect)',
  'src/hook-adapters/block-text.ts#renderBlock(already written)',
  'src/hook-adapters/block-text.ts#renderBlock(no instruction)',
  'src/tenant/messages.ts#notIndexedEnvelope',
  'src/tenant/messages.ts#leaseHeldEnvelope',
  'src/tenant/messages.ts#buildNotes',
];
