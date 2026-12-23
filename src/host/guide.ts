/**
 * The resident host's Guide (ADR 31 decisions 1, 7 and 13, Proposed): the ports the Guide module asks for, filled by
 * the Host with the Rulebook's environment profile, the Tenant's freshness and a session ledger under the state
 * directory. One composition serves every surface, so one event gets one verdict wherever it arrives.
 *
 * The Guide's profile port answers at once and the Rulebook reads files, so each request reads the profile first and
 * hands the Guide what it read. The ledger is shared by every request.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import { askRequestSchema, createGuide, openLedger, tellEventSchema } from '../guide/index.ts';
import type { AskRequest, GuideDeps, Ledger, TellEvent } from '../guide/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { errorEnvelope } from '../query/index.ts';
import { readProfileStatus } from '../rulebook/index.ts';
import type { Resolved } from './route.ts';

export const ASK_KIND = 'ask';
export const TELL_KIND = 'tell';

/** Where the session ledger is, under the state directory (the Open GSD team's ruling `Q12 = persist`, plan 04-19). */
const LEDGER = ['guide', 'ledger.db'] as const;

type ProfileStatus = ReturnType<GuideDeps['profileStatus']>;

/** What the Guide is told when there is no repository to read a profile from: nothing was confirmed. */
const UNCONFIRMED: ProfileStatus = { status: 'unconfirmed', advising_only: true };

export interface ComposeGuideOptions {
  /** Undefined: this Host keeps no state, so it has no ledger and serves no Guide. */
  readonly stateDir: string | undefined;
  readonly clock: Clock;
  /** The directory a question that names no repository is about. */
  readonly cwd: string;
  /** The repository around `directory`, or null when there is none. */
  resolveRepo(directory: string): Promise<Resolved | null>;
  /** Brings `paths` (worktree-relative) up to date as far as it can. It never creates a store. */
  freshness(repo: Resolved, paths: readonly string[]): Promise<'fresh' | 'stale'>;
  /** The note that Atlas was unreachable, when there is one to give. */
  readonly outageNote?: (() => string | undefined) | undefined;
}

export interface HostGuide {
  ask(request: Request): Promise<Envelope>;
  tell(request: Request): Promise<Envelope>;
  close(): Promise<void>;
}

/**
 * The arguments without `repo` and `cwd`, and the directory they named. The socket client adds `cwd` to a request that
 * names no repository; the Guide's inputs are strict and name their worktree themselves.
 */
function splitSelection(args: unknown): { readonly given: unknown; readonly named: string | undefined } {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { given: args, named: undefined };
  const { repo, cwd, ...given } = args as Record<string, unknown>;
  const named = typeof repo === 'string' ? repo : typeof cwd === 'string' ? cwd : undefined;
  return { given, named };
}

const unknownWorktree = (): Envelope => errorEnvelope('unknown_worktree', 'The worktree must be an absolute directory inside a git repository.');

const noLedger = (): Envelope => errorEnvelope('ledger_unavailable', 'This host could not open its session ledger.');

/** Where the repository's profile concept stands. A concept that can not be read was not confirmed. */
async function profileOf(repo: Resolved): Promise<ProfileStatus> {
  const read = (file: string) => repo.tree.readText(repo.worktree, file);
  const project: ProjectFs = {
    readText: read,
    async exists(files) {
      const found = new Set<string>();
      for (const file of files) if ((await read(file)).kind === 'ok') found.add(file);
      return found;
    },
  };
  try {
    const { status, advising_only } = await readProfileStatus({ fs: project, root: '' });
    return { status, advising_only };
  } catch {
    return UNCONFIRMED;
  }
}

/** Event paths are relative to the session's directory, which may be below the worktree root; the facts are keyed by the root. */
function fromRoot(repo: Resolved, directory: string, paths: readonly string[]): string[] {
  let real = directory;
  try {
    real = fs.realpathSync.native(directory);
  } catch {
    // The directory was removed since it resolved; its paths are read as given.
  }
  return paths.map((file) => path.relative(repo.worktree, path.resolve(real, file)).split(path.sep).join('/'));
}

export function composeGuide(options: ComposeGuideOptions): HostGuide {
  const { stateDir, clock } = options;
  let opening: Promise<Ledger> | undefined;
  let closed = false;

  /** The ledger, opened by the first request. A failed open is tried again by the next one. */
  async function ledgerNow(): Promise<Ledger | undefined> {
    if (stateDir === undefined || closed) return undefined;
    opening ??= openLedger({ file: path.join(stateDir, ...LEDGER), clock });
    try {
      return await opening;
    } catch {
      opening = undefined;
      return undefined;
    }
  }

  /** A Guide over one request's repository: `profile` was read for it. */
  function guideFor(ledger: Ledger, repo: Resolved | undefined, profile: ProfileStatus) {
    return createGuide({
      ledger,
      clock,
      profileStatus: () => profile,
      backends: {},
      ...(repo === undefined
        ? {}
        : { staleness: (paths: readonly string[], directory: string) => options.freshness(repo, fromRoot(repo, directory, paths)) }),
      ...(options.outageNote === undefined ? {} : { outageNote: options.outageNote }),
    });
  }

  const resolve = (directory: string): Promise<Resolved | null> =>
    path.isAbsolute(directory) ? options.resolveRepo(directory) : Promise.resolve(null);

  return {
    async tell(request) {
      const ledger = await ledgerNow();
      if (ledger === undefined) return noLedger();
      const { given } = splitSelection(request.args);
      const parsed = tellEventSchema.safeParse(given);
      // An event that is not one is refused by the Guide, before it reads any port.
      if (!parsed.success) return guideFor(ledger, undefined, UNCONFIRMED).tell(given as TellEvent);
      const repo = await resolve(parsed.data.session.worktree);
      if (repo === null) return unknownWorktree();
      return guideFor(ledger, repo, await profileOf(repo)).tell(parsed.data);
    },

    async ask(request) {
      const ledger = await ledgerNow();
      if (ledger === undefined) return noLedger();
      const { given, named } = splitSelection(request.args);
      const parsed = askRequestSchema.safeParse(given);
      if (!parsed.success) return guideFor(ledger, undefined, UNCONFIRMED).ask(given as AskRequest);
      const repo = await resolve(parsed.data.worktree ?? parsed.data.session?.worktree ?? named ?? options.cwd);
      if (repo === null) return unknownWorktree();
      return guideFor(ledger, repo, await profileOf(repo)).ask({ ...parsed.data, worktree: repo.worktree });
    },

    async close() {
      closed = true;
      const ledger = await opening?.catch(() => undefined);
      opening = undefined;
      ledger?.close();
    },
  };
}
