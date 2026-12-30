import { zipSync } from 'fflate';
import { inspection, APP, classify, type Row } from './preview.ts';
import type { Puter } from '../puter.ts';
import {
  exportBackup,
  makeBackup,
  openMigrations,
  type Backup,
  type Snapshot,
  type MigrationIO,
} from './migration.ts';
import { check, digest } from './revisions.ts';
import { TransportError, codeOf } from './worker.ts';

export function snapshots(rows: Row[], vault: string, local: boolean): [Snapshot, Snapshot] {
  const source: Snapshot = {
    complete: true,
    clean: true,
    source: local ? 'notes+selected' : 'notes',
    files: new Map(),
    empty: [],
  };
  const target: Snapshot = { ...source, source: vault || 'new', files: new Map(), empty: [] };
  const states = classify(rows);
  for (const [i, row] of rows.entries()) {
    if (row.issue === 'folder' && states[i] === 'folder') {
      if (!source.empty.includes(row.path)) source.empty.push(row.path);
      continue;
    }
    if (!['reuse', 'existing', 'add'].includes(states[i]) || row.text === undefined) throw Error('review');
    const dest = row.source === 'version' ? target : source;
    dest.files.set(row.path, row.text);
  }
  if (!source.files.size) throw Error('empty');
  return [source, target];
}

export async function archive(id: string, backup: Backup) {
  const entries = new Map<string, string>();
  await exportBackup(id, backup, {
    add: async (path, value) => {
      check(!entries.has(path));
      entries.set(path, value);
    },
    list: async () => [...entries.keys()],
    read: async (path) => entries.get(path)!,
  });
  const data: Record<string, Uint8Array> = Object.create(null);
  for (const [path, text] of entries) data[path] = new TextEncoder().encode(text);
  for (const folder of backup.manifest.from.empty) data['data/' + folder + '/'] = new Uint8Array();
  // Deterministic stored ZIP. Compare the selected file directly; never unpack arbitrary archives.
  return zipSync(data, { level: 0, mtime: new Date(2000, 0, 1) });
}

export async function migration(sdk: Puter, owner: string, vault: string, files: File[], rows: Row[]) {
  const [source, target] = snapshots(rows, vault, files.length > 0);
  const binding = {
    account: owner,
    app: APP,
    vault: vault || (await digest(JSON.stringify(['initial-vault', APP, owner]))).slice(0, 32),
  };
  const { id, backup } = await makeBackup(binding, source, target);
  const count = backup.manifest.items.length;
  const reused = backup.manifest.items.filter((f) => f.reuse).length;
  const filename = 'notes-' + id.slice(0, 16) + '.zip';
  const prefix = 'note-imports-v1/' + binding.vault + '/' + id + '/';
  let verified = false;
  async function checkBackup(file: File) {
    verified = false;
    const expected = await archive(id, backup);
    if (file.size !== expected.byteLength) throw Error('backup');
    const actual = new Uint8Array(await file.arrayBuffer());
    if (!actual.every((v, i) => expected[i] === v)) throw Error('backup');
    verified = true;
  }
  async function status() {
    const db = await openMigrations();
    try {
      return await db.status(id);
    } finally {
      db.close();
    }
  }
  async function run(
    signal: AbortSignal,
    progress: NonNullable<MigrationIO['progress']>,
    auditOnly = false,
  ) {
    if (!verified && !auditOnly) throw Error('backup');
    const api = inspection(sdk, signal, () => {});
    async function account() {
      signal.throwIfAborted();
      if ((await api.who()).key !== owner) throw new TransportError('account');
      signal.throwIfAborted();
    }
    await account();
    const db = await openMigrations();
    try {
      const old = await db.status(id);
      if (auditOnly) check(old?.phase === 'committed');
      if (!old) check((await db.start(binding, source, target)) === id);
      const io: MigrationIO = {
        current: () => {
          if (!sdk.auth.isSignedIn() || sdk.appID !== APP) throw new TransportError('account');
          return binding;
        },
        progress,
        snapshots: async () => {
          await account();
          const scan = inspection(sdk, signal, () => {});
          if ((await scan.who()).key !== owner) throw new TransportError('account');
          const fresh = await scan.preview(vault, files);
          await account();
          return snapshots(fresh, vault, files.length > 0);
        },
        read: async (path) => {
          check(path.startsWith(prefix));
          try {
            const b = await sdk.fs.read(path);
            return typeof b === 'string'
              ? b
              : new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(await b.arrayBuffer());
          } catch (e) {
            if (codeOf(e) === 'not_found') throw new TransportError('404');
            throw e;
          }
        },
        create: async (path, text, options) => {
          check(
            !auditOnly &&
              verified &&
              path.startsWith(prefix) &&
              options.overwrite === false &&
              options.dedupeName === false,
          );
          await account();
          const item = await sdk.fs.write(path, text, options);
          check(item?.name === path.split('/').at(-1));
        },
      };
      return await db.run(id, binding, io, signal);
    } finally {
      db.close();
    }
  }
  return { id, count, reused, filename, status, run, checkBackup, zip: () => archive(id, backup) };
}
