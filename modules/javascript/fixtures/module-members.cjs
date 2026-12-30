// Fixture of the javascript module: the ways of using a name that a variable holding a module gives (MAP-19).
// Positions are 0-based line, 0-based UTF-16 column.
'use strict';

const limits = require('./limits');
const config = require('./config');

function reads(use) {
  use(limits.MAX, config?.port);
  limits.MAX = 1;
  use('café 😀', limits.MIN);
  limits.clamp(2);
}

function destructured(use) {
  const { MIN, STEP: stride, BASE = 1, TOP: ceiling = 2 } = limits;
  use(MIN, stride, BASE, ceiling);
  const { nested } = config;
  use(nested.depth);
  const { deeper } = nested;
  use(deeper.none);
}

function others(use, box) {
  use(box.MAX);
  box.fill();
  const { MAX: own } = box;
  use(own);
}

let swapped = require('./swapped');
swapped = { LAST: 0 };
others(swapped.LAST);

module.exports = { reads, destructured };

// An import with a computed path is a site with no path.
function loads(name) {
  require(name);
  require('./' + name);
  require(`./locales/${name}`);
  return import(name);
}
