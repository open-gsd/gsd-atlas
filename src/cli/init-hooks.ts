/**
 * Atlas's hook entries in Claude Code's user settings (`~/.claude/settings.json`, INTG-06, GUIDE-12). The file is shared
 * with the person and with other tools, so only the entries recognised as Atlas's are added, replaced or removed; every
 * other key, event, group and hook is kept.
 *
 * The events, matcher, timeouts and token delivery are the Open GSD team's choices. No entry sets `onFailure`: each hook
 * fails open, so Atlas being down never blocks an edit (team direction).
 */
import path from 'node:path';

import { HOOK_COMMAND_TIMEOUT_MS } from '../host-client/index.ts';
import type { UserFile } from './init-files.ts';
import { isPlainObject, jsonEqual, parseJsonObject, serializeJson } from './init-targets.ts';
import type { RenderResult } from './init-targets.ts';

export type HookEvent = 'PreToolUse' | 'SessionStart' | 'PreCompact';

type AtlasHook =
  | { readonly event: HookEvent; readonly matcher: string; readonly kind: 'http'; readonly name: string }
  | { readonly event: HookEvent; readonly matcher?: undefined; readonly kind: 'command'; readonly name: string };

/** What init registers. `name` is the route of the HTTP hook, or the argument of `gsd-atlas hook`. */
export const ATLAS_HOOK_EVENTS: readonly AtlasHook[] = [
  { event: 'PreToolUse', matcher: 'Write|Edit|MultiEdit', kind: 'http', name: 'pre-tool-use' },
  { event: 'SessionStart', kind: 'command', name: 'session-start' },
  { event: 'PreCompact', kind: 'command', name: 'pre-compact' },
];

/** Seconds Claude Code waits for each hook. */
export const HOOK_TIMEOUTS_S: Readonly<Record<HookEvent, number>> = { PreToolUse: 2, SessionStart: 5, PreCompact: 5 };

/** The variable the HTTP hook reads the token from when it is not written into the settings. */
export const HOOK_TOKEN_ENV = 'GSD_ATLAS_HOOK_TOKEN';

/** `literal`: the token is in the settings file. `env`: the settings name the variable the person exports. */
export type TokenDelivery = 'literal' | 'env';

export type ClaudeHookOptions =
  | {
      readonly remove?: false;
      readonly port: number;
      readonly tokenDelivery: TokenDelivery;
      /** Written only with the `literal` delivery. */
      readonly token: string;
      /** The absolute paths of Node and of the `gsd-atlas` bin, which the command hooks run. */
      readonly nodePath: string;
      readonly cliEntry: string;
      readonly timeouts: Readonly<Record<HookEvent, number>>;
    }
  | {
      readonly remove: true;
      /** The file as it was before init first changed it: an empty event list it already had stays. */
      readonly original?: string;
    };

type InstallOptions = Exclude<ClaudeHookOptions, { readonly remove: true }>;

const HOOK_URL_PATH = '/hooks/claude-code/';
const OUR_URL = /^http:\/\/127\.0\.0\.1:\d+\/hooks\/claude-code\/pre-tool-use$/;
const OUR_AUTHORIZATION = new RegExp(`^Bearer (?:[0-9a-f]{64}|\\$${HOOK_TOKEN_ENV})$`);
/** `'<node>' '<entry>' hook <name>`, each path one single-quoted shell word. */
const OUR_COMMAND = /^'(?:[^']|'\\'')*' '((?:[^']|'\\'')*)' hook (?:session-start|pre-compact)$/;
const OUR_ENTRIES: ReadonlySet<string> = new Set(['gsd-atlas.js', 'gsd-atlas.ts']);

const shellWord = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

function isAtlas(hook: unknown): boolean {
  if (!isPlainObject(hook)) return false;
  if (hook['type'] === 'http') {
    const headers = hook['headers'];
    const authorization = isPlainObject(headers) ? headers['Authorization'] : undefined;
    return typeof hook['url'] === 'string' && OUR_URL.test(hook['url']) && typeof authorization === 'string' && OUR_AUTHORIZATION.test(authorization);
  }
  if (hook['type'] !== 'command' || typeof hook['command'] !== 'string') return false;
  const entry = OUR_COMMAND.exec(hook['command'])?.[1];
  return entry !== undefined && OUR_ENTRIES.has(path.basename(entry.replaceAll("'\\''", "'")));
}

function atlasGroup(spec: AtlasHook, options: InstallOptions): Record<string, unknown> {
  const timeout = options.timeouts[spec.event];
  if (spec.kind === 'command') {
    const command = `${shellWord(options.nodePath)} ${shellWord(options.cliEntry)} hook ${spec.name}`;
    return { hooks: [{ type: 'command', command, timeout }] };
  }
  const byVariable = options.tokenDelivery === 'env';
  return {
    matcher: spec.matcher,
    hooks: [
      {
        type: 'http',
        url: `http://127.0.0.1:${String(options.port)}${HOOK_URL_PATH}${spec.name}`,
        headers: { Authorization: `Bearer ${byVariable ? `$${HOOK_TOKEN_ENV}` : options.token}` },
        ...(byVariable ? { allowedEnvVars: [HOOK_TOKEN_ENV] } : {}),
        timeout,
      },
    ],
  };
}

/**
 * A command hook that Claude Code cancels before the command gives up on the host would report nothing, so each command
 * timeout is at least one whole second above the command's own bound.
 */
function tooShort(timeouts: Readonly<Record<HookEvent, number>>): string | null {
  const smallest = Math.ceil(HOOK_COMMAND_TIMEOUT_MS / 1000) + 1;
  const short = ATLAS_HOOK_EVENTS.find((spec) => spec.kind === 'command' && !(Number.isInteger(timeouts[spec.event]) && timeouts[spec.event] >= smallest));
  return short === undefined
    ? null
    : `hook_timeout_below_command_bound: the ${short.event} hook timeout of ${String(timeouts[short.event])} seconds is below ${String(smallest)} seconds, one second above the time the command gives the host`;
}

/** The groups of one event without Atlas's hooks, and where Atlas's group belongs if it had one. */
function withoutAtlas(groups: readonly unknown[]): { readonly kept: unknown[]; readonly at: number | null } {
  const kept: unknown[] = [];
  let at: number | null = null;
  for (const group of groups) {
    const hooks = isPlainObject(group) && Array.isArray(group['hooks']) ? (group['hooks'] as unknown[]) : null;
    const others = hooks?.filter((hook) => !isAtlas(hook));
    if (hooks === null || others === undefined || others.length === hooks.length) {
      kept.push(group);
      continue;
    }
    if (others.length > 0) kept.push({ ...(group as Record<string, unknown>), hooks: others });
    at ??= kept.length;
  }
  return { kept, at };
}

/** The settings with their `hooks` table, or why the file is refused. */
function parseSettings(existing: UserFile | null): { readonly root: Record<string, unknown>; readonly hooks: Record<string, unknown> | undefined } | { readonly refused: string } {
  const parsed = parseJsonObject(existing);
  if ('refused' in parsed) return parsed;
  const hooks = parsed.root['hooks'];
  if (hooks === undefined) return { root: parsed.root, hooks };
  if (!isPlainObject(hooks)) return { refused: '"hooks" exists but is not a JSON object' };
  const odd = ATLAS_HOOK_EVENTS.find((spec) => hooks[spec.event] !== undefined && !Array.isArray(hooks[spec.event]));
  return odd === undefined ? { root: parsed.root, hooks } : { refused: `"hooks.${odd.event}" exists but is not a JSON array` };
}

/** True when the settings already hold an Atlas hook, and so perhaps the token. */
export function holdsAtlasHooks(existing: UserFile | null): boolean {
  const parsed = parseSettings(existing);
  if ('refused' in parsed || parsed.hooks === undefined) return false;
  const hooks = parsed.hooks;
  return ATLAS_HOOK_EVENTS.some((spec) => withoutAtlas((hooks[spec.event] ?? []) as unknown[]).at !== null);
}

/** The `hooks` table the file had before init, so that removing Atlas leaves the person's empty lists. */
function originalHooks(original: string | undefined): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(original ?? '');
    const hooks = isPlainObject(parsed) ? parsed['hooks'] : undefined;
    return isPlainObject(hooks) ? hooks : undefined;
  } catch {
    return undefined;
  }
}

/** The new settings text with Atlas's hooks installed, replaced or removed. */
export function renderClaudeHooks(existing: UserFile | null, options: ClaudeHookOptions): RenderResult {
  if (options.remove !== true) {
    const short = tooShort(options.timeouts);
    if (short !== null) return { kind: 'refused', reason: short };
  }
  const parsed = parseSettings(existing);
  if ('refused' in parsed) return { kind: 'refused', reason: parsed.refused };
  const { root } = parsed;
  const hooks: Record<string, unknown> = { ...parsed.hooks };
  let found = false;

  for (const spec of ATLAS_HOOK_EVENTS) {
    const { kept, at } = withoutAtlas((hooks[spec.event] ?? []) as unknown[]);
    found ||= at !== null;
    if (options.remove !== true) {
      kept.splice(at ?? kept.length, 0, atlasGroup(spec, options));
      hooks[spec.event] = kept;
    } else if (at !== null) {
      if (kept.length > 0 || originalHooks(options.original)?.[spec.event] !== undefined) hooks[spec.event] = kept;
      else delete hooks[spec.event];
    }
  }

  const next: Record<string, unknown> = { ...root, hooks };
  if (options.remove === true) {
    if (!found) return { kind: 'ok', text: existing?.text ?? '', changed: false };
    if (Object.keys(hooks).length === 0 && originalHooks(options.original) === undefined) delete next['hooks'];
  }
  if (existing !== null && jsonEqual(root, next)) return { kind: 'ok', text: existing.text, changed: false };
  return { kind: 'ok', text: serializeJson(existing, next), changed: true };
}
