/**
 * `gsd-atlas profile` and `gsd-atlas profile confirm` (PROF-01, PROF-03, PROF-07; ADR 32 decision 6, Proposed): the
 * proposed environment profile with its evidence, and a person's confirmation of it. Confirming follows `allow`:
 *   - without a terminal on standard input, output and error it sends nothing and exits 1;
 *   - the person is shown the evidence, what will be written and what differs from the confirmed profile, then types
 *     their id (nothing is read from git configuration or the machine);
 *   - the write carries the hash of the preview, and the Host writes only if the files still give that preview.
 * The terminal check is this process's own: it keeps an agent's shell out, and it is not proof that a person typed.
 * The written file is reviewed in a pull request.
 *
 * It imports only the host-client seam (adapter rule). Values come from repository files, so every one is printed with
 * its control and hidden characters escaped.
 */
import { z } from 'zod';

import { PROTOCOL_VERSION } from '../host-client/index.ts';
import type { Envelope, HostClient, Request } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, exitCodeFor } from './exit.ts';
import { oneLine, printEnvelope, show, visible } from './text.ts';
import type { Sinks } from './text.ts';

/** What the profile commands need from the CLI's io. */
export interface ProfileIo extends Sinks {
  readonly client: HostClient;
  /** True when standard input and standard error are a terminal. Absent means no terminal. */
  readonly isTTY?: boolean | undefined;
  /** True when standard output is a terminal. Absent means no terminal. */
  readonly stdoutIsTTY?: boolean | undefined;
  /** Asks one question on the terminal and resolves to the line the person typed. */
  readonly prompt?: ((question: string) => Promise<string>) | undefined;
}

/** The repository asked about, with paths already made absolute. */
export interface ProfileSelection {
  readonly repo?: string | undefined;
  readonly cwd?: string | undefined;
}

/**
 * The fields a person may set when confirming, and whether each takes a comma-separated list. It is the Rulebook's
 * list, kept here because an adapter imports only the host-client seam; scripts/profile-cli-e2e.test.ts compares them.
 */
const EDITABLE = { node_floor: 'text', ts_target: 'text', ts_lib: 'list', rule_packs: 'list' } as const;

export type ProfileEditsInput =
  | { readonly ok: true; readonly edits: Readonly<Record<string, string | string[]>> }
  | { readonly ok: false; readonly message: string };

/** The `--set <field>=<value>` options as edits. The Host checks each value. */
export function parseProfileEdits(given: readonly string[]): ProfileEditsInput {
  const edits: Record<string, string | string[]> = {};
  for (const each of given) {
    const at = each.indexOf('=');
    const field = each.slice(0, Math.max(at, 0));
    if (at === -1 || !Object.hasOwn(EDITABLE, field)) {
      return { ok: false, message: `--set takes <field>=<value>, where the field is one of ${Object.keys(EDITABLE).join(', ')}; got "${each}"` };
    }
    if (Object.hasOwn(edits, field)) return { ok: false, message: `--set ${field} is given twice` };
    const value = each.slice(at + 1);
    edits[field] =
      EDITABLE[field as keyof typeof EDITABLE] === 'list'
        ? value.split(',').map((item) => item.trim()).filter((item) => item !== '')
        : value;
  }
  return { ok: true, edits };
}

const oneOrMany = z.union([z.string(), z.array(z.string())]);

const STATUS = z.looseObject({ status: z.enum(['unconfirmed', 'confirmed', 'changed']), reason: z.string().optional(), pending: z.string().optional() });

const PREVIEW = z.looseObject({
  concept_text: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  proposal: z.looseObject({
    fields: z.record(
      z.string(),
      z.looseObject({
        value: oneOrMany.nullable(),
        state: z.string(),
        evidence: z.array(z.looseObject({ file: z.string(), key: z.string(), raw: oneOrMany, chain: z.array(z.string()).optional() })),
      }),
    ),
    conflicts: z.array(z.looseObject({ fields: z.array(z.string()), reason: z.string() })),
    notes: z.array(z.string()),
  }),
  difference_from_confirmed: z.array(z.looseObject({ field: z.string(), confirmed: oneOrMany.nullable(), proposed: oneOrMany.nullable() })),
});

type Preview = z.infer<typeof PREVIEW>;
type Status = z.infer<typeof STATUS>;

/** The Rulebook's conflict codes in words. A code this command does not know is printed as it is. */
const CONFLICTS: Readonly<Record<string, string>> = {
  types_node_line_below_engines_floor: '@types/node is for an older Node line than the floor in engines',
  nvmrc_line_below_engines_floor: '.nvmrc names an older Node line than the floor in engines',
  installed_outside_declared_range: 'an installed version is outside the range package.json declares',
};

const NEEDS_TERMINAL =
  'gsd-atlas: error profile_needs_terminal: confirmation needs a person at a terminal (standard input, output and error)\n';
/** The question for a reviewer id, after a line that says where the id goes. `purpose` is what typing it does. */
export const idQuestion = (purpose: 'to confirm' | 'to write it'): string =>
  `The id is written into the file, so it becomes public with the repository.\nType your reviewer id ${purpose}, such as a team or user name (letters, digits and . _ @ -, at most 64 characters), or press Enter to cancel: `;

const shown = (value: string | readonly string[]): string => (typeof value === 'string' ? show(value) : `[${value.map(show).join(', ')}]`);

/** A text of several lines: line breaks and tabs stay, every other control or hidden character is escaped. */
export const block = (text: string): string => visible(text.replaceAll('\r\n', '\n'), '\n\t');

/** The proposal: each field with its value and where it was read, then the conflicts. */
function proposalLines({ proposal }: Preview): string[] {
  const lines = ['Environment profile proposed from the files of this repository:'];
  for (const [name, field] of Object.entries(proposal.fields)) {
    const none = field.state === 'declared_not_installed' ? 'declared, not installed' : 'unknown';
    lines.push(`  ${oneLine(name)}: ${field.value === null ? none : shown(field.value)}`);
    for (const { file, key, raw, chain } of field.evidence) {
      const through = chain === undefined ? '' : ` (through ${chain.map(show).join(' -> ')})`;
      lines.push(`    from ${show(file)}${key === '' ? '' : ` ${oneLine(key)}`}: ${shown(raw)}${through}`);
    }
  }
  if (proposal.conflicts.length > 0) {
    lines.push('Conflicts (a person decides):');
    for (const { fields, reason } of proposal.conflicts) {
      const words = Object.hasOwn(CONFLICTS, reason) ? CONFLICTS[reason] : reason;
      lines.push(`  ${oneLine(fields.join(', '))}: ${oneLine(words as string)}`);
    }
  }
  for (const note of proposal.notes) lines.push(`Not read: ${oneLine(note)}`);
  return lines;
}

/** What confirming would change in the confirmed profile; nothing when there is none or nothing differs. */
function differenceLines({ difference_from_confirmed: difference }: Preview): string[] {
  if (difference.length === 0) return [];
  const value = (given: string | readonly string[] | null): string => (given === null ? 'none' : shown(given));
  return [
    'Confirming now would change the confirmed profile (earlier edits a person made are not carried forward):',
    ...difference.map((each) => `  ${oneLine(each.field)}: confirmed ${value(each.confirmed)} -> proposed ${value(each.proposed)}`),
  ];
}

function statusLines({ status, reason, pending }: Status): string[] {
  const waits =
    pending === undefined
      ? []
      : [`  a change to the profile waits for a person (${oneLine(pending)}); the committed profile applies until a person confirms again`];
  if (status === 'confirmed') return ['Status: confirmed', ...waits];
  if (status === 'changed') {
    return [
      'Status: changed - a value the profile was read from has changed since a person confirmed it; the confirmed profile applies until a person confirms again',
      ...waits,
    ];
  }
  const why = reason === undefined || reason === 'no_concept' ? [] : [`  reason: ${oneLine(reason)}`];
  return ['Status: unconfirmed - Atlas is advising only', ...why];
}

/** Send one request; a client that throws is the CLI's usual `internal_error` line. */
export async function ask(io: ProfileIo, kind: string, args: Record<string, unknown>): Promise<Envelope | null> {
  const request: Request = { protocol: PROTOCOL_VERSION, kind, args };
  try {
    return await io.client.handle(request);
  } catch (error) {
    io.stderr.write(`gsd-atlas: error internal_error: ${oneLine(error instanceof Error ? error.message : String(error))}\n`);
    return null;
  }
}

/** The warnings of a reply that is printed as text, not as its envelope. */
export const warn = (io: ProfileIo, reply: Envelope): void => printEnvelope({ stdout: { write: () => true }, stderr: io.stderr }, reply);

function unreadable(io: ProfileIo): number {
  io.stderr.write('gsd-atlas: error profile_reply_unreadable: the host answered in a shape this command cannot read, so nothing was asked or written\n');
  return EXIT_FAILURE;
}

/** Ask for a preview and read it. A number is the exit code of a command that stops here. */
async function previewOf(io: ProfileIo, args: Record<string, unknown>): Promise<{ readonly reply: Envelope; readonly preview: Preview } | number> {
  const reply = await ask(io, 'profile_preview', args);
  if (reply === null) return EXIT_FAILURE;
  if (!reply.ok) {
    printEnvelope(io, reply);
    return exitCodeFor(reply);
  }
  const parsed = PREVIEW.safeParse(reply.data);
  return parsed.success ? { reply, preview: parsed.data } : unreadable(io);
}

/**
 * Run `gsd-atlas profile`: the status and the proposal. It writes nothing. With `json` the two envelopes of the Host are
 * printed as returned, the status first. Resolves to the process exit code.
 */
export async function runProfile(io: ProfileIo, input: ProfileSelection & { readonly json: boolean }): Promise<number> {
  const { json, ...selection } = input;
  const args = definedOf(selection);
  const statusReply = await ask(io, 'profile_status', args);
  if (statusReply === null) return EXIT_FAILURE;
  if (!statusReply.ok) {
    printEnvelope(io, statusReply);
    return exitCodeFor(statusReply);
  }
  if (json) {
    printEnvelope(io, statusReply);
    const reply = await ask(io, 'profile_preview', args);
    if (reply === null) return EXIT_FAILURE;
    printEnvelope(io, reply);
    return exitCodeFor(reply);
  }
  const status = STATUS.safeParse(statusReply.data);
  if (!status.success) return unreadable(io);
  warn(io, statusReply);

  const previewed = await previewOf(io, args);
  if (typeof previewed === 'number') {
    io.stdout.write(`${statusLines(status.data).join('\n')}\n`);
    return previewed;
  }
  warn(io, previewed.reply);
  const lines = [...proposalLines(previewed.preview), ...differenceLines(previewed.preview), ...statusLines(status.data)];
  io.stdout.write(`${lines.join('\n')}\n`);
  return EXIT_OK;
}

/** Run `gsd-atlas profile confirm`: preview, show, ask for the id, then write. Resolves to the process exit code. */
export async function runProfileConfirm(
  io: ProfileIo,
  input: ProfileSelection & { readonly edits: Readonly<Record<string, string | string[]>> },
): Promise<number> {
  // Checked first and before anything is sent: no terminal, no confirmation, and no request that could write.
  if (io.isTTY !== true || io.stdoutIsTTY !== true || io.prompt === undefined) {
    io.stderr.write(NEEDS_TERMINAL);
    return EXIT_USAGE;
  }
  const { edits, ...selection } = input;
  const args = { ...definedOf(selection), ...(Object.keys(edits).length === 0 ? {} : { edits }) };
  const previewed = await previewOf(io, args);
  if (typeof previewed === 'number') return previewed;
  const { preview, reply } = previewed;
  warn(io, reply);

  const review = [
    'gsd-atlas: review this profile before you confirm it.',
    ...proposalLines(preview),
    'This is what will be written; who confirmed it and when are added then:',
    '----',
    block(preview.concept_text).replace(/\n$/, ''),
    '----',
    ...differenceLines(preview),
  ];
  io.stderr.write(`${review.join('\n')}\n`);
  let id = '';
  try {
    id = (await io.prompt(idQuestion('to confirm'))).trim();
  } catch {
    id = '';
  }
  if (id === '') {
    io.stderr.write('gsd-atlas: nothing was confirmed and nothing was written\n');
    return EXIT_USAGE;
  }

  const done = await ask(io, 'profile_confirm', { ...args, sha256: preview.sha256, human_id: id });
  if (done === null) return EXIT_FAILURE;
  printEnvelope(io, done);
  if (!done.ok) return exitCodeFor(done);
  const written = z.looseObject({ path: z.string() }).safeParse(done.data);
  if (written.success) io.stderr.write(`gsd-atlas: confirmed; wrote ${show(written.data.path)}. Review it in a pull request.\n`);
  return EXIT_OK;
}

/** The request arguments without the keys nobody gave; the client adds its directory when neither is named. */
export function definedOf({ repo, cwd }: ProfileSelection): Record<string, unknown> {
  return { ...(repo === undefined ? {} : { repo }), ...(cwd === undefined ? {} : { cwd }) };
}
