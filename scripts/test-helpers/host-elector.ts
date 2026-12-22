/**
 * Child process of the host election tests (plan 04-04). Usage: `node host-elector.ts [race]`.
 *
 * Runs `connectOrElect` on the host paths of its own environment (`XDG_CACHE_HOME`, `TMPDIR`) and prints `host`,
 * `client <pid of the host>` or `unreachable <reason>`. A `host` serves the socket until it is killed or drained, or
 * until its stdin closes, so it never outlives the test that started it. With `race` it prints `ready` and waits for
 * one line first, so a test can release two children at the same moment.
 */
import os from 'node:os';
import { PROTOCOL_VERSION, okEnvelope } from '../../src/facts/index.ts';
import { defaultCacheRoot } from '../../src/fact-store/index.ts';
import { connectOrElect, hostPaths, serveHostSocket } from '../../src/host-transport/index.ts';

const go = new Promise<void>((resolve) => process.stdin.once('data', () => resolve()));
process.stdin.on('end', () => process.exit(0));

if (process.argv[2] === 'race') {
  process.stdout.write('ready\n');
  await go;
} else {
  process.stdin.resume();
}

const paths = hostPaths({
  cacheRoot: defaultCacheRoot(process.env, os.homedir()),
  majorVersion: 1,
  platform: process.platform,
  tmpDir: os.tmpdir(),
});
// Many more tries than the default: the test machine may be busy, and the host must have time to start serving.
const connection = await connectOrElect(paths, { version: 'elector', tries: 600 });

if (connection.role === 'host') {
  await serveHostSocket({
    paths,
    build: 'elector',
    protocol: PROTOCOL_VERSION,
    handle: async () => okEnvelope('test/pong@1', {}),
    onDrain: () => {
      void connection.lease.release().then(() => process.exit(0));
    },
  });
  process.stdout.write('host\n');
} else {
  process.stdout.write(connection.role === 'client' ? `client ${String(connection.hello?.pid)}\n` : `unreachable ${connection.reason}\n`);
  process.stdin.destroy();
}
