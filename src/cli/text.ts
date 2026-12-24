/**
 * Small text helpers shared by the CLI's commands: a message on one line, and the printing of an envelope with its
 * reasons. They import nothing but the host-client seam (adapter rule).
 */
import { replaceInvisible } from '../host-client/index.ts';
import type { Envelope } from '../host-client/index.ts';

/** A character as JSON escapes it, which is two escapes for one outside the basic plane. */
const escaped = (char: string): string => Array.from({ length: char.length }, (_, at) => `\\u${char.charCodeAt(at).toString(16).padStart(4, '0')}`).join('');

/**
 * `text` with every character that a terminal obeys or hides escaped, but for those in `kept`: controls, line
 * separators, and format characters, which can make a text look reordered or hold more than is seen.
 */
export const visible = (text: string, kept = ''): string => replaceInvisible(text, (char) => (kept.includes(char) ? char : escaped(char)));

/** A message on one line: a stray newline must not turn one reason into several (stderr is line-oriented). */
export const oneLine = (text: string): string => replaceInvisible(text, () => ' ');

/** Where output goes. The CLI is given its streams; it never writes to the process's own. */
export interface Sinks {
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

/**
 * A value as one line of JSON, with the hidden characters that JSON leaves raw escaped as JSON escapes them, so that a
 * reader of the JSON gets the same value. Without indentation, such characters stand only inside its strings.
 */
export const jsonLine = (value: unknown): string => `${visible(JSON.stringify(value))}\n`;

/** Print an envelope with the values it was returned with (one JSON line), then one reason line per error or warning diagnostic. */
export function printEnvelope(sinks: Sinks, envelope: Envelope): void {
  sinks.stdout.write(jsonLine(envelope));
  for (const d of envelope.diagnostics) {
    if (d.severity === 'error' || d.severity === 'warning') {
      // A busy answer says when to come back; that number lives on the envelope, so the reason line repeats it.
      const wait = d.code === 'busy' && typeof envelope.retry_after === 'number' ? ` (retry after ${String(envelope.retry_after)} ms)` : '';
      sinks.stderr.write(`gsd-atlas: ${d.severity} ${d.code}: ${oneLine(d.message)}${wait}\n`);
    }
  }
}

/** A value as the person sees it: JSON-quoted, with the hidden characters JSON leaves raw escaped too. */
export const show = (text: string): string => visible(JSON.stringify(text));

/**
 * The line that tells the person what a confirmed `allow` approved: the executable and its arguments, each quoted and
 * escaped. Null when the reply carries no command (an error reply, or a reply from a Host that does not echo it).
 */
export function approvedLine(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const { executable, args } = data as Record<string, unknown>;
  if (typeof executable !== 'string' || !Array.isArray(args) || !args.every((each): each is string => typeof each === 'string')) return null;
  return `gsd-atlas: approved command: ${show(executable)} [${args.map(show).join(', ')}]\n`;
}

/**
 * The one line that tells the person a `rate` was recorded: the value and what it was for (the answer, the session or
 * a feature by name). It never repeats an id. A reply without the expected words still gets a plain confirmation.
 */
export function ratedLine(data: unknown): string {
  const { value, scope, feature } = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  if (value !== 'up' && value !== 'meh' && value !== 'down') return 'gsd-atlas: rating recorded\n';
  const what =
    scope === 'feature' && typeof feature === 'string' ? `feature ${show(feature)}` : scope === 'session' ? 'the session' : 'the last answer';
  return `gsd-atlas: recorded "${value}" for ${what}\n`;
}
