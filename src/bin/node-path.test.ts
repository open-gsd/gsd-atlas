/**
 * Which Node path `init` registers (D-26). Every case builds real folders and links, laid out like a package manager
 * that keeps each Node version in a folder of its own, and gives `stableNodePath` the version and the folders that do
 * not last, so nothing depends on the Node or the temporary folder of this machine.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { makeTempDir, realPath } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import { stableNodePath } from './node-path.ts';

const VERSION = '26.13.1';

const temps: TempDir[] = [];
afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup();
});

interface World {
  readonly base: string;
  /** The running Node, in the folder of its version. */
  readonly node: string;
  /** The absolute path of `relative` under the temporary directory. */
  at(relative: string): string;
  folder(relative: string): string;
  /** A link at `relative` to `target`, its parent folders made. */
  link(relative: string, target: string): string;
  /** A folder at `relative` whose `node` is a link to `target` (the running Node by default). Returns the folder. */
  bin(relative: string, target?: string): string;
  resolve(entries: readonly string[], options?: Partial<Parameters<typeof stableNodePath>[0]> & { readonly variables?: Record<string, string> }): string;
}

function world(): World {
  const temp = makeTempDir();
  temps.push(temp);
  const base = realPath(temp.path);
  const at = (relative: string): string => path.join(base, relative);
  const folder = (relative: string): string => {
    fs.mkdirSync(at(relative), { recursive: true });
    return at(relative);
  };
  const link = (relative: string, target: string): string => {
    folder(path.dirname(relative));
    fs.symlinkSync(target, at(relative));
    return at(relative);
  };
  folder('cellar/26.13.1_4/bin');
  const node = at('cellar/26.13.1_4/bin/node');
  fs.writeFileSync(node, 'node\n');
  folder('work');
  return {
    base,
    node,
    at,
    folder,
    link,
    bin(relative, target = node) {
      link(path.join(relative, 'node'), target);
      return at(relative);
    },
    resolve(entries, options = {}) {
      const { variables, ...rest } = options;
      return stableNodePath({
        execPath: node,
        version: VERSION,
        platform: process.platform,
        env: { PATH: entries.join(path.delimiter), ...variables },
        cwd: at('work'),
        temporary: [],
        ...rest,
      });
    },
  };
}

describe('stableNodePath', { skip: process.platform === 'win32' }, () => {
  it('takes the link in a PATH folder that leads to the running Node', () => {
    const w = world();
    const bin = w.bin('prefix/bin');
    assert.equal(w.resolve([bin]), path.join(bin, 'node'));
  });

  it('takes a keg-only layout, where the folder is a link to the versioned one', () => {
    const w = world();
    w.link('opt/node@24', w.at('cellar/26.13.1_4'));
    assert.equal(w.resolve([w.at('opt/node@24/bin')]), w.at('opt/node@24/bin/node'));
  });

  it('takes the first of two entries that qualify, in the order of PATH', () => {
    const w = world();
    const one = w.bin('one/bin');
    const two = w.bin('two/bin');
    assert.equal(w.resolve([one, two]), path.join(one, 'node'));
    assert.equal(w.resolve([two, one]), path.join(two, 'node'));
  });

  it('passes over entries that do not qualify and takes the next that does', () => {
    const w = world();
    const good = w.bin('prefix/bin');
    const file = w.at('a-file');
    fs.writeFileSync(file, '');
    assert.equal(w.resolve(['', 'bin', w.folder('empty/bin'), file, w.at('missing'), good]), path.join(good, 'node'));
  });

  it('takes a second name of the same file, whatever it is called', () => {
    const w = world();
    fs.linkSync(w.node, path.join(w.folder('hard/bin'), 'node'));
    assert.equal(w.resolve([w.at('hard/bin')]), w.at('hard/bin/node'));
  });

  it('keeps execPath when PATH is missing, empty or made of empty entries', () => {
    const w = world();
    // An empty entry means the working directory to a shell; a good link there is still not taken.
    fs.symlinkSync(w.node, w.at('work/node'));
    assert.equal(w.resolve([], { env: {} }), w.node);
    assert.equal(w.resolve([]), w.node);
    assert.equal(w.resolve(['', '']), w.node);
  });

  it('keeps execPath for a relative entry, even one that leads to a good link', () => {
    const w = world();
    const bin = w.bin('prefix/bin');
    const relative = path.relative(process.cwd(), bin);
    assert.ok(fs.existsSync(path.join(relative, 'node')), 'the relative entry would resolve');
    assert.equal(w.resolve([relative]), w.node);
  });

  it('keeps execPath for an entry whose node is another file, also one with the same bytes', () => {
    const w = world();
    fs.writeFileSync(path.join(w.folder('other/bin'), 'node'), 'node\n');
    assert.equal(w.resolve([w.at('other/bin')]), w.node);
  });

  it('keeps execPath for an entry whose link is broken', () => {
    const w = world();
    assert.equal(w.resolve([w.bin('broken/bin', w.at('gone/node'))]), w.node);
  });

  it('keeps execPath for an entry whose path names the version', () => {
    const w = world();
    assert.equal(w.resolve([path.dirname(w.node)]), w.node);
    assert.equal(w.resolve([w.bin(`installs/${VERSION}/bin`)]), w.node);
  });

  it('keeps execPath for an entry below FNM_MULTISHELL_PATH, and still takes the fnm alias beside it', () => {
    const w = world();
    const installation = path.dirname(w.bin('installation/bin'));
    const shell = w.link('state/shell-1', installation);
    const alias = w.link('aliases/default', installation);
    const variables = { FNM_MULTISHELL_PATH: shell };
    assert.equal(w.resolve([path.join(shell, 'bin')], { variables }), w.node);
    assert.equal(w.resolve([w.link('via-shell', path.join(shell, 'bin'))], { variables }), w.node);
    assert.equal(w.resolve([path.join(alias, 'bin')], { variables }), path.join(alias, 'bin', 'node'));
  });

  it('keeps execPath for an entry with a fnm_multishells segment', () => {
    const w = world();
    assert.equal(w.resolve([w.bin('fnm_multishells/123_456/bin')]), w.node);
  });

  it('keeps execPath for an entry below a temporary folder, however either side is spelled', () => {
    const w = world();
    const inTemp = w.bin('temp/session/bin');
    const temporary = [w.at('temp')];
    assert.equal(w.resolve([inTemp], { temporary }), w.node);
    assert.equal(w.resolve([inTemp], { temporary: [w.link('temp-link', w.at('temp'))] }), w.node);
    assert.equal(w.resolve([w.link('into-temp', inTemp)], { temporary }), w.node);
    // A link that lies in a temporary folder is gone with it, wherever it leads.
    assert.equal(w.resolve([w.link('temp/out', w.bin('prefix/bin'))], { temporary }), w.node);
  });

  it('keeps execPath for an entry with a node_modules segment', () => {
    const w = world();
    const bin = w.bin('project/node_modules/.bin');
    assert.equal(w.resolve([bin]), w.node);
    assert.equal(w.resolve([w.link('tools', bin)]), w.node);
  });

  it('keeps execPath for an entry inside the repository around cwd, also through a link', () => {
    const w = world();
    w.folder('repo/.git');
    const cwd = w.folder('repo/src');
    const inside = w.bin('repo/tools/bin');
    assert.equal(w.resolve([inside], { cwd }), w.node);
    assert.equal(w.resolve([w.link('outside', inside)], { cwd }), w.node);
    assert.equal(w.resolve([inside], { cwd: w.link('to-repo', w.at('repo')) }), w.node);
    // A linked worktree has a `.git` file.
    w.folder('tree/bin');
    fs.writeFileSync(w.at('tree/.git'), 'gitdir: elsewhere\n');
    assert.equal(w.resolve([w.bin('tree/bin')], { cwd: w.at('tree') }), w.node);
  });

  it('keeps execPath for a node link that leads on through the repository, which could point it elsewhere', () => {
    const w = world();
    w.folder('repo/.git');
    const step = w.link('repo/node', w.node);
    assert.equal(w.resolve([w.bin('prefix/bin', step)], { cwd: w.at('repo') }), w.node);
  });

  it('returns execPath without looking at PATH on Windows and when execPath names no version', () => {
    const w = world();
    const bin = w.bin('prefix/bin');
    const env = {
      get PATH(): string {
        return assert.fail('PATH is not read');
      },
    };
    assert.equal(w.resolve([bin], { platform: 'win32', env }), w.node);
    assert.equal(w.resolve([bin], { version: '99.0.0', env }), w.node);
  });

  it('returns execPath when the running Node cannot be read', () => {
    const w = world();
    const bin = w.bin('prefix/bin');
    const gone = w.at(`cellar/${VERSION}/gone/node`);
    assert.equal(w.resolve([bin], { execPath: gone }), gone);
  });
});
