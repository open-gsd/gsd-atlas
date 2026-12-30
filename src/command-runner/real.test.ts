/**
 * Behaviour only the real adapter can honour: timeouts and kill, output caps, batched stdin,
 * streaming, spawn errors, and the "no shell, no shim" prohibitions (FND-06). Every child is
 * `process.execPath` with an `-e` script so the tests are identical on every OS; none spawns npm,
 * npx, a .cmd file or a shell.
 */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { makeTempDir } from '../test-kit/index.ts';
import { compilerWorkerShape, hostLauncherShape } from './builtins.ts';
import { allowAll, createAsyncQueue, createRealRunner, launchDetached } from './index.ts';
import type { BuiltinShape, CommandResult, CommandSpec, CommandStream, DetachedSpawn } from './index.ts';
import { bufferedStdoutBytes, DEFAULT_RUN_TIMEOUT_MS } from './real.ts';

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const runner = createRealRunner({ decide: allowAll });

const node = (script: string, extra: Partial<CommandSpec> = {}): CommandSpec => ({
  executable: process.execPath,
  args: ['-e', script],
  ...extra,
});

/** Counts non-empty lines on stdin and prints the count. */
const COUNT_LINES =
  "let b='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>b+=d);process.stdin.on('end',()=>process.stdout.write(String(b.split('\\n').filter(Boolean).length)))";

const LINE = 'line of text\n';
const TEN_THOUSAND = LINE.repeat(10_000);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('a signal of the call', () => {
  /** A child that writes its pid to `file` and then waits. */
  const WAITS = 'require("node:fs").writeFileSync(process.env.PIDFILE, String(process.pid)); setTimeout(() => {}, 20000)';

  async function pidIn(file: string): Promise<number> {
    for (;;) {
      const written = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
      if (written > 0) return written;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('ends a running child at once, and the result says that it was stopped', async (t) => {
    const dir = makeTempDir();
    t.after(() => dir.cleanup());
    const file = path.join(dir.path, 'pid');
    const over = new AbortController();
    const running = runner.run(node(WAITS, { env: { PIDFILE: file }, timeoutMs: 15_000 }), { signal: over.signal });
    const pid = await pidIn(file);
    over.abort();
    const result = await running;
    assert.equal(result.stopped, true);
    assert.equal(result.ok, false);
    assert.equal(result.timedOut, false);
    assert.equal(result.diagnostics.some((d) => d.code === 'stopped'), true);
    assert.equal(alive(pid), false, 'the child is gone');
  });

  it('starts nothing when it is raised before', async (t) => {
    const dir = makeTempDir();
    t.after(() => dir.cleanup());
    const file = path.join(dir.path, 'pid');
    const over = new AbortController();
    over.abort();
    const result = await runner.run(node(WAITS, { env: { PIDFILE: file }, timeoutMs: 500 }), { signal: over.signal });
    assert.equal(result.stopped, true);
    assert.deepEqual([result.ok, result.exitCode, result.signal, result.timedOut], [false, null, null, false]);
    assert.equal(fs.existsSync(file), false, 'no child ran');
  });

  it('changes nothing while it is not raised', async () => {
    const result = await runner.run(node("process.stdout.write('quick')"), { signal: new AbortController().signal });
    assert.equal(result.ok, true);
    assert.equal(result.stopped, undefined);
  });
});

describe('timeout and kill', () => {
  it('kills a sleeping child at timeoutMs and reports timedOut with a timeout diagnostic', async () => {
    const began = Date.now();
    const result = await runner.run(node('process.stdout.write(String(process.pid)); setTimeout(() => {}, 10000)', { timeoutMs: 800 }));
    const elapsed = Date.now() - began;
    assert.equal(result.timedOut, true);
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.some((d) => d.code === 'timeout'), true);
    assert.ok(elapsed < 3000, `returned after ${elapsed} ms`);
    const pid = Number(text(result.stdout));
    assert.ok(Number.isInteger(pid) && pid > 0, 'the child printed its pid before it was stopped: ' + text(result.stdout));
    assert.equal(alive(pid), false, 'the child is gone');
  });

  it('does not time out a child that finishes in time', async () => {
    const result = await runner.run(node("process.stdout.write('quick')", { timeoutMs: 20_000 }));
    assert.equal(result.timedOut, false);
    assert.equal(result.ok, true);
  });
});

describe('default run timeout (WR-07, runner.defaultTimeoutMs)', () => {
  const SLEEP_THEN_WRITE = "setTimeout(() => process.stdout.write('late'), 1200)";

  it('the production default equals the approved value', () => {
    assert.equal(DEFAULT_RUN_TIMEOUT_MS, 60000);
  });

  it('default timeout applies to run', async () => {
    const short = createRealRunner({ decide: allowAll, defaultTimeoutMs: 400 });
    const began = Date.now();
    const result = await short.run(node('setInterval(() => {}, 1000)'));
    assert.equal(result.timedOut, true);
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.some((d) => d.code === 'timeout'), true);
    assert.ok(Date.now() - began < 5000, 'the default ended the run');
  });

  it('explicit timeout wins', async () => {
    const short = createRealRunner({ decide: allowAll, defaultTimeoutMs: 300 });
    const result = await short.run(node(SLEEP_THEN_WRITE, { timeoutMs: 20_000 }));
    assert.equal(result.timedOut, false);
    assert.equal(result.ok, true);
    assert.equal(text(result.stdout), 'late');
  });

  it('stream has no default', async () => {
    const short = createRealRunner({ decide: allowAll, defaultTimeoutMs: 300 });
    const stream = short.stream(node(SLEEP_THEN_WRITE));
    let out = '';
    for await (const chunk of stream.stdout) out += text(chunk);
    const result = await stream.result;
    assert.equal(result.timedOut, false);
    assert.equal(result.exitCode, 0);
    assert.equal(out, 'late');
  });

  it('rejects a default that is not a positive finite number', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => createRealRunner({ decide: allowAll, defaultTimeoutMs: bad }), RangeError, String(bad));
    }
  });
});

describe('output caps', () => {
  it('stdout over the cap: truncated, not ok, output_cap_exceeded, exactly the cap in bytes, child killed', async () => {
    const began = Date.now();
    // Writes 1 MiB, then stays alive so only the cap can end it.
    const result = await runner.run(
      node('process.stdout.write(Buffer.alloc(1 << 20, 97)); setInterval(() => {}, 1000)', { maxStdoutBytes: 65536, timeoutMs: 20_000 }),
    );
    assert.equal(result.truncated, true);
    assert.equal(result.ok, false);
    assert.equal(result.timedOut, false);
    assert.equal(result.stdout.length, 65536);
    assert.equal(result.diagnostics.some((d) => d.code === 'output_cap_exceeded' && d.severity === 'error'), true);
    assert.ok(Date.now() - began < 10_000, 'the cap ended the run');
  });

  it('stderr over the cap is truncated without killing the child', async () => {
    const result = await runner.run(
      node("process.stderr.write('e'.repeat(200000)); setTimeout(() => process.stdout.write('done'), 100)", { maxStderrBytes: 1000 }),
    );
    assert.equal(result.truncated, true);
    assert.equal(result.stderr.length, 1000);
    assert.equal(result.exitCode, 0);
    assert.equal(text(result.stdout), 'done');
    assert.equal(result.ok, true);
    assert.equal(result.diagnostics.some((d) => d.code === 'output_cap_exceeded' && d.severity === 'warning'), true);
  });

  it('output exactly at the cap is not truncated', async () => {
    const result = await runner.run(node("process.stdout.write('x'.repeat(100))", { maxStdoutBytes: 100 }));
    assert.equal(result.truncated, false);
    assert.equal(result.stdout.length, 100);
    assert.equal(result.ok, true);
  });
});

describe('batched stdin', () => {
  it('a string of ten thousand lines reaches the child', async () => {
    const result = await runner.run(node(COUNT_LINES, { stdin: TEN_THOUSAND }));
    assert.equal(text(result.stdout), '10000');
  });

  it('a Uint8Array of ten thousand lines reaches the child', async () => {
    const result = await runner.run(node(COUNT_LINES, { stdin: new TextEncoder().encode(TEN_THOUSAND) }));
    assert.equal(text(result.stdout), '10000');
  });

  it('an async iterable of chunks reaches the child and the child printed 10000', async () => {
    async function* chunks(): AsyncGenerator<string | Uint8Array> {
      for (let i = 0; i < 10; i += 1) {
        const block = LINE.repeat(1000);
        yield i % 2 === 0 ? block : new TextEncoder().encode(block);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    const result = await runner.run(node(COUNT_LINES, { stdin: chunks() }));
    assert.equal(text(result.stdout), '10000');
  });

  it('a child that exits before reading its input does not make the runner throw (EPIPE ignored)', async () => {
    const huge = 'x'.repeat(1023) + '\n';
    const result = await runner.run(node('process.exit(0)', { stdin: huge.repeat(8 * 1024) }));
    assert.equal(result.exitCode, 0);
    assert.equal(result.spawnError, undefined);
  });

  it('an async iterable that outlives the child is abandoned without throwing', async () => {
    async function* endless(): AsyncGenerator<string> {
      for (;;) {
        yield 'x'.repeat(65536);
      }
    }
    const result = await runner.run(node('process.exit(0)', { stdin: endless(), timeoutMs: 20_000 }));
    assert.equal(result.exitCode, 0);
  });

  it('no stdin closes the pipe so a reading child terminates', async () => {
    const result = await runner.run(node(COUNT_LINES, { timeoutMs: 20_000 }));
    assert.equal(text(result.stdout), '0');
  });
});

describe('streaming', () => {
  it('delivers the first chunk while the result is still pending, then the rest', async () => {
    const script = "process.stdout.write('first\\n'); setTimeout(() => process.stdout.write('second\\n'), 300)";
    const stream = runner.stream(node(script));
    let settled = false;
    void stream.result.then(() => {
      settled = true;
    });
    const iterator = stream.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();
    assert.equal(first.done, false);
    assert.ok(text(first.value as Uint8Array).startsWith('first'));
    assert.equal(settled, false, 'the result must still be pending when the first chunk arrives');
    let rest = '';
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) break;
      rest += text(next.value);
    }
    assert.ok(rest.includes('second'));
    const result = await stream.result;
    assert.equal(result.ok, true);
    assert.equal(result.stdout.length, 0, 'streamed bytes are delivered through the iterable only');
  });

  it('kill() ends the child', async () => {
    const stream = runner.stream(node("process.stdout.write('up'); setInterval(() => {}, 1000)", { timeoutMs: 20_000 }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();
    assert.equal(first.done, false);
    const began = Date.now();
    stream.kill();
    stream.kill();
    const result = await stream.result;
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, null);
    assert.ok(Date.now() - began < 5000);
    assert.equal((await iterator.next()).done, true);
  });

  it('a denied stream yields nothing and carries the denial', async () => {
    const strict = createRealRunner();
    const stream = strict.stream({ executable: 'sh', args: ['-c', 'id'] });
    for await (const chunk of stream.stdout) assert.fail('unexpected output: ' + text(chunk));
    const result = await stream.result;
    assert.equal(result.denied?.code, 'command_denied');
  });
});

describe('a stream with a bound on unread output (maxUnreadBytes)', () => {
  const BOUNDED = { timeout: 30_000 } as const;
  const CHUNK = 64 * 1024;
  const BOUND = 256 * 1024;
  const TOTAL = 8 * 1024 * 1024;
  /** Prints TOTAL bytes, waiting whenever the pipe is full. */
  const PRINTS = `const c = Buffer.alloc(${CHUNK}, 'a'); let n = ${TOTAL / CHUNK}; (function go() { while (n > 0) { n -= 1; if (!process.stdout.write(c)) return process.stdout.once('drain', go); } })();`;
  /** Writes its pid to PIDFILE and prints without an end. */
  const FLOODS = `require('node:fs').writeFileSync(process.env.PIDFILE, String(process.pid)); const c = Buffer.alloc(${CHUNK}, 'a'); (function go() { while (process.stdout.write(c)); process.stdout.once('drain', go); })();`;

  type After = { after(fn: () => void): void; diagnostic(message: string): void };

  /** Waits for what `ready` says; the test's timeout is the end of the wait. */
  async function until(ready: () => boolean): Promise<void> {
    while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const unread = (stream: CommandStream): number => bufferedStdoutBytes(stream) ?? Number.NaN;

  async function drain(stream: CommandStream): Promise<number> {
    let bytes = 0;
    for await (const chunk of stream.stdout) bytes += chunk.length;
    return bytes;
  }

  /** A stream of a child that never stops printing, held at its bound, and the pid of that child. */
  async function held(t: After, extra: Partial<CommandSpec> = {}, signal?: AbortSignal): Promise<{ stream: CommandStream; pid: number }> {
    const dir = makeTempDir();
    const file = path.join(dir.path, 'pid');
    const stream = runner.stream(
      node(FLOODS, { env: { PIDFILE: file }, maxUnreadBytes: BOUND, maxStdoutBytes: Number.MAX_SAFE_INTEGER, ...extra }),
      signal === undefined ? {} : { signal },
    );
    t.after(() => {
      stream.kill();
      dir.cleanup();
    });
    await until(() => unread(stream) > BOUND);
    return { stream, pid: Number(fs.readFileSync(file, 'utf8')) };
  }

  /** The child is gone and `result` has said so. */
  async function over(stream: CommandStream, pid: number): Promise<CommandResult> {
    const result = await stream.result;
    await until(() => !alive(pid));
    return result;
  }

  it('holds no more than the bound and one chunk while the caller waits, and gives every byte in the end', BOUNDED, async (t) => {
    const stream = runner.stream(node(PRINTS, { maxUnreadBytes: BOUND }));
    t.after(() => stream.kill());
    await until(() => unread(stream) > BOUND);
    // The same child once more, without a bound, printing everything: the first had all that time to be read further.
    assert.equal((await runner.run(node(PRINTS))).stdout.length, TOTAL);
    const waiting = unread(stream);
    assert.ok(waiting <= BOUND + CHUNK, `${String(waiting)} bytes are held for a bound of ${String(BOUND)}`);

    let bytes = 0;
    let most = waiting;
    for await (const chunk of stream.stdout) {
      bytes += chunk.length;
      most = Math.max(most, unread(stream));
    }
    t.diagnostic(`most unread bytes: ${String(most)} for a bound of ${String(BOUND)}`);
    assert.equal(bytes, TOTAL);
    assert.ok(most <= BOUND + CHUNK, `${String(most)} bytes were held`);
    assert.equal(unread(stream), 0);
    const result = await stream.result;
    assert.deepEqual([result.ok, result.exitCode, result.truncated], [true, 0, false]);
  });

  it('a held child is ended by kill()', BOUNDED, async (t) => {
    const { stream, pid } = await held(t);
    stream.kill();
    const result = await over(stream, pid);
    assert.deepEqual([result.ok, result.signal], [false, 'SIGKILL']);
  });

  it('a held child is ended by the signal of the call, and no listener stays', BOUNDED, async (t) => {
    const look = new AbortController();
    const { stream, pid } = await held(t, {}, look.signal);
    assert.equal(getEventListeners(look.signal, 'abort').length, 1);
    look.abort();
    const result = await over(stream, pid);
    assert.deepEqual([result.ok, result.stopped], [false, true]);
    assert.equal(getEventListeners(look.signal, 'abort').length, 0);
  });

  it('a held child is ended at its timeoutMs', BOUNDED, async (t) => {
    const { stream, pid } = await held(t, { timeoutMs: 3_000 });
    const result = await over(stream, pid);
    assert.deepEqual([result.ok, result.timedOut], [false, true]);
  });

  it('leaving the loop early ends a held child', BOUNDED, async (t) => {
    const look = new AbortController();
    const { stream, pid } = await held(t, {}, look.signal);
    for await (const chunk of stream.stdout) {
      assert.ok(chunk.length > 0);
      break;
    }
    const result = await over(stream, pid);
    assert.equal(result.ok, false);
    assert.equal(unread(stream), 0, 'what nobody will read is dropped');
    assert.equal(getEventListeners(look.signal, 'abort').length, 0);
  });

  it('a child that ended while its output waits gives every byte and then its result, and is not timed out', BOUNDED, async (t) => {
    const dir = makeTempDir();
    t.after(() => dir.cleanup());
    const file = path.join(dir.path, 'pid');
    const SMALL = 32 * 1024;
    const started = Date.now();
    const stream = runner.stream(
      node(`require('node:fs').writeFileSync(process.env.PIDFILE, String(process.pid)); process.stdout.write('b'.repeat(${SMALL}));`, {
        env: { PIDFILE: file },
        maxUnreadBytes: 1024,
        timeoutMs: 5_000,
      }),
    );
    t.after(() => stream.kill());
    await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== '' && !alive(Number(fs.readFileSync(file, 'utf8'))));
    // Past the deadline, with the output still unread.
    await until(() => Date.now() - started > 5_500);
    assert.equal(await drain(stream), SMALL);
    const result = await stream.result;
    assert.deepEqual([result.ok, result.exitCode, result.timedOut], [true, 0, false]);
  });

  it('keeps the cap on the whole output, and counts what waits', BOUNDED, async (t) => {
    const cap = 1024 * 1024;
    const stream = runner.stream(node(PRINTS, { maxUnreadBytes: BOUND, maxStdoutBytes: cap }));
    t.after(() => stream.kill());
    assert.equal(await drain(stream), cap);
    assert.equal(unread(stream), 0);
    const result = await stream.result;
    assert.deepEqual([result.ok, result.truncated], [false, true]);
    assert.ok(result.diagnostics.some((d) => d.code === 'output_cap_exceeded'));
  });

  it('a stream without the bound does not wait for its reader, and counts every part', BOUNDED, async (t) => {
    const stream = runner.stream(node(PRINTS));
    t.after(() => stream.kill());
    const result = await stream.result;
    assert.equal(result.ok, true);
    assert.equal(unread(stream), TOTAL);
    let taken = 0;
    for await (const chunk of stream.stdout) {
      taken += chunk.length;
      assert.equal(unread(stream) + taken, TOTAL);
    }
    assert.equal(taken, TOTAL);
  });
});

describe('spawn errors are results, not exceptions', () => {
  it('an absolute path that does not exist returns ok false with spawnError spawn_failed', async () => {
    const tmp = makeTempDir();
    try {
      const result = await runner.run({ executable: path.join(tmp.path, 'does-not-exist'), args: [] });
      assert.equal(result.ok, false);
      assert.equal(result.spawnError?.code, 'spawn_failed');
      assert.equal(result.exitCode, null);
      assert.equal(result.denied, undefined);
    } finally {
      tmp.cleanup();
    }
  });

  it('a working directory that does not exist is a spawn_failed result', async () => {
    const tmp = makeTempDir();
    try {
      const result = await runner.run(node('1', { cwd: path.join(tmp.path, 'nope') }));
      assert.equal(result.ok, false);
      assert.equal(result.spawnError?.code, 'spawn_failed');
    } finally {
      tmp.cleanup();
    }
  });

  it('an argument that cannot be passed to a process (NUL byte) is a result, not a throw', async () => {
    const result = await runner.run(node('1', { args: ['-e', '1', 'bad\0arg'] }));
    assert.equal(result.ok, false);
    assert.equal(result.spawnError?.code, 'spawn_failed');
  });

  it('a bare name that is not on PATH is spawn_failed', async () => {
    const result = await createRealRunner({ decide: allowAll, env: { PATH: '' } }).run({ executable: 'definitely-not-installed', args: [] });
    assert.equal(result.spawnError?.code, 'spawn_failed');
  });
});

describe('no shell and no shim (FND-06)', () => {
  it('a .cmd or .bat executable is rejected with shim_rejected before anything starts (win32 rules injected)', async () => {
    const win = createRealRunner({ decide: allowAll, platform: 'win32', env: { PATH: 'C:\\x' } });
    for (const executable of ['npm.cmd', 'build.bat', 'npx']) {
      const result = await win.run({ executable, args: ['--version'] });
      assert.equal(result.ok, false, executable);
      assert.equal(result.spawnError?.code, 'shim_rejected', executable);
    }
  });

  it('real.ts spawns with shell false, windowsHide true and an argument array, and uses no string-command API', () => {
    const source = fs.readFileSync(new URL('./real.ts', import.meta.url), 'utf8');
    assert.ok(source.includes('shell: false'));
    assert.ok(source.includes('windowsHide: true'));
    assert.ok(source.includes('SIGKILL'));
    assert.equal(/shell:\s*true/.test(source), false, 'shell: true');
    assert.equal(/\bexec(?:Sync|File|FileSync)?\s*\(/.test(source), false, 'exec-style string command API');
    const imports = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'node:child_process'/g)].map((m) => (m[1] ?? '').trim());
    assert.deepEqual(imports, ['spawn']);
  });

  it('no source file outside this module imports the process module (the lint proves it; this spot-checks the tree)', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full !== path.join(root, 'command-runner')) walk(full);
        } else if (entry.name.endsWith('.ts') && /from\s+'(?:node:)?child_process'/.test(fs.readFileSync(full, 'utf8'))) {
          offenders.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    assert.deepEqual(offenders, []);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// A long-lived duplex child started through an exact-shape built-in (plan 03-19, TSM-05). The child is the echo
// worker: a plain `.mjs` file run by the running Node, no shim and no shell.
// ---------------------------------------------------------------------------------------------------------------

const WORKER = path.join(import.meta.dirname, '__fixtures__', 'echo-worker.mjs');
const productionShape = compilerWorkerShape({ execPath: process.execPath, workerPath: WORKER });
/** The production shape plus the fixture's own mode switches, so tests can ask the echo worker for behavior. */
const workerShape: BuiltinShape = {
  ...productionShape,
  env: { ...productionShape.env, ECHO_PRINT_PID: '^1$', ECHO_PRINT_ENV: '^1$', ECHO_BURST_MB: '^[0-9]{1,3}$', ECHO_STDERR_MB: '^[0-9]{1,3}$' },
};
const workerRunner = createRealRunner({ builtinShapes: [workerShape] });

function workerSpec(extra: Partial<CommandSpec> = {}, env: Readonly<Record<string, string>> = {}): CommandSpec {
  return {
    executable: process.execPath,
    args: ['--max-old-space-size=256', WORKER],
    builtinId: 'typescript-resolver',
    env: { GSD_ATLAS_WORKER: '1', ...env },
    ...extra,
  };
}

/** Reads from a stream's stdout until the text collected so far satisfies `done`. */
async function readUntil(iterator: AsyncIterator<Uint8Array>, done: (collected: string) => boolean, start = ''): Promise<string> {
  let collected = start;
  while (!done(collected)) {
    const next = await iterator.next();
    if (next.done === true) break;
    collected += text(next.value);
  }
  return collected;
}

describe('a long-lived worker through the runner (exact-shape built-in)', () => {
  it('streams lines through the worker and ends it when stdin ends', { timeout: 30_000 }, async () => {
    const queue = createAsyncQueue<string>();
    const stream = workerRunner.stream(workerSpec({ stdin: queue }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    queue.push('one\n');
    queue.push('two\n');
    const out = await readUntil(iterator, (s) => s.length >= 8);
    assert.equal(out, 'ONE\nTWO\n');
    queue.end();
    const result = await stream.result;
    assert.equal(result.denied, undefined);
    assert.equal(result.ok, true, text(result.stderr));
    assert.equal(result.exitCode, 0);
    assert.equal(result.signal, null);
  });

  it('kill() ends a worker that is still reading, with a signal and ok false', { timeout: 30_000 }, async () => {
    const queue = createAsyncQueue<string>();
    const stream = workerRunner.stream(workerSpec({ stdin: queue }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    queue.push('alive\n');
    assert.equal(await readUntil(iterator, (s) => s.length >= 6), 'ALIVE\n');
    stream.kill();
    const result = await stream.result;
    assert.equal(result.ok, false);
    assert.notEqual(result.signal, null);
    assert.equal(result.exitCode, null);
  });

  it('a deviation from the shape starts nothing, even with the same worker file', async () => {
    const result = await workerRunner.run(workerSpec({ args: ['--inspect', WORKER] }));
    assert.equal(result.denied?.code, 'command_denied');
    assert.equal(result.exitCode, null);
  });
});

/** precise.killGraceMs in 03-CONSTANTS.md (approved): the wait after ending stdin before the worker is killed. */
const KILL_GRACE_MS = 2000;
const MIB = 1024 * 1024;

/** Resolves true when the process is gone within `withinMs`, polling `process.kill(pid, 0)` (ESRCH). */
async function goneWithin(pid: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (alive(pid)) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

const pidOf = (line: string): number => Number(/^PID (\d+)\n/.exec(line)?.[1]);

describe('long-lived behavior of a worker through the runner (plan 03-19, Pitfall 1)', () => {
  it('default cap kills a 20 MiB talker', { timeout: 60_000 }, async () => {
    const result = await workerRunner.run(workerSpec({ stdin: 'hi\n' }, { ECHO_BURST_MB: '20' }));
    assert.equal(result.truncated, true);
    assert.equal(result.ok, false);
    assert.equal(result.stdout.length, 16 * MIB, 'exactly the default cap was kept');
    assert.equal(result.diagnostics.some((d) => d.code === 'output_cap_exceeded' && d.severity === 'error'), true);
  });

  it('raised cap receives 20 MiB and still echoes later input', { timeout: 60_000 }, async () => {
    const result = await workerRunner.run(workerSpec({ stdin: 'hello\n', maxStdoutBytes: Number.MAX_SAFE_INTEGER }, { ECHO_BURST_MB: '20' }));
    assert.equal(result.truncated, false);
    assert.equal(result.ok, true, text(result.stderr));
    assert.equal(result.diagnostics.length, 0);
    assert.equal(result.stdout.length, 20 * MIB + 'HELLO\n'.length);
    assert.equal(text(result.stdout.subarray(result.stdout.length - 6)), 'HELLO\n');
  });

  it('fifty round trips on one worker complete with no buffered growth and no cap kill', { timeout: 60_000 }, async () => {
    const queue = createAsyncQueue<string>();
    const stream = workerRunner.stream(workerSpec({ stdin: queue, maxStdoutBytes: Number.MAX_SAFE_INTEGER }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    let worstBuffered = 0;
    for (let i = 0; i < 50; i += 1) {
      queue.push(`request ${String(i)}\n`);
      const reply = await readUntil(iterator, (s) => s.endsWith('\n'));
      assert.equal(reply, `REQUEST ${String(i)}\n`);
      worstBuffered = Math.max(worstBuffered, bufferedStdoutBytes(stream) ?? Number.NaN);
    }
    assert.equal(worstBuffered, 0, 'every reply was consumed as it arrived; nothing piled up in the runner');
    queue.end();
    const result = await stream.result;
    assert.equal(result.ok, true, text(result.stderr));
    assert.equal(result.truncated, false);
    assert.equal(result.diagnostics.length, 0);
  });

  it('ends when stdin ends: exits 0 by itself within the kill grace and leaves no process', { timeout: 30_000 }, async () => {
    const queue = createAsyncQueue<string>();
    const stream = workerRunner.stream(workerSpec({ stdin: queue }, { ECHO_PRINT_PID: '1' }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    const pid = pidOf(await readUntil(iterator, (s) => s.endsWith('\n')));
    assert.ok(Number.isInteger(pid) && pid > 0, 'the worker printed its pid');
    queue.end();
    const outcome = await Promise.race([stream.result, new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), KILL_GRACE_MS))]);
    assert.notEqual(outcome, 'late', `the worker did not exit within ${String(KILL_GRACE_MS)} ms of stdin ending`);
    const result = await stream.result;
    assert.equal(result.exitCode, 0);
    assert.equal(result.signal, null);
    assert.equal(await goneWithin(pid, 2000), true, 'no worker process is left');
  });

  it('kill leaves no process', { timeout: 30_000 }, async () => {
    const queue = createAsyncQueue<string>();
    const stream = workerRunner.stream(workerSpec({ stdin: queue }, { ECHO_PRINT_PID: '1' }));
    const iterator = stream.stdout[Symbol.asyncIterator]();
    const pid = pidOf(await readUntil(iterator, (s) => s.endsWith('\n')));
    assert.ok(Number.isInteger(pid) && pid > 0, 'the worker printed its pid');
    assert.equal(alive(pid), true);
    stream.kill();
    const result = await stream.result;
    assert.equal(result.ok, false);
    assert.equal(await goneWithin(pid, 2000), true, 'ESRCH: no worker process is left');
  });

  it('environment is minimal: injection variables and secrets in the parent environment never reach the worker', { timeout: 30_000 }, async () => {
    const parentEnv = {
      ...process.env,
      NODE_OPTIONS: '--no-warnings',
      NODE_PATH: '/tmp/evil',
      LD_PRELOAD: '/tmp/evil.so',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      SECRET_TOKEN: 'hunter2',
      ECHO_BURST_MB: '5', // not part of this spec: an inherited mode switch must not leak either
    };
    const result = await workerRunner.run(workerSpec({ stdin: 'x\n' }, { ECHO_PRINT_ENV: '1' }), { env: parentEnv });
    assert.equal(result.ok, true, text(result.stderr));
    const out = text(result.stdout);
    const line = out.split('\n').find((l) => l.startsWith('ENV '));
    assert.ok(line !== undefined, `the worker printed its environment: ${out.slice(0, 200)}`);
    const keys = JSON.parse(line.slice('ENV '.length)) as string[];
    for (const forbidden of ['NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'SECRET_TOKEN', 'ECHO_BURST_MB']) {
      assert.equal(keys.includes(forbidden), false, `${forbidden} reached the worker`);
    }
    assert.equal(keys.includes('GSD_ATLAS_WORKER'), true);
    assert.equal(out.endsWith('X\n'), true, 'the worker still echoes');
  });

  it('GSD_ATLAS_WORKER is 1 in the worker', { timeout: 30_000 }, async () => {
    const probe = createRealRunner({
      builtinShapes: [{ ...workerShape, args: [{ literal: '-p' }, { literal: 'process.env.GSD_ATLAS_WORKER' }] }],
    });
    const result = await probe.run({ executable: process.execPath, args: ['-p', 'process.env.GSD_ATLAS_WORKER'], builtinId: 'typescript-resolver', env: { GSD_ATLAS_WORKER: '1' } });
    assert.equal(result.denied, undefined);
    assert.equal(text(result.stdout).trim(), '1');
  });

  it('stderr is capped at its default and does not kill the worker', { timeout: 30_000 }, async () => {
    const result = await workerRunner.run(workerSpec({ stdin: 'still here\n' }, { ECHO_STDERR_MB: '2' }));
    assert.equal(result.truncated, true);
    assert.equal(result.stderr.length, 1 * MIB);
    assert.equal(result.ok, true);
    assert.equal(result.exitCode, 0);
    assert.equal(text(result.stdout), 'STILL HERE\n');
    assert.equal(result.diagnostics.some((d) => d.code === 'output_cap_exceeded' && d.severity === 'warning'), true);
  });

  it('parent killed: a worker whose parent dies with SIGKILL and never ended stdin exits when its stdin closes', { timeout: 60_000 }, async () => {
    const parentScript = [
      'const [runnerUrl, builtinsUrl, worker] = process.argv.slice(1);',
      'const { createRealRunner } = await import(runnerUrl);',
      'const { compilerWorkerShape } = await import(builtinsUrl);',
      'const base = compilerWorkerShape({ execPath: process.execPath, workerPath: worker });',
      "const shape = { ...base, env: { ...base.env, ECHO_PRINT_PID: '^1$' } };",
      'const runner = createRealRunner({ builtinShapes: [shape] });',
      "const never = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };",
      "const stream = runner.stream({ executable: process.execPath, args: ['--max-old-space-size=256', worker], builtinId: 'typescript-resolver', env: { GSD_ATLAS_WORKER: '1', ECHO_PRINT_PID: '1' }, stdin: never });",
      'for await (const chunk of stream.stdout) { process.stdout.write(chunk); break; }',
      'setInterval(() => {}, 1000);',
    ].join('\n');
    const parent = runner.stream({
      executable: process.execPath,
      args: [
        '--input-type=module',
        '-e',
        parentScript,
        new URL('./real.ts', import.meta.url).href,
        new URL('./builtins.ts', import.meta.url).href,
        WORKER,
      ],
    });
    const iterator = parent.stdout[Symbol.asyncIterator]();
    const first = await readUntil(iterator, (s) => s.endsWith('\n'));
    const pid = pidOf(first);
    try {
      assert.ok(Number.isInteger(pid) && pid > 0, `the parent reported the worker pid: ${first}`);
      assert.equal(alive(pid), true, 'the worker is running while its parent lives');
      parent.kill();
      await parent.result;
      assert.equal(await goneWithin(pid, 15_000), true, 'the worker exited when its stdin closed');
    } finally {
      if (alive(pid)) process.kill(pid, 'SIGKILL');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The host launcher built-in (plan 04-22): the one way to start a detached process. The stand-in for the host entry
// is written at run time. Every process started here is killed in a `finally` and checked to be gone; the stand-in
// also ends itself after a minute, so a test runner that dies leaves nothing behind for long.
// ---------------------------------------------------------------------------------------------------------------

interface HostRecord {
  readonly pid: number;
  readonly argv: readonly string[];
  readonly cwd: string;
}

const STUB_HOST = [
  "import fs from 'node:fs';",
  "const out = process.argv[1] + '.record';",
  "fs.writeFileSync(out + '.tmp', JSON.stringify({ pid: process.pid, argv: process.argv.slice(1), cwd: process.cwd() }));",
  "fs.renameSync(out + '.tmp', out);",
  'setTimeout(() => process.exit(1), 60_000);',
].join('\n');

function writeStubHost(dir: string): string {
  const entryPath = path.join(dir, 'atlas-test-host-entry.mjs');
  fs.writeFileSync(entryPath, STUB_HOST);
  return entryPath;
}

async function readRecord(entryPath: string, withinMs = 10_000): Promise<HostRecord> {
  const deadline = Date.now() + withinMs;
  while (!fs.existsSync(`${entryPath}.record`)) {
    if (Date.now() > deadline) assert.fail('the detached child never wrote its record');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return JSON.parse(fs.readFileSync(`${entryPath}.record`, 'utf8')) as HostRecord;
}

/** Kills a process this file started and requires it to be gone. */
async function end(pid: number | undefined): Promise<void> {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return;
  if (alive(pid)) process.kill(pid, 'SIGKILL');
  assert.equal(await goneWithin(pid, 5000), true, `process ${String(pid)} is left behind`);
}

/** Ends the pid the launcher reported and the pid the child recorded (the same process, unless the launcher is wrong). */
async function endHost(entryPath: string, pid: number | undefined): Promise<void> {
  await end(pid);
  if (fs.existsSync(`${entryPath}.record`)) await end((JSON.parse(fs.readFileSync(`${entryPath}.record`, 'utf8')) as HostRecord).pid);
}

/** A spawn stand-in that records what it was asked to start and starts nothing. */
function recordingSpawn(): { spawn: DetachedSpawn; calls: Array<Parameters<DetachedSpawn>>; unrefs: () => number } {
  const calls: Array<Parameters<DetachedSpawn>> = [];
  let unrefs = 0;
  const spawn: DetachedSpawn = (...call) => {
    calls.push(call);
    return {
      pid: 4242,
      once(event: 'spawn' | 'error', listener: (error: Error) => void) {
        if (event === 'spawn') setImmediate(listener as () => void);
      },
      unref() {
        unrefs += 1;
      },
    };
  };
  return { spawn, calls, unrefs: () => unrefs };
}

describe('the host launcher built-in (plan 04-22)', () => {
  it('host launcher starts a detached child', { timeout: 30_000 }, async () => {
    const tmp = makeTempDir();
    const entryPath = writeStubHost(tmp.path);
    let pid: number | undefined;
    try {
      const result = await launchDetached(hostLauncherShape({ nodePath: process.execPath, entryPath }));
      pid = result.pid;
      assert.equal(result.ok, true, result.diagnostics.map((d) => d.message).join('; '));
      assert.ok(pid !== undefined && Number.isInteger(pid) && pid > 0, 'a pid is returned');
      const record = await readRecord(entryPath);
      assert.equal(record.pid, pid);
      assert.deepEqual(record.argv, [entryPath, 'serve']);
      assert.equal(record.cwd, fs.realpathSync(tmp.path), 'the host does not keep the caller directory as its own');
      assert.equal(alive(pid), true, 'the child stays alive until signalled');
      // A process group with the child's pid as its id exists only when the child leads it (POSIX).
      if (process.platform !== 'win32') assert.equal(alive(-pid), true, 'the child leads its own process group');
    } finally {
      await endHost(entryPath, pid);
      tmp.cleanup();
    }
  });

  it('the launching process exits on its own and the host outlives it (Assumption A7)', { timeout: 60_000 }, async () => {
    const tmp = makeTempDir();
    const entryPath = writeStubHost(tmp.path);
    let pid: number | undefined;
    try {
      const parentScript = [
        'const [indexUrl, entryPath] = process.argv.slice(1);',
        'const { hostLauncherShape, launchDetached } = await import(indexUrl);',
        'const result = await launchDetached(hostLauncherShape({ nodePath: process.execPath, entryPath }));',
        "process.stdout.write('PID ' + String(result.pid) + '\\n');",
      ].join('\n');
      const parent = await runner.run({
        executable: process.execPath,
        args: ['--input-type=module', '-e', parentScript, new URL('./index.ts', import.meta.url).href, entryPath],
        timeoutMs: 20_000,
      });
      pid = pidOf(text(parent.stdout));
      assert.equal(parent.timedOut, false, 'the launching process was not held open by the child');
      assert.equal(parent.exitCode, 0, text(parent.stderr));
      assert.ok(Number.isInteger(pid) && pid > 0, `the launcher reported a pid: ${text(parent.stdout)}`);
      assert.equal((await readRecord(entryPath)).pid, pid);
      assert.equal(alive(pid), true, 'the host is still running after its launcher exited');
    } finally {
      await endHost(entryPath, pid);
      tmp.cleanup();
    }
  });

  it('spawns detached with no pipes and no shell, unrefs, and drops the variables that load other code', async () => {
    const fake = recordingSpawn();
    const entryPath = path.join(import.meta.dirname, 'host-entry.mjs');
    const env = {
      HOME: '/home/someone',
      PATH: '/usr/bin',
      XDG_CACHE_HOME: '/home/someone/.cache',
      NODE_OPTIONS: '--require /tmp/evil.js',
      NODE_PATH: '/tmp/evil',
      LD_PRELOAD: '/tmp/evil.so',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      SECRET_TOKEN: 'hunter2',
    };
    const result = await launchDetached(hostLauncherShape({ nodePath: process.execPath, entryPath }), { spawn: fake.spawn, env });
    assert.equal(result.ok, true);
    assert.equal(result.pid, 4242);
    assert.equal(fake.unrefs(), 1);
    assert.equal(fake.calls.length, 1);
    const [command, args, options] = fake.calls[0]!;
    assert.equal(command, process.execPath);
    assert.deepEqual(args, [entryPath, 'serve']);
    assert.equal(options.detached, true);
    assert.equal(options.stdio, 'ignore');
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.equal(options.cwd, import.meta.dirname);
    assert.deepEqual(options.env, { HOME: '/home/someone', PATH: '/usr/bin', XDG_CACHE_HOME: '/home/someone/.cache' });
  });

  it('refuses every other spec as not allowed and starts nothing', async () => {
    const entryPath = path.join(import.meta.dirname, 'host-entry.mjs');
    const good = hostLauncherShape({ nodePath: process.execPath, entryPath });
    const literal = (value: string) => ({ literal: value });
    const others: Record<string, BuiltinShape> = {
      'an extra argument': { ...good, args: [...good.args, literal('--inspect')] },
      'a flag before the entry': { ...good, args: [literal('--inspect'), ...good.args] },
      'a missing serve': { ...good, args: [literal(entryPath)] },
      'another verb': { ...good, args: [literal(entryPath), literal('stop')] },
      'no argument': { ...good, args: [] },
      'a relative entry path': { ...good, args: [literal('host-entry.mjs'), literal('serve')] },
      'a pattern for the entry': { ...good, args: [{ pattern: '.*' }, literal('serve')] },
      'another node path': { ...good, executable: path.join(path.dirname(process.execPath), 'other-node') },
      'another program': { ...good, executable: '/bin/sh', args: [literal('-c'), literal('id')] },
      'another id': { ...good, id: 'typescript-resolver' },
      'an environment key': { ...good, env: { NODE_OPTIONS: '.*' } },
    };
    for (const [name, launcher] of Object.entries(others)) {
      const fake = recordingSpawn();
      const result = await launchDetached(launcher, { spawn: fake.spawn });
      assert.equal(result.ok, false, name);
      assert.equal(result.denied?.code, 'command_denied', name);
      assert.equal(result.pid, undefined, name);
      assert.equal(fake.calls.length, 0, name);
    }
  });

  it('a launch that cannot start is a spawn_failed result, not a throw', async () => {
    const tmp = makeTempDir();
    try {
      // The directory the host would run in does not exist, so the operating system refuses the start.
      const entryPath = path.join(tmp.path, 'nope', 'host-entry.mjs');
      const result = await launchDetached(hostLauncherShape({ nodePath: process.execPath, entryPath }));
      assert.equal(result.ok, false);
      assert.equal(result.spawnError?.code, 'spawn_failed');
      assert.equal(result.pid, undefined);
    } finally {
      tmp.cleanup();
    }
  });
});
