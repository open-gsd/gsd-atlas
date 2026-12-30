/**
 * What a compiler worker and the processes below it hold (plan 06-25). With TypeScript 7 the program is checked by a
 * native program that the compiler package starts inside the worker, and nearly all memory is there. The worker's own
 * sampler (sampler.ts) reads its own process alone, so the host reads both (ADR 4 amendment of 2026-12-29, proposed).
 *
 * - macOS: the process list, started through the Command Runner in its one exact form (`processListShape`).
 * - Linux: `PPid` and `VmRSS` from `/proc/<pid>/status`. Nothing is started.
 * - Windows and every other system: not measured. `measure` answers undefined, as it does when the list or `/proc` cannot
 *   be read.
 *
 * The worker and every process below it by parent id are taken. Of all that is read, only two sums are kept. Nothing here
 * ends a process.
 */
import { readFile, readdir } from 'node:fs/promises';
import { PROCESS_LIST_ID } from '../../command-runner/index.ts';
import type { CommandRunner } from '../../command-runner/index.ts';

/** How often the client reads while a question runs. One list of 1,600 processes took about 40 ms on macOS. */
export const NATIVE_SAMPLE_MS = 1000;

/** A list that takes longer than this is stopped, and the memory counts as not measured. */
const LIST_TIMEOUT_MS = 5000;

/** How many status files are read at once. */
const READ_AT_ONCE = 64;

export interface ProcessMemory {
  /** The worker's own resident size, in megabytes. */
  readonly workerMb: number;
  /** The resident size of every process below the worker, together. */
  readonly nativeMb: number;
}

export interface NativeMemory {
  /** What the worker `workerPid` and the processes below it hold, or undefined when that cannot be read. Never rejects. */
  measure(workerPid: number): Promise<ProcessMemory | undefined>;
}

export interface NativeMemoryDeps {
  readonly runner: CommandRunner;
  readonly platform: NodeJS.Platform;
  /** Reads a status file of `/proc`. Default: the file system; a test injects it. */
  readonly readFile?: (file: string) => Promise<string>;
  /** Lists `/proc`. Default: the file system; a test injects it. */
  readonly readDir?: (dir: string) => Promise<readonly string[]>;
}

interface Process {
  readonly pid: number;
  readonly ppid: number;
  readonly kb: number;
}

/** The sums of `worker` and of everything below it, or undefined when `worker` is not among `processes`. */
function sumsOf(processes: readonly Process[], worker: number): ProcessMemory | undefined {
  const own = processes.find((each) => each.pid === worker);
  if (own === undefined) return undefined;
  const children = new Map<number, Process[]>();
  for (const each of processes) {
    const siblings = children.get(each.ppid);
    if (siblings === undefined) children.set(each.ppid, [each]);
    else siblings.push(each);
  }
  // A process is counted once, so a list that names a parent in a circle still ends.
  const counted = new Set<number>([worker]);
  const below = [...(children.get(worker) ?? [])];
  let kb = 0;
  for (let next = below.pop(); next !== undefined; next = below.pop()) {
    if (counted.has(next.pid)) continue;
    counted.add(next.pid);
    kb += next.kb;
    below.push(...(children.get(next.pid) ?? []));
  }
  return { workerMb: own.kb / 1024, nativeMb: kb / 1024 };
}

export function createNativeMemory(deps: NativeMemoryDeps): NativeMemory {
  const read = deps.readFile ?? ((file: string): Promise<string> => readFile(file, 'utf8'));
  const list = deps.readDir ?? ((dir: string): Promise<readonly string[]> => readdir(dir));

  async function fromList(): Promise<Process[] | undefined> {
    const result = await deps.runner.run({ executable: '/bin/ps', args: ['-A', '-o', 'pid=,ppid=,rss='], builtinId: PROCESS_LIST_ID, timeoutMs: LIST_TIMEOUT_MS });
    // A denied, failed or cut list says nothing: a missing row would make the sum too small.
    if (!result.ok || result.truncated) return undefined;
    return new TextDecoder()
      .decode(result.stdout)
      .split('\n')
      .flatMap((line) => {
        const match = /^\s*([0-9]+)\s+([0-9]+)\s+([0-9]+)\s*$/.exec(line);
        return match === null ? [] : [{ pid: Number(match[1]), ppid: Number(match[2]), kb: Number(match[3]) }];
      });
  }

  async function statusOf(name: string): Promise<Process | undefined> {
    try {
      const text = await read(`/proc/${name}/status`);
      const parent = /^PPid:\s*([0-9]+)/m.exec(text);
      if (parent === null) return undefined;
      // A process without a size of its own (a kernel thread, a process that is ending) holds nothing.
      const size = /^VmRSS:\s*([0-9]+) kB/m.exec(text);
      return { pid: Number(name), ppid: Number(parent[1]), kb: Number(size?.[1] ?? 0) };
    } catch {
      // The process ended between the listing and the read.
      return undefined;
    }
  }

  async function fromProc(): Promise<Process[]> {
    const names = (await list('/proc')).filter((name) => /^[0-9]+$/.test(name));
    const processes: Process[] = [];
    for (let at = 0; at < names.length; at += READ_AT_ONCE) {
      for (const each of await Promise.all(names.slice(at, at + READ_AT_ONCE).map(statusOf))) if (each !== undefined) processes.push(each);
    }
    return processes;
  }

  return {
    async measure(workerPid) {
      try {
        const processes = deps.platform === 'darwin' ? await fromList() : deps.platform === 'linux' ? await fromProc() : undefined;
        return processes === undefined ? undefined : sumsOf(processes, workerPid);
      } catch {
        return undefined;
      }
    },
  };
}
