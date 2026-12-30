/**
 * The alpha answers that go from a definition to other definitions: what a function calls, and what a type extends and
 * what extends it. A call is a site of the index inside the definition. A hierarchy is what the compiler reported; where
 * it reported nothing, the heritage names of the text stand in, and the answer says that the list can be incomplete.
 */
import { symbolKey } from '../../facts/index.ts';
import type { DegradedCode, FileFacts, RefSite, SymbolIdentity } from '../../facts/index.ts';
import type { RefRecord, SymbolRecord } from '../../fact-store/index.ts';
import { breathe, weakestTier } from '../../query/index.ts';
import type { BackEndList, BackEndQuestion, MapItem } from '../types.ts';
import { asked } from './asked.ts';
import type { Answering } from './asked.ts';
import { recordOf, seen } from './reads.ts';
import type { Reads } from './reads.ts';

/** The most definitions of one name that a site is looked up in. */
const CANDIDATES = 20;
/** The most members of one class or interface that are asked for the members that override them. */
const MEMBERS = 50;
/** The kinds of definition that are called. */
export const CALLED: ReadonlySet<string> = new Set(['function', 'method']);
/** The codes of a relation read that say that the compiler did not answer. */
const NO_COMPILER: ReadonlySet<DegradedCode> = new Set(['resolver_failed', 'resolver_timeout', 'precise_unavailable', 'memory_budget', 'needs_approval']);

/** A definition that a site refers to, with the reference that says so. */
interface Match {
  readonly record: SymbolRecord;
  readonly ref: RefRecord;
}

/**
 * The definitions that one site of a file refers to, the best first. A site is stored under its own name, so the name it
 * was imported as is tried too. Each definition's references are read once for one question.
 */
function siteReader(answering: Answering, reads: Reads) {
  const { reader, config } = answering;
  const references = new Map<string, readonly RefRecord[]>();
  return async (file: string, facts: FileFacts, site: RefSite): Promise<readonly Match[]> => {
    const imported = facts.imports
      .flatMap((statement) => statement.bindings ?? [])
      .filter((binding) => binding.local === site.name && binding.imported !== 'default' && binding.imported !== '*')
      .map((binding) => binding.imported);
    const matches: Match[] = [];
    for (const name of new Set([site.name, ...imported])) {
      const named = await reader.find(name, { mode: 'exact', limit: CANDIDATES });
      reads.add(named);
      for (const record of named.data) {
        let refs = references.get(record.debug);
        if (refs === undefined) {
          const read = await reader.refs(record.identity, { timeoutMs: config.resolveTimeoutMs });
          reads.add(read);
          refs = read.data;
          references.set(record.debug, refs);
        }
        const ref = refs.find(
          (each) => each.source_path === file && each.span.startLine === site.span.startLine && each.span.startColumn === site.span.startColumn,
        );
        if (ref !== undefined) matches.push({ record, ref });
      }
    }
    const rank = ({ ref }: Match): number => (ref.tier === 'precise' ? 0 : ref.confidence === 'EXTRACTED' ? 1 : 2);
    return matches.sort((a, b) => rank(a) - rank(b));
  };
}

/** Where a definition stands among the symbols of its file, which is how a site names what it is inside of. */
const indexIn = (facts: FileFacts, record: SymbolRecord): number =>
  facts.symbols.findIndex((symbol) => symbol.span.startLine === record.span.startLine && symbol.span.startColumn === record.span.startColumn);

type Found = Pick<MapItem, 'tier' | 'confidence' | 'handle' | 'use' | 'relation' | 'direction' | 'at' | 'candidates'>;

const definitionItem = (record: SymbolRecord, found: Found): MapItem => ({
  name: record.identity.qualifiedName,
  identity: record.identity,
  kind: record.identity.kind,
  path: record.source_path,
  span: record.span,
  ...found,
});

/** A name that no definition is known for stands where it is written. */
const nameItem = (file: string, site: RefSite, found: Omit<Found, 'tier' | 'confidence'>): MapItem => ({
  name: site.name,
  identity: null,
  kind: 'unknown',
  path: file,
  span: site.span,
  tier: 'grammar',
  confidence: 'INFERRED',
  ...found,
});

/**
 * What a function calls: each call inside it once, in the order of the first one. A call inside a function that is
 * defined in it belongs to that function.
 */
export async function callees(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const reads = seen();
  const found = await asked(answering, question, reads);
  const matchesOf = siteReader(answering, reads);
  const items = new Map<string, MapItem>();
  let capped = found.capped;
  for (const record of found.records) {
    const read = await answering.reader.fileFacts(record.source_path);
    reads.add(read);
    const facts = read.data;
    if (facts === null) continue;
    const within = indexIn(facts, record);
    for (const site of facts.refSites) {
      if (site.enclosing !== within || (site.kind !== 'call' && site.kind !== 'new' && site.kind !== 'member')) continue;
      await breathe();
      if (question.signal?.aborted === true) {
        capped = true;
        break;
      }
      const matches = await matchesOf(record.source_path, facts, site);
      const best = matches[0];
      // A member that is no function and no method is read, not called.
      if (site.kind === 'member' && best !== undefined && !CALLED.has(best.record.identity.kind)) continue;
      const key = best === undefined ? `n:${site.name}` : `s:${symbolKey(best.record.identity)}`;
      if (items.has(key)) continue;
      const call = { use: site.kind, at: { path: record.source_path, span: site.span } };
      items.set(
        key,
        best === undefined
          ? nameItem(record.source_path, site, call)
          : definitionItem(best.record, {
              ...call,
              tier: weakestTier([best.ref.tier]),
              confidence: best.ref.confidence,
              handle: best.ref.debug,
              ...(matches.length > 1 ? { candidates: matches.length } : {}),
            }),
      );
    }
  }
  return { targets: found.targets, items: [...items.values()], capped, ...reads.get() };
}

type Direction = 'supertype' | 'subtype';

/** The hierarchy of one question: each type or member once in each direction. */
class Hierarchy {
  readonly items = new Map<string, MapItem>();
  capped = false;
  missing = false;

  add(direction: Direction, item: MapItem): void {
    const key = `${direction}\u0000${item.identity === null ? `n:${item.name}` : symbolKey(item.identity)}`;
    if (!this.items.has(key)) this.items.set(key, item);
  }

  has(direction: Direction, identity: SymbolIdentity): boolean {
    return this.items.has(`${direction}\u0000${symbolKey(identity)}`);
  }
}

/** What the compiler reported about one definition. */
async function relationsOf(answering: Answering, record: SymbolRecord, only: 'in' | 'both', into: Hierarchy, reads: Reads): Promise<void> {
  const { reader, config } = answering;
  const limit = config.maxLimit;
  const read = await reader.relations(record.identity, { direction: only, limit, timeoutMs: config.resolveTimeoutMs });
  reads.add(read);
  if ((read.degraded ?? []).some((code) => NO_COMPILER.has(code))) into.missing = true;
  if (read.data.length >= limit) into.capped = true;
  const own = symbolKey(record.identity);
  for (const relation of read.data) {
    await breathe();
    // With a class the store also gives the overrides by its members, which are above it: only `to` tells the side.
    const direction: Direction = symbolKey(relation.to) === own ? 'subtype' : 'supertype';
    const other = await reader.symbol(direction === 'supertype' ? relation.to : relation.from);
    reads.add(other);
    if (other.data === null) continue;
    into.add(
      direction,
      definitionItem(other.data, {
        direction,
        relation: relation.relation,
        tier: 'precise',
        confidence: relation.confidence,
        handle: relation.debug,
      }),
    );
  }
}

/** The members of a subtype that override a member of this class or interface. */
async function overriding(answering: Answering, record: SymbolRecord, facts: FileFacts, into: Hierarchy, question: BackEndQuestion, reads: Reads): Promise<void> {
  const within = indexIn(facts, record);
  const members = facts.symbols.filter((symbol) => symbol.parent === within && (symbol.kind === 'method' || symbol.kind === 'property'));
  if (members.length > MEMBERS) into.capped = true;
  for (const member of members.slice(0, MEMBERS)) {
    await breathe();
    if (question.signal?.aborted === true) {
      into.capped = true;
      return;
    }
    const stored = await recordOf(answering.reader, record.source_path, member, reads);
    // A name with more definitions than one read gives can leave the member out.
    if (stored === undefined) into.capped = true;
    else await relationsOf(answering, stored, 'in', into, reads);
  }
}

/** The heritage names of the text, for what the compiler did not report: above a type, and below it. */
async function heritage(answering: Answering, record: SymbolRecord, facts: FileFacts, into: Hierarchy, reads: Reads): Promise<void> {
  const { reader, config } = answering;
  const matchesOf = siteReader(answering, reads);
  const file = record.source_path;
  const within = indexIn(facts, record);
  const relationTo = (above: string, below: string): 'extends' | 'implements' => (above === 'interface' && below === 'class' ? 'implements' : 'extends');

  for (const site of facts.refSites) {
    if (site.enclosing !== within || site.kind !== 'heritage') continue;
    await breathe();
    const best = (await matchesOf(file, facts, site))[0];
    if (best === undefined) {
      // Not of this repository. A class can extend or implement it, so only an interface says which.
      const relation = record.identity.kind === 'interface' ? { relation: 'extends' as const } : {};
      if (![...into.items.values()].some((item) => item.direction === 'supertype' && item.name === site.name)) {
        into.add('supertype', nameItem(file, site, { direction: 'supertype', ...relation }));
      }
      continue;
    }
    if (into.has('supertype', best.record.identity)) continue;
    into.missing = true;
    into.add(
      'supertype',
      definitionItem(best.record, {
        direction: 'supertype',
        relation: relationTo(best.record.identity.kind, record.identity.kind),
        tier: weakestTier([best.ref.tier]),
        confidence: best.ref.confidence,
        handle: best.ref.debug,
      }),
    );
  }

  const refs = await reader.refs(record.identity, { timeoutMs: config.resolveTimeoutMs });
  reads.add(refs);
  for (const ref of refs.data) {
    await breathe();
    const below = ref.kind === 'heritage' ? (ref.enclosing ?? null) : null;
    if (below === null || into.has('subtype', below)) continue;
    const symbol = await reader.symbol(below);
    reads.add(symbol);
    if (symbol.data === null) continue;
    into.missing = true;
    into.add(
      'subtype',
      definitionItem(symbol.data, {
        direction: 'subtype',
        relation: relationTo(record.identity.kind, below.kind),
        tier: weakestTier([ref.tier]),
        confidence: ref.confidence,
        handle: ref.debug,
      }),
    );
  }
}

export async function hierarchy(answering: Answering, question: BackEndQuestion): Promise<BackEndList> {
  const reads = seen();
  const found = await asked(answering, question, reads);
  const into = new Hierarchy();
  for (const record of found.records) {
    await breathe();
    await relationsOf(answering, record, 'both', into, reads);
    const { kind } = record.identity;
    if (kind !== 'class' && kind !== 'interface') continue;
    const read = await answering.reader.fileFacts(record.source_path);
    reads.add(read);
    if (read.data === null) continue;
    await overriding(answering, record, read.data, into, question, reads);
    await heritage(answering, record, read.data, into, reads);
  }
  const items = [...into.items.values()];
  // Only the compiler says which member overrides which, so a member without one compiler fact can have more.
  const member = found.records.some((record) => record.identity.kind === 'method' || record.identity.kind === 'property');
  const missing = into.missing || (member && items.every((item) => item.tier !== 'precise'));
  return {
    targets: found.targets,
    items,
    capped: found.capped || into.capped,
    ...(missing ? { preciseMissing: true as const } : {}),
    ...reads.get(),
  };
}
