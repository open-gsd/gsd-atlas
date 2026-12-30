/**
 * The alpha answers to the questions by kind (../ask.ts), over the reader of one worktree: definitions, references,
 * callers and imports here, callees and hierarchy in ./relatives.ts. References are those of `code_refs`, so both say
 * the same of a symbol.
 */
import path from 'node:path';
import { symbolKey } from '../../facts/index.ts';
import type { SymbolRecord } from '../../fact-store/index.ts';
import { breathe, findTargets, gatherRefs, weakestTier } from '../../query/index.ts';
import type { RefItem } from '../../query/index.ts';
import type { BackEndList, BackEndQuestion, MapItem, Target } from '../types.ts';
import { asked } from './asked.ts';
import type { Answering, Asked } from './asked.ts';
import { definedAt, fileTarget, seen } from './reads.ts';
import type { Reads } from './reads.ts';
import { CALLED, callees, hierarchy } from './relatives.ts';

/** The most definitions of one `definitions` answer, as a multiple of the largest page. */
const DEFINITIONS_FACTOR = 4;
/** The most names of one file that are looked up. */
const FILE_NAMES = 200;
/** The words for a path that is computed when the program runs: an import of this kind has no specifier. */
const COMPUTED = '(calculated)';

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
  // A name with more definitions than one read gives can leave this file's one out.
  let cut = names.length > FILE_NAMES;
  for (const name of names.slice(0, FILE_NAMES)) {
    await breathe();
    const found = await answering.reader.find(name, { mode: 'exact', limit: answering.config.maxLimit });
    reads.add(found);
    cut ||= found.data.length >= answering.config.maxLimit;
    records.push(...found.data.filter((record) => record.source_path === file));
  }
  return { records, capped: cut };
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
  // A file that is there is the target, so that one without definitions is not told as one that is not there.
  if (defined === null) return { targets: [], items: [], capped: false, ...reads.get() };
  return { targets: [fileTarget(file)], items: defined.records.map(definitionItem), capped: defined.capped, ...reads.get() };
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

/**
 * Each function or file that calls a target once, at its best call. A call through an object or a module (`a.load()`) is
 * a `member` site, as is a read of a member of a module, and the index does not say which of the two it is. So the member
 * sites of a function or a method are in the list, marked as what they are: without them a method would read as one that
 * nobody calls.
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
    await breathe();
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
    case 'callees':
      return callees(answering, question);
    case 'hierarchy':
      return hierarchy(answering, question);
    default:
      // The routing table does not send `routes`, `cycles` and `dead_code` here.
      throw new Error(`the alpha back-end does not answer ${question.kind}`);
  }
}
