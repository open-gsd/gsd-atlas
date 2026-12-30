/**
 * The files that a question brings along before they are written (MAP-09, plan 06-34). Their content is untrusted text
 * and can hold secrets: it is kept in memory for the one question, and nothing writes it down.
 */

/** A file as it will be: its new content, or null for a file that is taken away. */
export interface PendingFile {
  readonly path: string;
  readonly content: string | null;
}

/** What one question may bring: files, and bytes of content in all of them. */
export const PENDING_LIMITS = { files: 50, bytes: 1_048_576 } as const;
