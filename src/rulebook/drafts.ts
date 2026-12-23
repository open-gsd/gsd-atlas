/**
 * What counts as a draft an agent handed in, and where it belongs (D-21, D-35, D-46; RULE-12). A draft is a file below
 * `okf/atlas/drafts/` with the path its rule, exception, lowering or checklist would have. It is recognised here without
 * trusting it: it names an agent as its author and claims nothing that only a person can give. A problem is a fixed
 * sentence that holds no text of the file. Nothing here reads or writes a file.
 */
import { CONCEPT_MAX_BYTES, CONCEPT_TYPES, readChecklistConcept, readExceptionConcept, readLoweringConcept, readRuleConcept } from './bundle/concepts.ts';
import { parseConcept } from './okf/frontmatter.ts';

const ATLAS = 'okf/atlas/';
const DRAFTS = 'okf/atlas/drafts/';

/** The folders of `okf/atlas`, and of its `drafts`, that say what their files are. */
const FOLDERS = {
  rules: { type: CONCEPT_TYPES.rule, read: readRuleConcept },
  exceptions: { type: CONCEPT_TYPES.exception, read: readExceptionConcept },
  lowered: { type: CONCEPT_TYPES.lowering, read: readLoweringConcept },
  checklists: { type: CONCEPT_TYPES.checklist, read: readChecklistConcept },
} as const;

/** Names OKF keeps for itself. */
const RESERVED = new Set(['index.md', 'log.md']);
const AGENT = /^agent:[A-Za-z0-9._-]{1,64}$/;

export const DRAFT_PROBLEMS = {
  path: 'A draft is a Markdown file under okf/atlas/drafts/rules, exceptions, lowered or checklists.',
  size: 'The file is larger than a concept may be.',
  unreadable: 'The file has no frontmatter that can be read.',
  type: 'The `type` does not fit the folder of the draft.',
  status: 'A draft has `status: draft`.',
  author: 'A draft names the agent that wrote it: write `generated.by: agent:<name>`, for example `agent:claude-code`.',
  verified: 'A draft holds no verification by a person. A person approves it with `gsd-atlas rules approve`.',
  approval: 'A draft holds no `x-atlas-approval`. A person approves it with `gsd-atlas rules approve`.',
  name: 'The path below the folder of a draft holds only lower-case letters, digits, dots, dashes and slashes.',
  reason: 'A draft exception or lowering says why in its body.',
  fields: 'A key of the draft is missing or has a value that does not read.',
} as const;

export type DraftReading = { readonly ok: true; readonly target: string; readonly type: string } | { readonly ok: false; readonly problem: string };

interface Placed {
  readonly folder: keyof typeof FOLDERS;
  /** From the folder on. */
  readonly rest: string;
}

/** Where `path` is below `prefix`, when it is a concept file in one of the folders. A path the loader skips is none. */
function placed(path: string, prefix: string): Placed | null {
  if (!path.startsWith(prefix) || /[\p{Cc}\\]/u.test(path)) return null;
  const rest = path.slice(prefix.length);
  const names = rest.split('/');
  const folder = names[0] as string;
  const file = names.at(-1) as string;
  if (names.length < 2 || !Object.hasOwn(FOLDERS, folder) || !file.endsWith('.md') || RESERVED.has(file)) return null;
  // The loader skips a dot name, and `.` and `..` are no names of a file.
  if (names.some((name) => name === '' || name.startsWith('.'))) return null;
  return { folder: folder as keyof typeof FOLDERS, rest };
}

/** The file a draft is a proposal for, or null when the path is not a draft's. */
export function targetOfDraft(draftPath: string): string | null {
  const at = placed(draftPath, DRAFTS);
  return at === null ? null : `${ATLAS}${at.rest}`;
}

/** Where the draft of a rule, exception, lowering or checklist is written, or null when the path is none of theirs. */
export function draftPathOf(targetPath: string): string | null {
  const at = placed(targetPath, ATLAS);
  return at === null ? null : `${DRAFTS}${at.rest}`;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const byPerson = (entry: unknown): boolean => isRecord(entry) && typeof entry['by'] === 'string' && entry['by'].startsWith('human:');

export function readDraft(path: string, text: string): DraftReading {
  const no = (problem: keyof typeof DRAFT_PROBLEMS): DraftReading => ({ ok: false, problem: DRAFT_PROBLEMS[problem] });
  const at = placed(path, DRAFTS);
  if (at === null) return no('path');
  if (Buffer.byteLength(text, 'utf8') > CONCEPT_MAX_BYTES) return no('size');
  const concept = parseConcept(text);
  if ('error' in concept) return no('unreadable');
  const { frontmatter } = concept;
  const { type, read } = FOLDERS[at.folder];
  if (frontmatter['type'] !== type) return no('type');
  if (frontmatter['status'] !== 'draft') return no('status');
  const generated = frontmatter['generated'];
  const author = isRecord(generated) ? generated['by'] : undefined;
  if (typeof author !== 'string' || !AGENT.test(author)) return no('author');
  const verified = frontmatter['verified'];
  if ((Array.isArray(verified) ? verified : [verified]).some(byPerson)) return no('verified');
  if (Object.hasOwn(frontmatter, 'x-atlas-approval')) return no('approval');

  const result = read(at.rest.slice(at.folder.length + 1, -'.md'.length), text);
  if (result.ok) return { ok: true, target: `${ATLAS}${at.rest}`, type };
  if (result.field === 'reason') return no('reason');
  if (result.field === 'id') return no('name');
  return no(result.field === undefined ? 'unreadable' : 'fields');
}
