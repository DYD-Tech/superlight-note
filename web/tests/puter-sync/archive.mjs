// Node 24. Exercise editable files independently of the browser's IndexedDB.
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { makeBackup, exportBackup, readBackup } from '../../src/puter-sync/migration.ts';

const root = await mkdtemp(join(tmpdir(), 'synthetic-note-archive-'));
try {
  const input = {
    source: 'fixture',
    complete: true,
    clean: true,
    files: new Map([
      ['目录/正文.md', '\uFEFF---\r\nx: 1\r\n---\r\n🐈'],
      ['空.md', ''],
    ]),
    empty: ['empty'],
  };
  const target = { ...input, source: 'target', files: new Map(), empty: [] };
  const { id, backup } = await makeBackup(
    { vault: 'a'.repeat(32), account: 'synthetic', app: 'test' },
    input,
    target,
  );
  const reader = {
    read: (p) => readFile(join(root, p), 'utf8'),
    list: async () =>
      (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((d) => d.isFile())
        .map((d) =>
          join(d.parentPath, d.name)
            .slice(root.length + 1)
            .replaceAll('\\', '/'),
        ),
  };
  await exportBackup(id, backup, {
    ...reader,
    add: async (p, t) => {
      const path = join(root, p);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, t, { flag: 'wx' });
    },
  });
  const metadata = JSON.parse(await reader.read('manifest.json'));
  for (const f of metadata.from.files) {
    const bytes = await readFile(join(root, 'data', f.path));
    assert.deepEqual(bytes, Buffer.from(input.files.get(f.path), 'utf8'));
    assert.equal(f.hash, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(f.bytes, bytes.length);
  }
  assert.deepEqual(await readBackup(id, reader), input);
  await writeFile(join(root, 'data', 'extra.md'), 'extra');
  await assert.rejects(readBackup(id, reader));
  console.log('Disk backup and independent byte/hash check passed');
} finally {
  await rm(root, { recursive: true, force: true });
}
