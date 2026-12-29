// Single-user local installation only. The shared server and installer never load a session.
import { constants, lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const maxBytes = 20 * 1024;
function valid({ accessToken, expiresAt } = {}) {
  return typeof accessToken === 'string' && accessToken.length <= 16384 &&
    /^[A-Za-z0-9._~+/-]+=*$/.test(accessToken) &&
    Number.isSafeInteger(expiresAt) && expiresAt > Date.now() + 5000;
}

function privateEntry(stat) {
  // Windows inherits the user's home ACL. On Unix, require owner-only permissions.
  return typeof process.getuid !== 'function' ||
    (process.getuid() === stat.uid && (stat.mode & 0o077) === 0);
}

export function localSession(home = homedir()) {
  const dir = join(home, '.pointme-mcp');
  const path = join(dir, 'session.json');

  async function checkDir() {
    const info = await lstat(dir);
    if (!info.isDirectory() || !privateEntry(info)) throw new Error('Unsafe session directory.');
  }

  async function read() {
    try {
      await checkDir();
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0));
      try {
        const stat = await file.stat();
        if (!stat.isFile() || !privateEntry(stat) || stat.nlink !== 1 || !stat.size || stat.size > maxBytes) return null;
        const buffer = Buffer.alloc(stat.size + 1);
        if ((await file.read(buffer)).bytesRead !== stat.size) return null;
        const data = JSON.parse(buffer.toString('utf8', 0, stat.size));
        return data && valid(data) ? data.accessToken : null;
      } finally { await file.close(); }
    } catch { return null; }
  }

  async function save({ accessToken, expiresAt }) {
    if (!valid({ accessToken, expiresAt })) throw new Error('Invalid or expired access token.');
    try {
      await mkdir(dir, { mode: 0o700, recursive: true });
      await checkDir();
      const temp = join(dir, randomUUID() + '.tmp');
      const file = await open(temp, 'wx', 0o600);
      try {
        try { await file.writeFile(JSON.stringify({ accessToken, expiresAt })); }
        finally { await file.close(); }
        await rename(temp, path);
      } catch (err) {
        await unlink(temp).catch(() => {});
        throw err;
      }
    } catch {
      throw new Error('Cannot store the local session. Check ownership and privacy of ~/.pointme-mcp.');
    }
  }

  async function clear() {
    try {
      await checkDir();
      await unlink(path);
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error('Could not remove the local point.me session.');
    }
  }
  return { read, save, clear };
}
