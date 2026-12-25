import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';

import { loadDriver } from '../src/sqlite/open.ts';
import { makeTempDir } from '../src/test-kit/index.ts';

// Real processes, so this is here: only src/command-runner may import child_process inside src.

/** A process that opens a database, and says when it found it held and how it ended. */
const OPENER = `
const [openUrl, file, timeoutMs] = process.argv.slice(1);
const { loadDriver, openDatabase } = await import(openUrl);
const real = await loadDriver('node:sqlite');
let said = false;
const driver = {
  name: real.name,
  open(at, options) {
    const db = real.open(at, options);
    return {
      ...db,
      pragma(name, value) {
        try {
          return db.pragma(name, value);
        } catch (error) {
          if (!said) console.log('held');
          said = true;
          throw error;
        }
      },
    };
  },
};
try {
  const db = await openDatabase(file, { driver, timeoutMs: Number(timeoutMs) });
  db.close();
  console.log('opened');
} catch (error) {
  console.log(error.code);
}
`;

/** Start an opener. `held` settles when it met the lock, and `said` with every line once it ended. */
function opener(file: string, timeoutMs: number): { readonly held: Promise<void>; readonly said: Promise<string[]> } {
  const openUrl = new URL('../src/sqlite/open.ts', import.meta.url).href;
  const args = ['--input-type=module', '--eval', OPENER, openUrl, file, String(timeoutMs)];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const { stdout } = child;
  let out = '';
  stdout.setEncoding('utf8');
  const held = new Promise<void>((resolve) => {
    stdout.on('data', (chunk: string) => {
      out += chunk;
      if (out.includes('\n')) resolve();
    });
  });
  const said = new Promise<string[]>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', () => resolve(out.trim().split('\n')));
  });
  return { held, said };
}

/** Hold the write lock of a new database, as the process that creates it does before it is in WAL mode. */
async function holding(file: string): Promise<{ release(): void }> {
  // With a busy timeout, as the openers have: COMMIT waits out one that is reading the file for a moment.
  const db = (await loadDriver('node:sqlite')).open(file, { readOnly: false, timeoutMs: 5000, bigints: 'number' });
  db.exec('BEGIN IMMEDIATE');
  db.exec('CREATE TABLE made (x TEXT)');
  return {
    release() {
      db.exec('COMMIT');
      db.close();
    },
  };
}

describe('openDatabase while other processes create the file', () => {
  it('waits for the one that holds a new file, and then opens', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const file = `${tmp.path}/new.db`;
    const lock = await holding(file);
    const openers = [opener(file, 5000), opener(file, 5000), opener(file, 5000)];
    await Promise.all(openers.map((each) => each.held));
    lock.release();
    for (const said of await Promise.all(openers.map((each) => each.said))) assert.deepEqual(said, ['held', 'opened']);
  });

  it('gives up as busy when the time is over', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const file = `${tmp.path}/new.db`;
    const lock = await holding(file);
    try {
      assert.deepEqual(await opener(file, 50).said, ['held', 'busy']);
    } finally {
      lock.release();
    }
  });
});
