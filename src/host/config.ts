/**
 * User-level configuration (trust-boundaries ADR, T-02-67): the settings that change where a store lives, how the
 * Indexer waits and which commands may run come from `<userDir>/config.json` and the environment, and from nowhere
 * else. The loader's only inputs are the user directory and the environment object, so no repository file can reach
 * it; a hostile repository can neither move its own store nor widen the command permissions.
 *
 * A file that is wrong in any way is ignored whole, with one warning: half a configuration is worse than none,
 * because a setting that silently drops could leave a permission narrower or wider than the user wrote.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { DEFAULT_HOOK_PORT } from '../host-transport/index.ts';
import { DEFAULT_INDEXER_CONFIG } from '../indexer/index.ts';
import type { UserConfig } from './types.ts';

/** The file inside the user directory. */
export const CONFIG_FILE = 'config.json';

/** The largest config file that is read, in bytes. A bigger file is ignored without being parsed. */
export const CONFIG_MAX_BYTES = 64 * 1024;

/** The environment variable that carries the user's `store.dir`; it wins over the file. */
const STORE_DIR_ENV = 'GSD_ATLAS_STORE_DIR';

/** What {@link loadUserConfig} found: the settings, and one warning for each thing it refused. */
export interface LoadedUserConfig {
  readonly config: UserConfig;
  readonly diagnostics: readonly Diagnostic[];
  /** The file was there and was ignored whole, so what it names, the shared rules folder for one, is not known. */
  readonly ignored?: true;
}

const absolutePath = z
  .string()
  .min(1)
  .refine((value) => path.isAbsolute(value), 'must be an absolute path');

const wholeMs = z.int().positive();

const indexerSchema = z
  .strictObject({ debounceMs: wholeMs.optional(), maxWaitMs: wholeMs.optional() })
  .superRefine((value, context) => {
    // A key left out keeps its approved default, so the order is checked against that default.
    const debounce = value.debounceMs ?? DEFAULT_INDEXER_CONFIG.debounceMs;
    const maxWait = value.maxWaitMs ?? DEFAULT_INDEXER_CONFIG.maxWaitMs;
    if (maxWait < debounce) {
      context.addIssue({ code: 'custom', message: 'maxWaitMs must not be below debounceMs', path: ['maxWaitMs'] });
    }
  });

/** A port the host can listen on: below 1024 a port needs privileges it does not have. */
const hookPort = z.int().min(1024).max(65535);

/** The ports the person allows the hook port to be, both ends included (D-26). */
const hookPortRangeSchema = z.strictObject({ from: hookPort, to: hookPort }).superRefine((value, context) => {
  if (value.to < value.from) context.addIssue({ code: 'custom', message: 'to must not be below from', path: ['to'] });
});

/** The strict schema of the whole file. Exported so the allow-entry writer validates its result with the loader's own rules. */
export const USER_CONFIG_SCHEMA = z.strictObject({
  store: z.strictObject({ dir: absolutePath.optional() }).optional(),
  indexer: indexerSchema.optional(),
  gc: z.strictObject({ graceMs: z.int().nonnegative().optional() }).optional(),
  permissions: z
    .strictObject({
      allow: z.array(
        z.strictObject({
          repo: absolutePath,
          executable: z.string().min(1),
          argsPrefix: z.array(z.string()).optional(),
          // D-15: binds the entry to one exact command (see command-runner/hash.ts). A malformed value ignores the whole file.
          sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
        }),
      ),
    })
    .optional(),
  // SEC-02: first-party providers run by default; this list turns them off by id (`typescript` today). An id nobody knows
  // is accepted and has no effect, so a configuration written for a newer version still loads here.
  providers: z.strictObject({ disabled: z.array(z.string()).optional() }).optional(),
  // The port the resident host serves agent hooks on, and the range `init` keeps it in.
  host: z.strictObject({ hookPort: hookPort.optional(), hookPortRange: hookPortRangeSchema.optional() }).optional(),
  // D-24: the folder of the rules a person shares over their repositories. Only this file names it, never a repository.
  rules: z.strictObject({ sharedDir: absolutePath.optional() }).optional(),
});

/** The one place a hook port is chosen: the resident host listens on it and `init` writes it into the agent's settings. */
export const hookPortOf = (config: UserConfig): number => config.host?.hookPort ?? DEFAULT_HOOK_PORT;

/** The range the person set for the hook port, or undefined when it may be any port. */
export const hookPortRangeOf = (config: UserConfig): NonNullable<UserConfig['host']>['hookPortRange'] => config.host?.hookPortRange;

/** Whether the person allows `port` to be the hook port: any port without a range, else one of it, both ends included. */
export const isHookPortAllowed = (port: number, range: ReturnType<typeof hookPortRangeOf>): boolean =>
  range === undefined || (port >= range.from && port <= range.to);

/**
 * The port a resident host opens for the hooks, or undefined when it opens none. A saved port is opened as it is, so that
 * the hooks that name it go on working until `init` replaces it. A port nobody saved is not opened outside the range.
 */
export const hookPortToServe = (config: UserConfig): number | undefined => {
  const port = hookPortOf(config);
  return config.host?.hookPort !== undefined || isHookPortAllowed(port, hookPortRangeOf(config)) ? port : undefined;
};

export type BoundedRead = { readonly kind: 'ok'; readonly text: string } | { readonly kind: 'missing' } | { readonly kind: 'refused'; readonly why: string };

/** Read the file through a bounded buffer, so a huge file is never loaded whole. The allow-entry writer reads with it too. */
export function readBounded(file: string): BoundedRead {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'refused', why: 'it could not be opened' };
  }
  try {
    const buffer = Buffer.alloc(CONFIG_MAX_BYTES + 1);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (read > CONFIG_MAX_BYTES) return { kind: 'refused', why: 'it is larger than 64 KiB' };
    return { kind: 'ok', text: buffer.subarray(0, read).toString('utf8') };
  } catch {
    return { kind: 'refused', why: 'it could not be read' };
  } finally {
    fs.closeSync(fd);
  }
}

const ignored = (why: string): Diagnostic =>
  diagnostic(
    'user_config_ignored',
    'warning',
    `The user configuration file was ignored: ${why}. Defaults are in effect, but the project's ESLint run and the download of Node's data are off until the file is repaired.`,
  );

/** The first problem of a refused file, in one sentence that quotes no file content. */
function problemOf(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = issue === undefined || issue.path.length === 0 ? 'the file' : issue.path.map(String).join('.');
  return `${where}: ${issue?.message ?? 'invalid'}`;
}

/** What a rejected issue of each zod code means, as fixed words: the writer's reason must not quote the file. */
const ISSUE_WORDS: Readonly<Record<string, string>> = {
  unrecognized_keys: 'unknown key',
  invalid_type: 'wrong type',
  invalid_format: 'malformed value',
  invalid_value: 'value not allowed',
  too_small: 'value too small',
  too_big: 'value too large',
};

/**
 * The first problem of a refused file as ONE sentence made only of fixed words and the schema's own key names: unlike
 * {@link problemOf} it never carries a zod message, because zod quotes the offending key of an unknown-key issue, and
 * that key is file content. A `custom` issue uses our own refinement text, which is a constant.
 */
export function fixedProblemOf(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'the file is invalid';
  const where = issue.path.length === 0 ? 'the file' : issue.path.map(String).join('.');
  const what = issue.code === 'custom' ? issue.message : (ISSUE_WORDS[issue.code] ?? 'invalid value');
  return `${where}: ${what}`;
}

/**
 * Load the user's configuration. A missing file gives the defaults and no diagnostic. `GSD_ATLAS_STORE_DIR`, when
 * it is an absolute path, replaces `store.dir`; a relative one is ignored with a warning.
 */
export function loadUserConfig(userDir: string, env: Readonly<Record<string, string | undefined>>): LoadedUserConfig {
  const diagnostics: Diagnostic[] = [];
  let config: UserConfig = {};

  const read = readBounded(path.join(userDir, CONFIG_FILE));
  if (read.kind === 'refused') {
    diagnostics.push(ignored(read.why));
  } else if (read.kind === 'ok') {
    let json: unknown;
    try {
      json = JSON.parse(read.text);
    } catch {
      json = undefined;
      diagnostics.push(ignored('it is not valid JSON'));
    }
    if (json !== undefined) {
      const parsed = USER_CONFIG_SCHEMA.safeParse(json);
      if (parsed.success) config = parsed.data;
      else diagnostics.push(ignored(problemOf(parsed.error)));
    }
  }
  // Every diagnostic so far is about the file as a whole.
  const refused = diagnostics.length > 0;

  const fromEnv = env[STORE_DIR_ENV];
  if (fromEnv !== undefined && fromEnv !== '') {
    if (path.isAbsolute(fromEnv)) config = { ...config, store: { ...config.store, dir: fromEnv } };
    else diagnostics.push(diagnostic('user_config_ignored', 'warning', `${STORE_DIR_ENV} must be an absolute path and was ignored.`));
  }
  return { config, diagnostics, ...(refused ? { ignored: true as const } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Writing the file. Every writer of it follows the same rules.

/** The file-system calls a writer makes, so a test can make one of them fail. */
export type ConfigFs = Pick<
  typeof fs,
  'mkdirSync' | 'openSync' | 'writeFileSync' | 'fsyncSync' | 'closeSync' | 'renameSync' | 'unlinkSync' | 'realpathSync'
>;

/** Why the file was not written. Only `config_invalid` has a reason of its own; a caller words the others. */
export type ConfigWriteRefusal =
  | { readonly ok: false; readonly code: 'config_invalid'; readonly reason: string }
  | { readonly ok: false; readonly code: 'config_too_large' | 'config_changed' | 'write_failed' };

/** The user's file as a writer found it: the settings it holds, and what `replaceUserConfig` compares against. */
export interface OpenedConfig {
  readonly ok: true;
  /** The real file, behind a link when there is one. */
  readonly file: string;
  readonly read: BoundedRead;
  readonly json: Record<string, unknown>;
}

/** The real file behind a link (a dotfile manager's), else the path itself. */
function targetOf(link: string, io: ConfigFs): string {
  try {
    return io.realpathSync(link);
  } catch {
    return link;
  }
}

/**
 * Read `<userDir>/config.json` with the loader's own bounded reader and check it against the loader's own strict
 * schema. A file the loader would ignore is a file no writer touches: adding to it would either bury the user's mistake
 * or turn half a configuration into a permission.
 */
export function openUserConfig(userDir: string, io: ConfigFs = fs): OpenedConfig | Extract<ConfigWriteRefusal, { code: 'config_invalid' }> {
  const file = targetOf(path.join(userDir, CONFIG_FILE), io);
  const refused = (reason: string) => ({ ok: false, code: 'config_invalid', reason }) as const;
  const read = readBounded(file);
  if (read.kind === 'refused') return refused(read.why);
  if (read.kind === 'missing') return { ok: true, file, read, json: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
  } catch {
    return refused('it is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return refused('it is not a JSON object');
  const checked = USER_CONFIG_SCHEMA.safeParse(parsed);
  if (!checked.success) return refused(fixedProblemOf(checked.error));
  return { ok: true, file, read, json: parsed as Record<string, unknown> };
}

const sameRead = (a: BoundedRead, b: BoundedRead): boolean =>
  a.kind === b.kind && (a.kind !== 'ok' || (b.kind === 'ok' && a.text === b.text));

/**
 * Replace the opened file with `next`:
 *   - the whole result is serialized, size-checked (the loader ignores a file over 64 KiB) and validated BEFORE any write;
 *   - it is written to a temporary file in the same directory, mode 0600, flushed, and renamed over the original, so a
 *     crash or a failure leaves the old file whole; the temporary file is removed on every failure;
 *   - if the file changed between the read and the rename, the other writer wins and nothing of ours replaces it.
 */
export function replaceUserConfig(opened: OpenedConfig, next: Record<string, unknown>, io: ConfigFs = fs): { readonly ok: true } | ConfigWriteRefusal {
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (Buffer.byteLength(text, 'utf8') > CONFIG_MAX_BYTES) return { ok: false, code: 'config_too_large' };
  const checked = USER_CONFIG_SCHEMA.safeParse(next);
  if (!checked.success) return { ok: false, code: 'config_invalid', reason: fixedProblemOf(checked.error) };

  const dir = path.dirname(opened.file);
  const temporary = path.join(dir, `.${CONFIG_FILE}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`);
  let renamed = false;
  try {
    io.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fd = io.openSync(temporary, 'wx', 0o600);
    try {
      io.writeFileSync(fd, text);
      io.fsyncSync(fd);
    } finally {
      io.closeSync(fd);
    }
    if (!sameRead(opened.read, readBounded(opened.file))) return { ok: false, code: 'config_changed' };
    io.renameSync(temporary, opened.file);
    renamed = true;
  } catch {
    return { ok: false, code: 'write_failed' };
  } finally {
    if (!renamed) {
      try {
        io.unlinkSync(temporary);
      } catch {
        // Nothing to remove: it was never created, or it is already gone.
      }
    }
  }
  return { ok: true };
}

export type HookPortWrite = { readonly ok: true; readonly status: 'written' | 'unchanged' } | ConfigWriteRefusal;

/**
 * Set `host.hookPort` in the user's configuration, or remove it when `port` is undefined. Every other setting is kept.
 * A file the loader would ignore is refused and left as it was, and so is a port the loader would refuse.
 */
export function writeHookPortSetting(userDir: string, port: number | undefined, io: ConfigFs = fs): HookPortWrite {
  const opened = openUserConfig(userDir, io);
  if (!opened.ok) return opened;
  const host = { ...(opened.json['host'] as { readonly hookPort?: number } | undefined) };
  if (host.hookPort === port) return { ok: true, status: 'unchanged' };
  const { host: _old, ...others } = opened.json;
  if (port === undefined) delete host.hookPort;
  else host.hookPort = port;
  const next = Object.keys(host).length === 0 ? others : { ...opened.json, host };
  const replaced = replaceUserConfig(opened, next, io);
  return replaced.ok ? { ok: true, status: 'written' } : replaced;
}
