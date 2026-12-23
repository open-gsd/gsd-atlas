/** SDK ids and `lookup` over a catalog in memory. Every platform, module, name and text here is invented. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog, SdkRecord, SdkSymbolRow } from '../fact-store/index.ts';
import { lookup, parseSdkId, sdkId } from './index.ts';

const sdk = (platform: string, version: string, over: { build?: string; variant?: string; readAt?: string } = {}): SdkRecord => ({
  id: sdkId({ platform, version, ...over }),
  platform,
  version,
  build: over.build ?? null,
  variant: over.variant ?? null,
  sourceUrl: `https://widgets.invalid/${platform}.json`,
  readAt: over.readAt ?? '2026-01-02T03:04:05.000Z',
  etag: null,
  contentSha256: 'a'.repeat(64),
});

const row = (key: string, over: Partial<SdkSymbolRow> = {}): SdkSymbolRow => ({
  key,
  kind: 'method',
  declaration: 'widgets.frobnicate(gear)',
  stability: null,
  stabilityFrom: null,
  note: null,
  replacement: null,
  added: ['9.1.0', '8.4.0'],
  deprecated: [],
  removed: [],
  sourceUrl: 'https://widgets.invalid/widgets.html',
  privacyReason: null,
  ...over,
});

const FROBNICATE = 'node:widgets#frobnicate';

describe('SDK ids', () => {
  const cases = [
    [{ platform: 'node', version: '24.22.0' }, 'node:24.22.0'],
    [{ platform: 'typescript', version: '6.0.3' }, 'typescript:6.0.3'],
    [{ platform: 'types/node', version: '24.19.5' }, 'types/node:24.19.5'],
    [{ platform: 'widgetos', version: '9.1', build: '22a5' }, 'widgetos:9.1+22a5'],
    [{ platform: 'widgetos', version: '9.1', variant: 'beta' }, 'widgetos:9.1~beta'],
    [{ platform: 'widgetos', version: '9.1', build: '22a5', variant: 'beta' }, 'widgetos:9.1+22a5~beta'],
  ] as const;

  it('round-trip with and without build and variant', () => {
    for (const [parts, text] of cases) {
      assert.equal(sdkId(parts), text);
      assert.deepStrictEqual(parseSdkId(text), { build: null, variant: null, ...parts });
      const parsed = parseSdkId(text);
      assert.ok(parsed !== undefined);
      assert.equal(sdkId(parsed), text);
    }
  });

  it('refuse a part that holds a separator or nothing', () => {
    const sound = { platform: 'widgetos', version: '9.1', build: '22a5', variant: 'beta' };
    for (const part of ['platform', 'version', 'build', 'variant'] as const) {
      for (const bad of ['', '9+1', '9~1', '9:1']) {
        assert.throws(() => sdkId({ ...sound, [part]: bad }), RangeError, `${part} = ${JSON.stringify(bad)}`);
      }
    }
  });

  it('are not read from other text', () => {
    for (const text of ['', 'node', 'node:', ':24.1.0', 'node:24.1.0+', 'node:24.1.0~', 'node:24:1', 'node:24.1.0~a+b', 'node:24.1.0+a+b']) {
      assert.equal(parseSdkId(text), undefined, JSON.stringify(text));
    }
  });
});

describe('lookup', () => {
  let catalog: Catalog;
  const plain = sdk('node', '24.22.0');
  const beta = sdk('widgetos', '9.1.0', { variant: 'beta' });
  const release = sdk('widgetos', '9.1.0', { variant: 'release', readAt: '2026-02-03T00:00:00.000Z' });
  const bare = sdk('widgetos', '9.1.0');

  before(async () => {
    catalog = await openCatalog({ file: ':memory:' });
    catalog.replaceSdk(plain, [row(FROBNICATE, { deprecated: ['9.5.0'], removed: ['10.0.0'], replacement: 'node:widgets#turn' })]);
    catalog.replaceSdk(beta, [row(FROBNICATE, { declaration: 'in the beta' }), row('node:widgets#betaOnly', { privacyReason: 'INV1.2' })]);
    catalog.replaceSdk(release, [row(FROBNICATE, { declaration: 'in the release' })]);
  });
  after(() => catalog.close());

  it('gives the facts of a symbol with where and when they were read', () => {
    assert.deepStrictEqual(lookup(catalog, FROBNICATE, plain.id), {
      declaration: 'widgets.frobnicate(gear)',
      availability: [
        {
          platform: 'node',
          introduced: ['9.1.0', '8.4.0'],
          deprecated: ['9.5.0'],
          obsoleted: ['10.0.0'],
          renamed: null,
          replacement: 'node:widgets#turn',
        },
      ],
      privacy_reason: null,
      source: 'https://widgets.invalid/widgets.html',
      read_at: '2026-01-02T03:04:05.000Z',
    });
  });

  it('says the symbol is missing from an SDK it has', () => {
    assert.deepStrictEqual(lookup(catalog, 'node:widgets#nothing', plain.id), { missing: 'symbol' });
  });

  it('says the SDK is missing', () => {
    for (const id of ['node:22.1.0', 'gearos:1.0.0', bare.id, 'not an id', '']) {
      assert.deepStrictEqual(lookup(catalog, FROBNICATE, id), { missing: 'sdk' }, JSON.stringify(id));
    }
  });

  it('a variant never answers for another', () => {
    const declaration = (id: string): unknown => {
      const found = lookup(catalog, FROBNICATE, id);
      return 'missing' in found ? found : [found.declaration, found.read_at];
    };
    assert.deepStrictEqual(declaration(beta.id), ['in the beta', beta.readAt]);
    assert.deepStrictEqual(declaration(release.id), ['in the release', release.readAt]);
    assert.deepStrictEqual(declaration(bare.id), { missing: 'sdk' });
    assert.deepStrictEqual(lookup(catalog, 'node:widgets#betaOnly', release.id), { missing: 'symbol' });
  });

  it('passes a privacy reason category through', () => {
    const found = lookup(catalog, 'node:widgets#betaOnly', beta.id);
    assert.ok(!('missing' in found));
    assert.equal(found.privacy_reason, 'INV1.2');
  });
});
