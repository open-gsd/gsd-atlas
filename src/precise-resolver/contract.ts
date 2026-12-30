import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import type { OverlaySnapshot, RefSiteKey, ResolutionContext, ResolvedEdge, ResolvedRelation, SymbolIdentity, SymbolLookup } from '../facts/index.ts';
import type { PreciseResolver } from './index.ts';

/**
 * What the contract needs from an adapter, so it can run against the PreciseResolver interface
 * alone: TS 6.x, TS 7.x, SCIP and IndexStoreDB adapters each build a subject over a small fixture.
 */
export interface PreciseResolverSubject {
  readonly resolver: PreciseResolver;
  readonly overlay: OverlaySnapshot;
  readonly context: ResolutionContext;
  /** Two or more distinct sites the resolver can bind, each to at least one edge. */
  readonly resolvable: readonly RefSiteKey[];
  /** A site the resolver has no edge for. */
  readonly unresolvable: RefSiteKey;
  /** How many times the resolver's cleanup has run for this subject. */
  closeCount(): number;
  /** Ends what the subject started, after each case. */
  dispose?(): Promise<void>;
  /** Writes `changes` (null removes a file) and gives the overlay and context of the result; for the update cases. */
  change?(changes: Readonly<Record<string, string | null>>): { readonly overlay: OverlaySnapshot; readonly context: ResolutionContext };
}

/** One relation a resolver reports, each end written `path#qualifiedName`. */
export type RelationRow = readonly [from: string, relation: ResolvedRelation['relation'], to: string];

/** The relations of some files of the subject's project, for an adapter that has `relations`. */
export interface RelationCase {
  readonly title: string;
  /** The files to ask about. */
  readonly files: readonly string[];
  /** Every relation of the declarations in `files`, in any order. */
  readonly rows: readonly RelationRow[];
}

/** One site asked before and after files change, on the same resolver. */
export interface UpdateCase {
  readonly title: string;
  readonly site: RefSiteKey;
  readonly changes: Readonly<Record<string, string | null>>;
  /** The paths of the site's targets before and after the change. */
  readonly before: readonly string[];
  readonly after: readonly string[];
}

/** The cases that need a fixture of their own: they run for an adapter whose subject has them. */
export interface PreciseResolverCases {
  readonly relations?: readonly RelationCase[];
  readonly updates?: readonly UpdateCase[];
}

/**
 * Behaviour every PreciseResolver must show. Test code: it is imported only by
 * precise-resolver.test.ts (and any adapter added inside src/precise-resolver, by relative
 * import) and never re-exported from index.ts. An adapter in another module needs a deliberate,
 * dated lint exception, because the module boundaries forbid a cross-module contract import.
 * `make` must return a fresh subject (close count 0) on every call.
 */
export function definePreciseResolverContract(label: string, make: () => PreciseResolverSubject, cases: PreciseResolverCases = {}): void {
  async function collect(
    subject: PreciseResolverSubject,
    sites: readonly RefSiteKey[],
  ): Promise<ResolvedEdge[]> {
    const edges: ResolvedEdge[] = [];
    for await (const edge of subject.resolver.resolve(subject.overlay, subject.context, sites)) {
      edges.push(edge);
    }
    return edges;
  }

  const key = (site: RefSiteKey): string => JSON.stringify([site.path, site.span, site.name]);

  const end = (identity: SymbolIdentity): string => `${identity.path}#${identity.qualifiedName}`;
  const rowsOf = (relations: readonly ResolvedRelation[]): string[] => relations.map((item) => `${end(item.from)} ${item.relation} ${end(item.to)}`);

  async function relationsOf(subject: PreciseResolverSubject, files: readonly string[]): Promise<ResolvedRelation[]> {
    assert.ok(subject.resolver.relations !== undefined, 'the resolver has no relations');
    const out: ResolvedRelation[] = [];
    for await (const item of subject.resolver.relations(subject.overlay, subject.context, files)) out.push(item);
    return out;
  }

  describe(`PreciseResolver contract: ${label}`, () => {
    const made: PreciseResolverSubject[] = [];
    const fresh = (): PreciseResolverSubject => {
      const subject = make();
      made.push(subject);
      return subject;
    };
    afterEach(async () => {
      for (const subject of made.splice(0)) await subject.dispose?.();
    });

    it('has a non-empty string id', () => {
      const { resolver } = fresh();
      assert.equal(typeof resolver.id, 'string');
      assert.ok(resolver.id.length > 0);
    });

    it('yields only edges for requested sites', async () => {
      const subject = fresh();
      const [wanted, other] = subject.resolvable;
      assert.ok(wanted !== undefined && other !== undefined, 'the subject must offer two resolvable sites');
      const edges = await collect(subject, [wanted]);
      assert.ok(edges.length > 0, 'the requested site should resolve');
      for (const edge of edges) {
        assert.equal(key(edge.site), key(wanted));
        assert.notEqual(key(edge.site), key(other));
      }
    });

    it('yields nothing for a site it cannot resolve', async () => {
      const subject = fresh();
      assert.deepEqual(await collect(subject, [subject.unresolvable]), []);
    });

    it('yields edges in request order', async () => {
      const subject = fresh();
      const [first, second] = subject.resolvable;
      assert.ok(first !== undefined && second !== undefined);
      const forward = (await collect(fresh(), [first, second])).map((edge) => key(edge.site));
      const backward = (await collect(subject, [second, first])).map((edge) => key(edge.site));
      const groups = (keys: readonly string[]): string[] => keys.filter((k, i) => i === 0 || k !== keys[i - 1]);
      assert.deepEqual(groups(forward), [key(first), key(second)]);
      assert.deepEqual(groups(backward), [key(second), key(first)]);
    });

    it('gives every edge confidence EXTRACTED and its own id as the resolver', async () => {
      const subject = fresh();
      const edges = await collect(subject, subject.resolvable);
      assert.ok(edges.length > 0);
      for (const edge of edges) {
        assert.equal(edge.confidence, 'EXTRACTED');
        assert.equal(edge.resolver, subject.resolver.id);
      }
    });

    it('gives the same sequence for the same inputs twice', async () => {
      const subject = fresh();
      const first = await collect(subject, subject.resolvable);
      const second = await collect(subject, subject.resolvable);
      assert.deepEqual(second, first);
    });

    it('resolves the same edges with and without the optional symbols argument', async () => {
      const subject = fresh();
      const lookup: SymbolLookup = { find: async () => [], findIn: async () => [] };
      const without = await collect(subject, subject.resolvable);
      const withLookup: ResolvedEdge[] = [];
      for await (const edge of subject.resolver.resolve(subject.overlay, subject.context, subject.resolvable, lookup)) {
        withLookup.push(edge);
      }
      assert.ok(without.length > 0);
      assert.deepEqual(withLookup, without);
    });

    it('yields nothing for an empty request', async () => {
      const subject = fresh();
      assert.deepEqual(await collect(subject, []), []);
    });

    it('runs cleanup exactly once when the iteration finishes', async () => {
      const subject = fresh();
      assert.equal(subject.closeCount(), 0);
      await collect(subject, subject.resolvable);
      assert.equal(subject.closeCount(), 1);
    });

    it('runs cleanup exactly once when the consumer breaks out after the first edge', async () => {
      const subject = fresh();
      let seen = 0;
      for await (const _edge of subject.resolver.resolve(subject.overlay, subject.context, subject.resolvable)) {
        seen += 1;
        break;
      }
      assert.equal(seen, 1);
      assert.equal(subject.closeCount(), 1);
    });

    it('runs cleanup exactly once when the consumer throws mid-iteration', async () => {
      const subject = fresh();
      const boom = new Error('consumer failed');
      await assert.rejects(
        (async () => {
          for await (const _edge of subject.resolver.resolve(subject.overlay, subject.context, subject.resolvable)) {
            throw boom;
          }
        })(),
        (error: unknown) => error === boom,
      );
      assert.equal(subject.closeCount(), 1);
    });

    for (const example of cases.updates ?? []) {
      it(`update: ${example.title}`, async () => {
        const subject = fresh();
        assert.ok(subject.change !== undefined, 'the subject cannot change its files');
        const targets = async (overlay: OverlaySnapshot, context: ResolutionContext): Promise<string[]> => {
          const out: string[] = [];
          for await (const edge of subject.resolver.resolve(overlay, context, [example.site])) out.push(edge.target.path);
          return out;
        };
        assert.deepEqual(await targets(subject.overlay, subject.context), example.before);
        const next = subject.change(example.changes);
        assert.deepEqual(await targets(next.overlay, next.context), example.after);
      });
    }

    for (const example of cases.relations ?? []) {
      it(`relations: ${example.title}`, async () => {
        const subject = fresh();
        const relations = await relationsOf(subject, example.files);
        assert.deepEqual(rowsOf(relations).sort(), example.rows.map((row) => row.join(' ')).sort());
        for (const item of relations) assert.equal(item.resolver, subject.resolver.id);
        assert.equal(subject.closeCount(), 1);
      });
    }

    const [first] = cases.relations ?? [];
    if (first !== undefined) {
      it('gives the same relation sequence for the same files twice', async () => {
        const subject = fresh();
        const before = await relationsOf(subject, first.files);
        assert.ok(before.length > 0);
        assert.deepEqual(await relationsOf(subject, first.files), before);
      });

      it('yields no relation for an empty request', async () => {
        assert.deepEqual(await relationsOf(fresh(), []), []);
      });
    }
  });
}
