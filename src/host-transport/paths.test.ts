/** Where the resident host's files live, and the short socket path for a long cache path. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { hostPaths } from './paths.ts';
import type { HostPaths } from './paths.ts';

/** `<cache root>/gsd-atlas/host-1/host.sock` adds this many bytes to the cache root. */
const SOCKET_SUFFIX = '/gsd-atlas/host-1/host.sock'.length;

/** A cache root that puts the default socket path at exactly `socketBytes` bytes. */
const cacheRootFor = (socketBytes: number): string => `/${'c'.repeat(socketBytes - SOCKET_SUFFIX - 1)}`;

const paths = (cacheRoot: string, platform: NodeJS.Platform, tmpDir = '/tmp'): HostPaths =>
  hostPaths({ cacheRoot, majorVersion: 1, platform, tmpDir });

describe('host paths', { skip: process.platform === 'win32' }, () => {
  it('puts every file in gsd-atlas/host-<major> under the cache root', () => {
    const dir = path.join('/home/u/.cache', 'gsd-atlas', 'host-3');

    assert.deepStrictEqual(hostPaths({ cacheRoot: '/home/u/.cache', majorVersion: 3, platform: 'linux', tmpDir: '/tmp' }), {
      dir,
      socket: path.join(dir, 'host.sock'),
      clientToken: path.join(dir, 'client.token'),
      hookToken: path.join(dir, 'hook.token'),
      lease: path.join(dir, 'host-lease.db'),
      outageLog: path.join(dir, 'outage.log'),
      hostRecord: path.join(dir, 'host.json'),
    });
  });

  it('long cache path falls back to a short hashed socket path', () => {
    const cacheRoot = cacheRootFor(120);
    const long = paths(cacheRoot, 'linux');

    assert.match(long.socket, /^\/tmp\/gsd-atlas-[0-9a-f]{16}\/host\.sock$/);
    assert.ok(Buffer.byteLength(long.socket) < 108);
    assert.equal(paths(cacheRoot, 'linux').socket, long.socket, 'the same inputs give the same path');
    assert.notEqual(paths(`${cacheRoot}d`, 'linux').socket, long.socket, 'another cache root gives another path');
    assert.equal(long.dir, path.join(cacheRoot, 'gsd-atlas', 'host-1'), 'only the socket moves');
    assert.equal(long.lease, path.join(long.dir, 'host-lease.db'));
  });

  it('keeps the socket in the host directory up to the platform limit', () => {
    for (const [platform, limit] of [['linux', 108], ['darwin', 104]] as const) {
      const fits = paths(cacheRootFor(limit - 1), platform);
      const tooLong = paths(cacheRootFor(limit), platform);

      assert.equal(path.dirname(fits.socket), fits.dir, `${platform}: ${String(limit - 1)} bytes fit`);
      assert.ok(tooLong.socket.startsWith('/tmp/'), `${platform}: ${String(limit)} bytes do not`);
    }
  });

  it('counts bytes, not characters', () => {
    const cacheRoot = `/${'é'.repeat(45)}`;

    assert.ok(paths(cacheRoot, 'linux').socket.startsWith('/tmp/'));
  });

  it('says so when the temp directory is too long as well', () => {
    assert.throws(() => paths(cacheRootFor(120), 'linux', `/${'t'.repeat(100)}`), /too long/);
  });
});
