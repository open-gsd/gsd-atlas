import type { Catalog } from '../../fact-store/index.ts';
import type { FactsPort, Family } from './index.ts';

export const TYPESCRIPT_FAMILY: Family = {
  id: 'atlas/deprecated-api',
  platforms: ['node'],
  unchecked: () => null,
  decide: () => 'pass',
};

export function withTypeFacts(facts: FactsPort, _catalog: Pick<Catalog, 'sdks' | 'symbol'>, _sdks: readonly string[]): FactsPort {
  return facts;
}
