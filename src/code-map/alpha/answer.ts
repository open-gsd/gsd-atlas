/**
 * The alpha answers to the questions by kind (../ask.ts): definitions, references, callers and imports, over the reader
 * of one worktree. References are those of `code_refs`, so both say the same of a symbol.
 */
import path from 'node:path';
import { symbolKey } from '../../facts/index.ts';
import type { Reader, SymbolRecord } from '../../fact-store/index.ts';
import { MAX_TARGETS, findTargets, gatherRefs, weakestTier } from '../../query/index.ts';
import type { QueryConfig, RefItem } from '../../query/index.ts';
import type { BackEndList, BackEndQuestion, MapItem, Resolution, Target, TargetRef } from '../types.ts';
import { definedAt, seen, targetOf } from './reads.ts';
import type { Reads } from './reads.ts';

export interface Answering {
  readonly reader: Reader;
  readonly config: QueryConfig;
  readonly resolve: (worktree: string, ref: TargetRef) => Promise<Resolution>;
}

/** The most definitions of one `definitions` answer, as a multiple of the largest page. */
const DEFINITIONS_FACTOR = 4;
/** The most names of one file that are looked up. */
const FILE_NAMES = 200;
/** The words for a path that is computed when the program runs: an import of this kind has no specifier. */
const COMPUTED = '(computed)';

const definitionItem = (record: SymbolRecord): MapItem => ({
  name: record.identity.qualifiedName,
  identity: record.identity,
  kind: record.identity.kind,
  path: record.source_path,
  span: record.span,
  tier: 'grammar',
  confidence: record.confidence,
  handle: record.debug,
});

/** The definitions of one file. */
async function definitionsIn(answering: Answering, file: string, reads: Reads): Promise<{ records: SymbolRecord[]; capped: boolean } | null> {
  const facts = await answering.reader.fileFacts(file);
  reads.add(facts);
  if (facts.data === null) return null;
  const names = [...new Set(facts.data.symbols.map((symbol) => symbol.name))];
  const records: SymbolRecord[] = [];
  for (const name of names.slice(0, FILE_NAMES)) {
    const found = await answering.reader.find(name, { mode: 'exact', limit: answering.config.maxLimit });
    reads.add(found);
    records.push(...found.data.filter((record) => record.source_path === file));
  }
  return { records, capped: names.length > FILE_NAMES };
}

/** A symbol gives every definition of the name; a path gives what is defined at its line, or else in the file. */
async function definitions(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const { reader, config } = answering;
  const ref = question.target;
  const reads = seen();
  if ('symbol' in ref) {
    const every = config.maxLimit * DEFINITIONS_FACTOR;
    const search = await findTargets(reader, { worktree: question.worktree, config }, { name: ref.symbol, path: ref.path }, every);
    reads.add(search);
    return { targets: [], items: search.targets.map((target) => definitionItem(target.record)), capped: search.capped, ...reads.get() };
  }
  const file = path.posix.normalize(ref.path);
  const at = ref.line === undefined ? undefined : await definedAt(reader, file, ref.line, reads);
  if (at !== undefined) return { targets: [], items: [definitionItem(at)], capped: false, ...reads.get() };
  const defined = await definitionsIn(answering, file, reads);
  return { targets: [], items: (defined?.records ?? []).map(definitionItem), capped: defined?.capped ?? false, ...reads.get() };
}

interface Asked {
  readonly targets: readonly Target[];
  /** The definitions among the targets. */
  readonly records: readonly SymbolRecord[];
  readonly capped: boolean;
}

/** What the ref names, with the stored definition of each target that is a symbol. */
async function asked(answering: Answering, question: BackEndQuestion, reads: Reads): Promise<Asked> {
  const ref = question.target;
  const { reader, config } = answering;
  if ('symbol' in ref) {
    const search = await findTargets(reader, { worktree: question.worktree, config }, { name: ref.symbol, path: ref.path }, MAX_TARGETS);
    reads.add(search);
    const records = search.targets.map((target) => target.record);
    return { targets: records.map(targetOf), records, capped: search.capped };
  }
  const resolved = await answering.resolve(question.worktree, ref);
  reads.add(resolved);
  const file = path.posix.normalize(ref.path);
  const at = ref.line === undefined || resolved.targets[0]?.identity == null ? undefined : await definedAt(reader, file, ref.line, reads);
  return { targets: resolved.targets, records: at === undefined ? [] : [at], capped: false };
}

function referenceItem({ ref, edge }: RefItem, candidates: number): MapItem {
  const enclosing = ref.enclosing ?? null;
  const relation = edge === 'extends' || edge === 'implements' || edge === 'overrides' ? edge : undefined;
  return {
    name: enclosing?.qualifiedName ?? ref.source_path,
    identity: enclosing,
    kind: enclosing?.kind ?? 'file',
    path: ref.source_path,
    span: ref.span,
    tier: weakestTier([ref.tier]),
    confidence: ref.confidence,
    handle: ref.debug,
    ...(ref.kind === undefined ? {} : { use: ref.kind }),
    ...(relation === undefined ? {} : { relation }),
    ...(candidates > 1 ? { candidates } : {}),
  };
}

/** Each place that refers to a target once, best first: a place that two targets could own says how many. */
async function referenceItems(answering: Answering, question: BackEndQuestion, reads: Reads): Promise<Asked & { readonly items: MapItem[] }> {
  const found = await asked(answering, question, reads);
  const gathered = await gatherRefs(
    answering.reader,
    { worktree: question.worktree, config: answering.config },
    found.records.map((record) => ({ record })),
    undefined,
    reads.get().watermark,
  );
  reads.add(gathered);
  const places = new Map<string, { readonly item: RefItem; readonly owners: Set<string> }>();
  for (const item of gathered.items) {
    const { source_path: file, span } = item.ref;
    const key = `${file}\u0000${String(span.startLine)}\u0000${String(span.startColumn)}`;
    const known = places.get(key) ?? { item, owners: new Set<string>() };
    known.owners.add(item.target.debug);
    places.set(key, known);
  }
  const items = [...places.values()].map(({ item, owners }) => referenceItem(item, Math.max(owners.size, item.ref.candidates ?? 1)));
  return { ...found, items };
}

/**
 * A call through an object of another file (`box.open()`) is a use of a member that only the compiler can give to its
 * definition. So a list of a member that has no compiler fact in it can lack places, and says so.
 */
function compilerMissing(records: readonly SymbolRecord[], items: readonly MapItem[]): { readonly preciseMissing?: true } {
  const member = records.some((record) => record.identity.kind === 'method' || record.identity.kind === 'property');
  return member && items.every((item) => item.tier !== 'precise') ? { preciseMissing: true } : {};
}

async function references(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const reads = seen();
  const { targets, records, capped, items } = await referenceItems(answering, question, reads);
  return { targets, items, capped, ...compilerMissing(records, items), ...reads.get() };
}

/** The kinds of definition that are called. */
const CALLED: ReadonlySet<string> = new Set(['function', 'method']);

/**
 * Each function or file that calls a target once, at its best call. A call through an object (`box.open()`) is a
 * `member` site, and the index does not say whether such a site is a call. So the member sites of a function or a method
 * are in the list, marked as what they are: without them a method would read as one that nobody calls.
 */
async function callers(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const reads = seen();
  const { targets, records, capped, items } = await referenceItems(answering, question, reads);
  const members = records.some((record) => CALLED.has(record.identity.kind));
  const calls = new Map<string, MapItem>();
  for (const item of items) {
    if (item.use !== 'call' && item.use !== 'new' && !(members && item.use === 'member')) continue;
    const key = item.identity === null ? `f:${item.path}` : `s:${symbolKey(item.identity)}`;
    if (!calls.has(key)) calls.set(key, item);
  }
  return { targets, items: [...calls.values()], capped, ...compilerMissing(records, items), ...reads.get() };
}

/** What the file of each target imports, and who imports it. */
async function imports(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const { reader } = answering;
  const reads = seen();
  const ref = question.target;
  let targets: readonly Target[];
  if ('symbol' in ref) {
    ({ targets } = await asked(answering, question, reads));
  } else {
    const resolved = await answering.resolve(question.worktree, { path: ref.path });
    reads.add(resolved);
    targets = resolved.targets;
  }
  const items: MapItem[] = [];
  const importers = new Map<string, MapItem>();
  for (const file of new Set(targets.map((target) => target.path))) {
    const facts = await reader.fileFacts(file);
    reads.add(facts);
    for (const site of facts.data?.imports ?? []) {
      items.push({
        name: site.computed === true ? COMPUTED : site.path,
        identity: null,
        kind: 'import',
        path: file,
        span: site.span,
        tier: 'grammar',
        confidence: 'EXTRACTED',
        ...(site.computed === true ? { computed: true } : {}),
      });
    }
    const users = await reader.importers(file, { depth: 1 });
    reads.add(users);
    for (const record of users.data) {
      if (record.importer === file || importers.has(record.importer)) continue;
      importers.set(record.importer, {
        name: record.importer,
        identity: null,
        kind: 'file',
        path: record.importer,
        span: record.span,
        tier: 'grammar',
        confidence: record.confidence,
        handle: record.debug,
      });
    }
  }
  return { targets, items, importers: [...importers.values()], capped: false, ...reads.get() };
}

export async function answerByKind(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  switch (question.kind) {
    case 'definitions':
      return definitions(answering, question);
    case 'references':
      return references(answering, question);
    case 'callers':
      return callers(answering, question);
    case 'imports':
      return imports(answering, question);
    default:
      // The routing table does not send `routes`, `cycles` and `dead_code` here.
      throw new Error(`the alpha back-end does not answer ${question.kind}`);
  }
}
