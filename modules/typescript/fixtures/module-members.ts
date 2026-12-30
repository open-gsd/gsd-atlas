// Fixture of the typescript module: the ways of using a name that a variable holding a module gives (MAP-19).
// Positions are 0-based line, 0-based UTF-16 column.
import * as limits from './limits';
const config = require('./config');
import legacy = require('./legacy');

declare function use(...values: unknown[]): void;

export function reads(): void {
  use(limits.MAX, config.port, legacy?.flag);
  limits.MAX = 1;
  use('café 😀', limits.MIN);
  limits.clamp(2);
}

export function destructured(): void {
  const { MIN, STEP: stride, BASE = 1, TOP: ceiling = 2 } = limits;
  use(MIN, stride, BASE, ceiling);
  const { nested } = config;
  use(nested.depth);
  const { deeper } = nested;
  use(deeper.none);
}

export function others(box: { MAX: number; fill(): void }): void {
  use(box.MAX);
  box.fill();
  const { MAX: own } = box;
  use(own);
}

let swapped = require('./swapped');
swapped = { LAST: 0 };
use(swapped.LAST);

// An import with a computed path is a site with no path.
export function loads(name: string): unknown {
  require(name);
  require('./' + name);
  require(`./locales/${name}`);
  return import(name);
}
