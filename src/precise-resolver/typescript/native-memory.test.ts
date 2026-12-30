/**
 * What the host reads of a compiler worker and the processes below it (plan 06-25). The process list and `/proc` are
 * stand-ins here, so the cases are the same on every system; the real TypeScript 7 is measured in memory.test.ts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRecordingRunner, processListShape } from '../../command-runner/index.ts';
import type { RecordingRunner, ScriptedResult } from '../../command-runner/index.ts';
import { createNativeMemory } from './native-memory.ts';

const MB_IN_KB = 1024;

/** A runner whose process list answers `result`. It applies the real permission rule with the real shape. */
function listRunner(result: ScriptedResult): RecordingRunner {
  return createRecordingRunner({ builtinShapes: [processListShape()], respond: () => result });
}

/** One line of the list, padded as `ps` pads its columns. */
const row = (pid: number, ppid: number, mb: number): string => `${String(pid).padStart(7)} ${String(ppid).padStart(5)} ${String(mb * MB_IN_KB).padStart(8)}`;

const LIST = [row(1, 0, 20), row(100, 1, 100), row(101, 100, 300), row(102, 101, 50), row(200, 1, 4000), ''].join('\n');

const status = (ppid: number, mb: number | undefined): string =>
  ['Name:\tx', `PPid:\t${String(ppid)}`, ...(mb === undefined ? [] : [`VmRSS:\t  ${String(mb * MB_IN_KB)} kB`]), 'Threads:\t1', ''].join('\n');

/** `/proc` holding the statuses of `files`; a pid not in it is one that ended between the listing and the read. */
function proc(files: Readonly<Record<string, string>>, listed: readonly string[] = [...Object.keys(files), 'self', 'cpuinfo']) {
  const read: string[] = [];
  return {
    read,
    readDir: async (dir: string): Promise<readonly string[]> => {
      assert.equal(dir, '/proc');
      return listed;
    },
    readFile: async (file: string): Promise<string> => {
      read.push(file);
      const pid = /^\/proc\/([0-9]+)\/status$/.exec(file)?.[1];
      const text = pid === undefined ? undefined : files[pid];
      if (text === undefined) throw new Error('ENOENT');
      return text;
    },
  };
}

const PROC = { '1': status(0, 20), '100': status(1, 100), '101': status(100, 300), '102': status(101, 50), '200': status(1, 4000), '2': status(0, undefined) };

describe('the memory of a worker and the processes below it', () => {
  it('a process list with a worker, its child, a child of the child and an unrelated process gives the sum of the first three', async () => {
    const runner = listRunner({ stdout: LIST });
    const memory = createNativeMemory({ runner, platform: 'darwin' });
    assert.deepEqual(await memory.measure(100), { workerMb: 100, nativeMb: 350 });
    assert.equal(runner.starts.length, 1);
    assert.equal(runner.denials.length, 0);
  });

  it('on Linux the parent ids and sizes come from /proc, and nothing is started', async () => {
    const runner = listRunner({ stdout: LIST });
    const files = proc(PROC, [...Object.keys(PROC), '300', 'self', 'cpuinfo']);
    const memory = createNativeMemory({ runner, platform: 'linux', readDir: files.readDir, readFile: files.readFile });
    assert.deepEqual(await memory.measure(100), { workerMb: 100, nativeMb: 350 });
    assert.equal(runner.starts.length + runner.denials.length, 0);
    assert.equal(files.read.includes('/proc/self/status'), false, 'only numbered entries are processes');
  });

  it('memory that cannot be read is said to be not measured', async () => {
    const windows = listRunner({ stdout: LIST });
    assert.equal(await createNativeMemory({ runner: windows, platform: 'win32' }).measure(100), undefined);
    assert.equal(windows.starts.length + windows.denials.length, 0, 'Windows starts nothing');

    const refused = createRecordingRunner();
    assert.equal(await createNativeMemory({ runner: refused, platform: 'darwin' }).measure(100), undefined);
    assert.equal(refused.denials.length, 1);

    const unusable: Readonly<Record<string, ScriptedResult>> = {
      'a failed list': { exitCode: 1, stdout: LIST },
      'a list cut at its limit': { truncated: true, stdout: LIST },
      'a list without the worker': { stdout: row(1, 0, 20) },
      'text that is no list': { stdout: 'PID PPID RSS\nnothing here\n' },
    };
    for (const [name, result] of Object.entries(unusable)) {
      assert.equal(await createNativeMemory({ runner: listRunner(result), platform: 'darwin' }).measure(100), undefined, name);
    }

    const throwing = createRecordingRunner({
      builtinShapes: [processListShape()],
      respond: () => {
        throw new Error('the runner failed');
      },
    });
    assert.equal(await createNativeMemory({ runner: throwing, platform: 'darwin' }).measure(100), undefined);

    const unlisted = createNativeMemory({
      runner: createRecordingRunner(),
      platform: 'linux',
      readDir: async () => {
        throw new Error('EACCES');
      },
    });
    assert.equal(await unlisted.measure(100), undefined);

    const withoutWorker = proc({ '101': status(100, 300) });
    assert.equal(await createNativeMemory({ runner: createRecordingRunner(), platform: 'linux', ...withoutWorker }).measure(100), undefined);
  });
});
