/**
 * Atlas's hook entries in a person's Codex settings (`hooks.json` in `$CODEX_HOME`, else `~/.codex`; INTG-01, D-32). The
 * file is the person's: only the entries recognised as Atlas's are added, replaced or removed, and every other key, event,
 * group and hook is kept. Codex runs no new or changed hook before the person trusts it with `/hooks`, and Atlas never
 * writes a trust record. A change to an entry asks every person to trust it again. Pure text in, text out.
 *
 * The events, matchers and timeouts are the Open GSD team's choices. Codex runs command hooks only, so each entry is one
 * `gsd-atlas hook codex <event>`, which fails open by itself.
 */
import path from 'node:path';

import type { UserFile } from './init-files.ts';
import { originalHooks, parseSettings, shellWord, withoutAtlas } from './init-hooks.ts';
import { isPlainObject, jsonEqual, serializeJson, tomlHeaderKey, tomlHeaderLines, tomlStatements } from './init-targets.ts';
import type { RenderResult } from './init-targets.ts';

interface CodexHookEvent {
  readonly event: 'PreToolUse' | 'PostToolUse' | 'Stop' | 'SessionStart' | 'PreCompact';
  readonly matcher?: string;
  /** The word after `gsd-atlas hook codex`. */
  readonly word: string;
  /** Seconds Codex waits for the command, which gives up on the host by itself before that. */
  readonly timeout: number;
}

/** What init registers, one item for each entry. The entries of Atlas's that are recognised are those of these words. */
export const CODEX_HOOK_EVENTS: readonly CodexHookEvent[] = [
  { event: 'PreToolUse', matcher: 'apply_patch|Edit|Write|Bash', word: 'pre-tool-use', timeout: 5 },
  // Codex has one event for a command that succeeded or failed, and an edit is judged before it runs.
  { event: 'PostToolUse', matcher: 'Bash', word: 'post-tool-use', timeout: 10 },
  { event: 'Stop', word: 'stop', timeout: 10 },
  { event: 'SessionStart', word: 'session-start', timeout: 10 },
  { event: 'PreCompact', word: 'pre-compact', timeout: 10 },
];

/** The absolute paths of Node and of the `gsd-atlas` bin, which the hooks run. */
export interface CodexLaunch {
  readonly nodePath: string;
  readonly cliEntry: string;
}

export type CodexHooksFile = { readonly file: string } | { readonly given: string; readonly refused: string };

export type CodexRemoval =
  /** `onlyAtlas`: the file held nothing but Atlas's entries, so it can go when Atlas created it. */
  | { readonly kind: 'ok'; readonly text: string; readonly changed: boolean; readonly onlyAtlas: boolean }
  | { readonly kind: 'refused'; readonly reason: string };

/** `'<node>' '<entry>' hook codex <word>`, each path one single-quoted shell word. */
const OUR_COMMAND = new RegExp(
  `${String.raw`^'(?:[^']|'\\'')*' '((?:[^']|'\\'')*)' hook codex `}(?:${CODEX_HOOK_EVENTS.map((spec) => spec.word).join('|')})$`,
);
const OUR_ENTRIES: ReadonlySet<string> = new Set(['gsd-atlas.js', 'gsd-atlas.ts']);
const LISTED_EVENTS = CODEX_HOOK_EVENTS.map((spec) => spec.event);

function isAtlas(hook: unknown): boolean {
  if (!isPlainObject(hook) || hook['type'] !== 'command' || typeof hook['command'] !== 'string') return false;
  const entry = OUR_COMMAND.exec(hook['command'])?.[1];
  return entry !== undefined && OUR_ENTRIES.has(path.basename(entry.replaceAll("'\\''", "'")));
}

/** Where Codex reads the person's own hooks. A relative `CODEX_HOME` would name a folder of whatever directory init is in. */
export function codexHooksFile({ env, home }: { readonly env: Readonly<Record<string, string | undefined>>; readonly home: string }): CodexHooksFile {
  const given = env['CODEX_HOME'];
  if (given === undefined || given === '') return { file: path.join(home, '.codex', 'hooks.json') };
  if (!path.isAbsolute(given)) {
    return { given, refused: `CODEX_HOME must be an absolute path, got "${given}"; set it to one or unset it, then run init again` };
  }
  return { file: path.join(given, 'hooks.json') };
}

function atlasGroup(spec: CodexHookEvent, launch: CodexLaunch): Record<string, unknown> {
  const command = `${shellWord(launch.nodePath)} ${shellWord(launch.cliEntry)} hook codex ${spec.word}`;
  return { ...(spec.matcher === undefined ? {} : { matcher: spec.matcher }), hooks: [{ type: 'command', command, timeout: spec.timeout }] };
}

/**
 * The `hooks` table without any hook of Atlas's, on whatever event it is, and where each event had one. An event whose
 * list is then empty is kept only when the file had that list before init.
 */
function takeOut(hooks: Readonly<Record<string, unknown>>, original: Readonly<Record<string, unknown>> | undefined) {
  const next: Record<string, unknown> = { ...hooks };
  const places = new Map<string, number>();
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const { kept, at } = withoutAtlas(groups, isAtlas);
    if (at === null) continue;
    places.set(event, at);
    if (kept.length > 0 || original?.[event] !== undefined) next[event] = kept;
    else delete next[event];
  }
  return { next, places };
}

/** True when the file already holds a hook of Atlas's. */
export function holdsCodexHooks(existing: UserFile | null): boolean {
  const parsed = parseSettings(existing, LISTED_EVENTS);
  return !('refused' in parsed) && parsed.hooks !== undefined && takeOut(parsed.hooks, undefined).places.size > 0;
}

/** The new text of `hooks.json` with Atlas's hooks installed, or replaced where they are. */
export function renderCodexHooks(existing: UserFile | null, launch: CodexLaunch): RenderResult {
  const parsed = parseSettings(existing, LISTED_EVENTS);
  if ('refused' in parsed) return { kind: 'refused', reason: parsed.refused };
  const before = parsed.hooks ?? {};
  // An event list stays while Atlas's group is moved around in it, so that the order of the events does not change.
  const { next: hooks, places } = takeOut(before, before);
  for (const spec of CODEX_HOOK_EVENTS) {
    const groups = [...((hooks[spec.event] ?? []) as unknown[])];
    groups.splice(places.get(spec.event) ?? groups.length, 0, atlasGroup(spec, launch));
    hooks[spec.event] = groups;
  }
  const root = { ...parsed.root, hooks };
  if (existing !== null && jsonEqual(parsed.root, root)) return { kind: 'ok', text: existing.text, changed: false };
  return { kind: 'ok', text: serializeJson(existing, root), changed: true };
}

/**
 * The text of `hooks.json` without Atlas's entries. `original` is the file as it was before init first changed it: its
 * empty lists stay, and it is the sign that Atlas did not create the file.
 */
export function removeCodexHooks(existing: UserFile, original?: string): CodexRemoval {
  const parsed = parseSettings(existing, LISTED_EVENTS);
  if ('refused' in parsed) return { kind: 'refused', reason: parsed.refused };
  const were = originalHooks(original);
  const { next: hooks, places } = takeOut(parsed.hooks ?? {}, were);
  if (places.size === 0) return { kind: 'ok', text: existing.text, changed: false, onlyAtlas: false };

  const root: Record<string, unknown> = { ...parsed.root, hooks };
  const empty = Object.keys(hooks).length === 0;
  const onlyAtlas = empty && original === undefined && Object.keys(root).length === 1;
  if (empty && were === undefined) delete root['hooks'];
  return { kind: 'ok', text: serializeJson(existing, root), changed: true, onlyAtlas };
}

/**
 * True when a Codex `config.toml` declares hooks of its own, which Codex applies beside those of `hooks.json`. An event
 * starts with a capital letter. The other keys of `[hooks]`, such as the trust records Codex keeps there, are no hooks.
 */
export function hasInlineCodexHooks(text: string): boolean {
  const isEvent = (key: string | undefined): boolean => key !== undefined && /^[A-Z]/.test(key);
  const lines = text.split('\n');
  const headers = [...tomlHeaderLines(lines)].sort((a, b) => a - b);
  // The root table: `hooks.PreToolUse = [...]`, or `hooks = { PreToolUse = [...] }`.
  for (const statement of tomlStatements(lines, 0, headers[0] ?? lines.length)) {
    const [first, second] = statement.key ?? [];
    if (first !== 'hooks') continue;
    if (isEvent(second)) return true;
    if (second === undefined && /\b[A-Z]\w*\s*=/.test(lines.slice(statement.start, statement.end + 1).join('\n'))) return true;
  }
  return headers.some((header, at) => {
    const parts = tomlHeaderKey(lines[header]!)?.parts;
    if (parts?.[0] !== 'hooks') return false;
    if (parts.length > 1) return isEvent(parts[1]);
    return tomlStatements(lines, header + 1, headers[at + 1] ?? lines.length).some((statement) => isEvent(statement.key?.[0]));
  });
}
