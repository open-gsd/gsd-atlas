/**
 * The conformance suite of the catalog: one list of cases, registered once per SQLite driver by `catalog.test.ts`,
 * through the public Catalog interface only. This is test code and `index.ts` does not export it. Every module, name
 * and text here is invented.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import { makeTempDir } from '../../test-kit/index.ts';
import type { Catalog, MemoryLink, RuleFamilyRow, RuleRow, RuleScope, SdkRecord, SdkSymbolRow, SourceRow } from './types.ts';

export type OpenTestCatalog = (file: string) => Promise<Catalog>;

export const sdkRecord = (over: Partial<SdkRecord> = {}): SdkRecord => ({
  id: 'widgetos:9.1.0',
  platform: 'widgetos',
  version: '9.1.0',
  build: null,
  variant: null,
  sourceUrl: 'https://widgets.invalid/sdk.json',
  readAt: '2026-01-02T03:04:05.000Z',
  etag: '"one"',
  contentSha256: 'a'.repeat(64),
  ...over,
});

export const symbolRow = (over: Partial<SdkSymbolRow> = {}): SdkSymbolRow => ({
  key: 'node:widgets#frobnicate',
  kind: 'method',
  declaration: 'widgets.frobnicate(gear)',
  stability: '1.1',
  stabilityFrom: 'own',
  note: 'an invented note',
  replacement: 'node:widgets#turn',
  added: ['9.1.0', '8.4.0'],
  deprecated: ['9.5.0'],
  removed: [],
  sourceUrl: 'https://widgets.invalid/widgets.html',
  privacyReason: null,
  ...over,
});

const ruleRow = (scope: RuleScope, id: string, over: Partial<RuleRow> = {}): RuleRow => ({
  scope,
  id,
  class: 'authored',
  status: 'stable',
  check: { kind: 'banned_symbol', symbol: 'node:widgets#frobnicate' },
  approvedWay: { text: 'Turn the gear instead.', example: 'turn(gear)' },
  source: `okf/atlas/rules/${id}.md`,
  verifiedBy: 'a-person',
  verifiedAt: '2026-01-02T03:04:05.000Z',
  contentSha256: 'b'.repeat(64),
  stale: false,
  ...over,
});

const family = (id: string, over: Partial<RuleFamilyRow> = {}): RuleFamilyRow => ({
  id,
  title: 'An invented family',
  platforms: ['widgetos'],
  approvedWay: { text: 'Use the sturdy gear.' },
  class: 'exact_fact',
  ...over,
});

const link = (record: string, target: string, over: Partial<MemoryLink> = {}): MemoryLink => ({
  record,
  targetKind: 'symbol',
  target,
  link: 'explains',
  ...over,
});

const sourceRow = (over: Partial<SourceRow> = {}): SourceRow => ({
  url: 'https://widgets.invalid/sdk.json',
  etag: '"one"',
  readAt: '2026-01-02T03:04:05.000Z',
  sha256: 'c'.repeat(64),
  lastFailure: null,
  ...over,
});

/** `row` whose `field` throws when the catalog reads it, so that a write fails half way. */
function breakingAt<T extends object>(row: T, field: keyof T): T {
  return Object.defineProperty({ ...row }, field, {
    enumerable: true,
    get(): never {
      throw new Error('interrupted');
    },
  });
}

/** `row` that runs `during` when the catalog reads its `field`, which is inside the write. */
function watchingAt<T extends object>(row: T, field: keyof T, during: () => void): T {
  const value = row[field];
  return Object.defineProperty({ ...row }, field, {
    enumerable: true,
    get() {
      during();
      return value;
    },
  });
}

interface Fixture {
  readonly catalog: Catalog;
  /** A second connection to the same file, closed with the first. */
  second(): Promise<Catalog>;
  reopen(): Promise<Catalog>;
}

export function catalogContract(open: OpenTestCatalog): void {
  async function withCatalog(run: (fx: Fixture) => Promise<void> | void): Promise<void> {
    const tmp = makeTempDir();
    const file = path.join(tmp.path, 'catalog', 'catalog.db');
    const opened: Catalog[] = [];
    const another = async (): Promise<Catalog> => {
      const catalog = await open(file);
      opened.push(catalog);
      return catalog;
    };
    try {
      let current = await another();
      await run({
        get catalog() {
          return current;
        },
        second: another,
        reopen: async () => {
          current.close();
          current = await another();
          return current;
        },
      });
    } finally {
      for (const catalog of opened) catalog.close();
      tmp.cleanup();
    }
  }

  const SHARED_RULE = ruleRow('shared', 'no-frobnicate');
  const REPO_RULE = ruleRow('repo:one', 'no-turn', { check: null, approvedWay: null, verifiedBy: null, verifiedAt: null, status: 'draft' });

  /** Write something of every kind; the same calls each time. */
  function fill(catalog: Catalog): void {
    catalog.replaceSdk(sdkRecord(), [symbolRow(), symbolRow({ key: 'node:widgets', kind: 'module' })]);
    catalog.replaceRules('shared', [SHARED_RULE]);
    catalog.replaceRules('repo:one', [REPO_RULE]);
    catalog.putFamilies([family('widgets/experimental')]);
    catalog.putMemoryLinks('one', [link('record-1', 'node:widgets#frobnicate')]);
    catalog.putSource(sourceRow());
  }

  const everything = (catalog: Catalog) => ({
    sdks: catalog.sdks('widgetos'),
    symbols: ['node:widgets', 'node:widgets#frobnicate'].map((key) => catalog.symbol('widgetos:9.1.0', key)),
    modules: catalog.modules('widgetos'),
    rules: catalog.rules(['shared', 'repo:one']),
    families: catalog.families(),
    links: catalog.memoryLinks('one'),
    source: catalog.source(sourceRow().url),
  });

  const FILLED = {
    sdks: [sdkRecord()],
    symbols: [symbolRow({ key: 'node:widgets', kind: 'module' }), symbolRow()],
    modules: ['widgets'],
    rules: [SHARED_RULE, REPO_RULE],
    families: [family('widgets/experimental')],
    links: [link('record-1', 'node:widgets#frobnicate')],
    source: sourceRow(),
  };

  describe('SDK tables', () => {
    it('replaces and reads an SDK', async () => {
      await withCatalog(({ catalog }) => {
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        assert.deepStrictEqual(catalog.sdks('widgetos'), [sdkRecord()]);
        assert.deepStrictEqual(catalog.symbol('widgetos:9.1.0', 'node:widgets#frobnicate'), symbolRow());

        const newer = sdkRecord({ readAt: '2026-02-02T00:00:00.000Z', etag: null });
        catalog.replaceSdk(newer, [symbolRow({ key: 'node:widgets#turn', added: [] })]);
        assert.deepStrictEqual(catalog.sdks('widgetos'), [newer]);
        assert.equal(catalog.symbol('widgetos:9.1.0', 'node:widgets#frobnicate'), undefined);
        assert.deepStrictEqual(catalog.symbol('widgetos:9.1.0', 'node:widgets#turn')?.added, []);
      });
    });

    it('keeps two SDKs that differ only in build or variant apart', async () => {
      await withCatalog(({ catalog }) => {
        const plain = sdkRecord();
        const build = sdkRecord({ id: 'widgetos:9.1.0+22a', build: '22a' });
        const variant = sdkRecord({ id: 'widgetos:9.1.0~beta', variant: 'beta' });
        catalog.replaceSdk(plain, [symbolRow({ declaration: 'plain' })]);
        catalog.replaceSdk(build, [symbolRow({ declaration: 'build' })]);
        catalog.replaceSdk(variant, [symbolRow({ declaration: 'variant' })]);
        assert.deepStrictEqual(catalog.sdks('widgetos'), [plain, build, variant]);
        for (const [sdk, declaration] of [[plain, 'plain'], [build, 'build'], [variant, 'variant']] as const) {
          assert.equal(catalog.symbol(sdk.id, 'node:widgets#frobnicate')?.declaration, declaration);
        }
      });
    });

    it('gives one row per SDK of a platform for a key', async () => {
      await withCatalog(({ catalog }) => {
        const older = sdkRecord({ id: 'widgetos:8.0.0', version: '8.0.0' });
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        catalog.replaceSdk(older, [symbolRow({ key: 'node:widgets#turn' })]);
        catalog.replaceSdk(sdkRecord({ id: 'gearos:1.0.0', platform: 'gearos' }), [symbolRow()]);
        assert.deepStrictEqual(catalog.symbolAcross('widgetos', 'node:widgets#frobnicate'), [
          { sdk: older, symbol: undefined },
          { sdk: sdkRecord(), symbol: symbolRow() },
        ]);
        assert.deepStrictEqual(catalog.symbolAcross('nothing', 'node:widgets#frobnicate'), []);
      });
    });

    it('counts the symbols of one SDK', async () => {
      await withCatalog(({ catalog }) => {
        assert.equal(catalog.symbolCount('widgetos:9.1.0'), 0);
        catalog.replaceSdk(sdkRecord(), [symbolRow(), symbolRow({ key: 'node:widgets' }), symbolRow()]);
        catalog.replaceSdk(sdkRecord({ id: 'widgetos:8.0.0', version: '8.0.0' }), [symbolRow()]);
        assert.equal(catalog.symbolCount('widgetos:9.1.0'), 2);
        catalog.removeSdk('widgetos:9.1.0');
        assert.equal(catalog.symbolCount('widgetos:9.1.0'), 0);
      });
    });

    it('removes one SDK and leaves the others', async () => {
      await withCatalog(({ catalog }) => {
        const beta = sdkRecord({ id: 'widgetos:9.1.0~beta', variant: 'beta' });
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        catalog.replaceSdk(beta, [symbolRow()]);
        catalog.removeSdk('widgetos:9.1.0');
        assert.deepStrictEqual(catalog.sdks('widgetos'), [beta]);
        assert.equal(catalog.symbol('widgetos:9.1.0', 'node:widgets#frobnicate'), undefined);
        assert.deepStrictEqual(catalog.symbol(beta.id, 'node:widgets#frobnicate'), symbolRow());
        // Nothing of the removed SDK is left behind to show up under its id again.
        catalog.replaceSdk(sdkRecord(), []);
        assert.equal(catalog.symbol('widgetos:9.1.0', 'node:widgets#frobnicate'), undefined);
      });
    });
  });

  describe('rules', () => {
    it('replaces a scope of rules without touching another scope', async () => {
      await withCatalog(({ catalog }) => {
        catalog.replaceRules('shared', [SHARED_RULE]);
        catalog.replaceRules('repo:one', [REPO_RULE, ruleRow('repo:one', 'a-first')]);
        catalog.replaceRules('repo:two', [ruleRow('repo:two', 'other')]);
        assert.deepStrictEqual(catalog.rules(['repo:one', 'shared']), [ruleRow('repo:one', 'a-first'), REPO_RULE, SHARED_RULE]);

        catalog.replaceRules('repo:one', []);
        assert.deepStrictEqual(catalog.rules(['repo:one', 'shared', 'repo:two']), [SHARED_RULE, ruleRow('repo:two', 'other')]);
        assert.deepStrictEqual(catalog.rules(['builtin']), []);
        assert.deepStrictEqual(catalog.rules([]), []);
      });
    });

    it('keeps the first of an id given twice', async () => {
      await withCatalog(({ catalog }) => {
        catalog.replaceRules('shared', [SHARED_RULE, ruleRow('shared', SHARED_RULE.id, { source: 'elsewhere' })]);
        assert.deepStrictEqual(catalog.rules(['shared']), [SHARED_RULE]);
      });
    });

    it('refuses a row of another scope and writes nothing', async () => {
      await withCatalog(({ catalog }) => {
        catalog.replaceRules('repo:one', [REPO_RULE]);
        assert.throws(() => catalog.replaceRules('repo:one', [ruleRow('repo:one', 'mine'), ruleRow('repo:two', 'theirs')]), /scope/);
        assert.deepStrictEqual(catalog.rules(['repo:one', 'repo:two']), [REPO_RULE]);
      });
    });

    it('marks the rules of a scope stale and unmarks them', async () => {
      await withCatalog(({ catalog }) => {
        catalog.replaceRules('shared', [SHARED_RULE]);
        catalog.replaceRules('repo:one', [REPO_RULE]);
        catalog.markStale('shared', true);
        assert.deepStrictEqual(catalog.rules(['shared', 'repo:one']), [{ ...SHARED_RULE, stale: true }, REPO_RULE]);
        catalog.markStale('shared', false);
        assert.deepStrictEqual(catalog.rules(['shared', 'repo:one']), [SHARED_RULE, REPO_RULE]);
      });
    });

    it('keeps rule families', async () => {
      await withCatalog(({ catalog }) => {
        catalog.putFamilies([family('widgets/two'), family('widgets/one', { platforms: [], approvedWay: null })]);
        catalog.putFamilies([family('widgets/two', { title: 'Renamed' })]);
        assert.deepStrictEqual(catalog.families(), [
          family('widgets/one', { platforms: [], approvedWay: null }),
          family('widgets/two', { title: 'Renamed' }),
        ]);
      });
    });
  });

  describe('sources and memory links', () => {
    it('keeps a source validator and its last failure', async () => {
      await withCatalog(({ catalog }) => {
        assert.equal(catalog.source(sourceRow().url), undefined);
        catalog.putSource(sourceRow());
        assert.deepStrictEqual(catalog.source(sourceRow().url), sourceRow());
        const failed = sourceRow({ lastFailure: 'offline' });
        catalog.putSource(failed);
        assert.deepStrictEqual(catalog.source(failed.url), failed);
        const never = sourceRow({ url: 'https://widgets.invalid/never.json', etag: null, readAt: null, sha256: null, lastFailure: 'status' });
        catalog.putSource(never);
        assert.deepStrictEqual(catalog.source(never.url), never);
        assert.deepStrictEqual(catalog.source(failed.url), failed);
      });
    });

    it('keeps memory links per repository', async () => {
      await withCatalog(({ catalog }) => {
        catalog.putMemoryLinks('one', [link('record-2', 'src/gear.ts', { targetKind: 'file' }), link('record-1', 'node:widgets#turn')]);
        catalog.putMemoryLinks('two', [link('record-9', 'node:widgets#turn')]);
        catalog.putMemoryLinks('one', [link('record-1', 'node:widgets#turn', { link: 'corrects' })]);
        const first = link('record-1', 'node:widgets#turn', { link: 'corrects' });
        const second = link('record-2', 'src/gear.ts', { targetKind: 'file' });
        assert.deepStrictEqual(catalog.memoryLinks('one'), [first, second]);
        assert.deepStrictEqual(catalog.memoryLinks('one', 'src/gear.ts'), [second]);
        assert.deepStrictEqual(catalog.memoryLinks('two'), [link('record-9', 'node:widgets#turn')]);
        assert.deepStrictEqual(catalog.memoryLinks('three'), []);
      });
    });
  });

  describe('durability', () => {
    it('keeps the rows across close and reopen', async () => {
      await withCatalog(async (fx) => {
        fill(fx.catalog);
        const reopened = await fx.reopen();
        assert.deepStrictEqual(everything(reopened), FILLED);
      });
    });

    it('writing twice equals writing once', async () => {
      await withCatalog(({ catalog }) => {
        fill(catalog);
        const once = everything(catalog);
        fill(catalog);
        assert.deepStrictEqual(once, FILLED);
        assert.deepStrictEqual(everything(catalog), once);
      });
    });

    it('an interrupted write keeps the old rows', async () => {
      await withCatalog(({ catalog }) => {
        fill(catalog);
        const interrupted = [
          () => catalog.replaceSdk(sdkRecord({ etag: '"two"' }), [symbolRow({ key: 'node:widgets#new' }), breakingAt(symbolRow(), 'declaration')]),
          () => catalog.replaceRules('shared', [ruleRow('shared', 'new'), breakingAt(ruleRow('shared', 'broken'), 'source')]),
          () => catalog.putFamilies([family('widgets/new'), breakingAt(family('widgets/broken'), 'title')]),
          () => catalog.putMemoryLinks('one', [link('record-7', 'new'), breakingAt(link('record-8', 'broken'), 'link')]),
          () => catalog.putSource(breakingAt(sourceRow({ etag: '"two"' }), 'lastFailure')),
        ];
        for (const write of interrupted) assert.throws(write, /interrupted/);
        assert.deepStrictEqual(everything(catalog), FILLED);
        assert.equal(catalog.symbol('widgetos:9.1.0', 'node:widgets#new'), undefined);
        // The connection is still usable after a failed write.
        catalog.markStale('shared', true);
        assert.equal(catalog.rules(['shared'])[0]?.stale, true);
      });
    });

    it('a second connection reads the old rows until the commit', async () => {
      await withCatalog(async (fx) => {
        fill(fx.catalog);
        const reader = await fx.second();
        const seen: unknown[] = [];
        const next = sdkRecord({ etag: '"two"' });
        fx.catalog.replaceSdk(next, [watchingAt(symbolRow({ declaration: 'new' }), 'note', () => seen.push(everything(reader)))]);
        fx.catalog.replaceRules('shared', [watchingAt(ruleRow('shared', 'new'), 'source', () => seen.push(reader.rules(['shared'])))]);
        assert.deepStrictEqual(seen, [FILLED, [SHARED_RULE]]);
        assert.deepStrictEqual(reader.sdks('widgetos'), [next]);
        assert.equal(reader.symbol(next.id, 'node:widgets#frobnicate')?.declaration, 'new');
        assert.equal(reader.symbol(next.id, 'node:widgets'), undefined);
        assert.deepStrictEqual(reader.rules(['shared']), [ruleRow('shared', 'new')]);
      });
    });
  });
}
