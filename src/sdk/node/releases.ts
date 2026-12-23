export const NODE_INDEX_PATH = '/dist/index.json';

export const apiPath = (version: string): string => `/docs/v${version}/api/all.json`;

export function newestPerLine(_index: unknown, _lines: Iterable<number>): ReadonlyMap<number, string> {
  return new Map();
}
