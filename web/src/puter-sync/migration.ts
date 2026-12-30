import { check, digest, prepare, load, validId } from './revisions.ts';
import { safe } from './preview.ts';
import { scopeOf, type Binding, type Pause } from './journal.ts';
import { publish, policy, codeOf, TransportError, type Session } from './worker.ts';

// No SDK, queue subscription, activation or delete capability. Inputs are complete,
// clean snapshots. The host must reject partial scans, dirty editors and unresolved branches.
export type Snapshot = {
  complete: true;
  clean: true;
  source: string;
  files: Map<string, string>;
  empty: string[];
};
type Entry = { path: string; hash: string; bytes: number };
type Inventory = { source: string; files: Entry[]; empty: string[] };
type Manifest = {
  v: 1;
  scope: string;
  from: Inventory;
  target: Inventory;
  items: (Entry & { note: string; id: string; reuse: boolean })[];
};
export type Backup = { manifest: Manifest; files: Map<string, string> };
type Progress = { verified: number; phase: 'staging' | 'checking' | 'committed'; pause?: Pause };
export interface MigrationIO extends Session {
  progress?: (phase: 'staging' | 'checking' | 'finalizing', verified: number, total: number) => void;
  snapshots(): Promise<[Snapshot, Snapshot]>;
}

const json = JSON.stringify;
const key = (path: string) => path.normalize('NFC').toLowerCase();
function validateTree(files: string[], empty: string[]) {
  const seen = new Map<string, string>(),
    leaves = new Set<string>();
  for (const path of [...files, ...empty]) {
    check(safe(path) && !/[\ud800-\udfff]/u.test(path));
    const parts = path.split('/');
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? prefix + '/' + part : part;
      const k = key(prefix);
      check(!leaves.has(k) && (!seen.has(k) || seen.get(k) === prefix));
      if (prefix === path) {
        check(!seen.has(k));
        leaves.add(k);
      }
      seen.set(k, prefix);
    }
  }
}
async function inventory(input: Snapshot): Promise<Inventory> {
  check(
    input.complete === true &&
      input.clean === true &&
      typeof input.source === 'string' &&
      !!input.source.trim(),
  );
  const paths = [...input.files.keys()].sort(),
    empty = [...input.empty].sort();
  validateTree(paths, empty);
  const files: Entry[] = [];
  for (const path of paths) {
    const text = input.files.get(path);
    check(typeof text === 'string' && /\.md$/i.test(path) && !/[\ud800-\udfff]/u.test(text));
    const bytes = new TextEncoder().encode(text).length;
    check(bytes <= 20 * 1024 * 1024);
    files.push({ path, bytes, hash: await digest(text) });
  }
  return { source: input.source, files, empty };
}
function jobId(manifest: Manifest) {
  return digest(json(manifest));
}
async function plan(scope: string, from: Inventory, target: Inventory): Promise<Manifest> {
  const known = new Map(target.files.map((f) => [f.path, f.hash]));
  const paths = new Set([...known.keys(), ...from.files.map((f) => f.path)]);
  validateTree([...paths], [...new Set([...target.empty, ...from.empty])]);
  const items = [];
  for (const f of from.files) {
    const reuse = known.has(f.path);
    if (reuse && known.get(f.path) !== f.hash) throw Error('destination conflict');
    const note = (await digest(json(['note', scope, from.source, f.path]))).slice(0, 32);
    const id = (await digest(json(['initial', note, f.hash]))).slice(0, 32);
    items.push({ ...f, note, id, reuse });
  }
  return { v: 1, scope, from, target, items };
}
// The exported Markdown payloads are unchanged, including BOM, CRLF and zero bytes.
export async function restore(id: string, backup: Backup): Promise<Snapshot> {
  const { manifest: m, files } = structuredClone(backup);
  check((await jobId(m)) === id);
  const snapshot: Snapshot = {
    source: m.from.source,
    complete: true,
    clean: true,
    empty: m.from.empty,
    files,
  };
  const from = await inventory(snapshot);
  check(json(await plan(m.scope, from, m.target)) === json(m));
  return snapshot;
}

// Export to a new, empty location. The destination must implement create-only
// writes. An interrupted export is invalid until its manifest is present.
type Archive = { list(): Promise<string[]>; read(path: string): Promise<string> };
export async function readBackup(id: string, archive: Archive) {
  const m: Manifest = JSON.parse(await archive.read('manifest.json'));
  check((await jobId(m)) === id);
  const files = new Map<string, string>();
  for (const f of m.from.files) {
    check(safe(f.path) && /\.md$/i.test(f.path));
    files.set(f.path, await archive.read('data/' + f.path));
  }
  const expected = ['manifest.json', ...Array.from(files.keys(), (p) => 'data/' + p)].sort();
  check(json((await archive.list()).sort()) === json(expected));
  return restore(id, { manifest: m, files });
}
export async function exportBackup(
  id: string,
  b: Backup,
  archive: Archive & { add(path: string, text: string): Promise<void> },
) {
  const copy = structuredClone(b);
  await restore(id, copy);
  check((await archive.list()).length === 0);
  for (const [name, text] of copy.files) {
    await archive.add('data/' + name, text);
    check((await archive.read('data/' + name)) === text);
  }
  await archive.add('manifest.json', json(copy.manifest));
  return readBackup(id, archive);
}

export async function makeBackup(binding: Binding, source: Snapshot, destination: Snapshot) {
  const scope = scopeOf(binding),
    [src, dst] = structuredClone([source, destination]);
  const manifest = await plan(scope, await inventory(src), await inventory(dst));
  return { id: await jobId(manifest), backup: { manifest, files: src.files } };
}

export async function openMigrations() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('superlight-note-imports', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('backup');
      req.result.createObjectStore('progress');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.onversionchange = () => db.close();
  function transaction<T>(write: boolean, body: (tx: IDBTransaction) => IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['backup', 'progress'], write ? 'readwrite' : 'readonly', {
        durability: write ? 'strict' : 'default',
      });
      tx.onabort = () => reject(tx.error ?? Error('transaction aborted'));
      try {
        const req = body(tx);
        tx.oncomplete = () => resolve(req.result);
      } catch (e) {
        tx.abort();
        reject(e);
      }
    });
  }
  const get = <T>(store: string, id: string): Promise<T | undefined> =>
    transaction(false, (tx) => tx.objectStore(store).get(id));
  const status = (id: string) => get<Progress>('progress', id);
  const save = (id: string, p: Progress) =>
    transaction(true, (tx) => tx.objectStore('progress').put(p, id));
  async function backup(id: string) {
    const b = await get<Backup>('backup', id);
    check(b);
    await restore(id, b);
    return b;
  }
  async function start(binding: Binding, source: Snapshot, destination: Snapshot) {
    const { id, backup: copy } = await makeBackup(binding, source, destination);
    return navigator.locks.request('note-import:' + id, async () => {
      if (!(await status(id))) {
        await transaction(true, (tx) => {
          tx.objectStore('backup').add(copy, id);
          return tx.objectStore('progress').add({ verified: 0, phase: 'staging' }, id);
        });
      }
      await backup(id);
      return id;
    });
  }
  async function run(id: string, binding: Binding, io: MigrationIO, signal: AbortSignal, now = Date.now) {
    const b = { ...binding },
      scope = scopeOf(b);
    return navigator.locks.request('note-sync:' + json([b.account, b.app]), { signal }, async () => {
      const { manifest: m, files } = await backup(id);
      check(m.scope === scope);
      const progress = await status(id);
      check(
        progress &&
          Number.isInteger(progress.verified) &&
          progress.verified >= 0 &&
          progress.verified <= m.items.length,
      );
      if (progress.pause?.until && progress.pause.until > now()) return progress;
      const guard = () => {
        signal.throwIfAborted();
        if (scopeOf(io.current()) !== scope) throw new TransportError('account');
      };
      const prefix = 'note-imports-v1/' + b.vault + '/' + id + '/';
      const root = 'notes-v1/' + b.vault + '/';
      const map = (p: string) => {
        check(p.startsWith(root));
        return prefix + p.slice(root.length);
      };
      const read = async (p: string) => {
        guard();
        const value = await io.read(p);
        guard();
        return value;
      };
      const stage: Session = {
        current: () => {
          guard();
          return b;
        },
        read: (p) => read(map(p)),
        create: async (p, value, opts) => {
          guard();
          await io.create(map(p), value, opts);
          guard();
        },
      };
      async function unchanged() {
        guard();
        const [src, dst] = structuredClone(await io.snapshots());
        guard();
        if (json(await inventory(src)) !== json(m.from) || json(await inventory(dst)) !== json(m.target))
          throw new TransportError('snapshot_changed');
      }
      const marker = prefix + 'complete.json',
        seal = json({ v: 1, manifest: id, count: m.items.length });
      async function matches(path: string, expected: string) {
        try {
          check((await read(path)) === expected);
          return true;
        } catch (e) {
          if (['404', 'subject_does_not_exist'].includes(codeOf(e))) return false;
          throw e;
        }
      }
      async function immutable(path: string, text: string) {
        if (await matches(path, text)) return;
        guard();
        try {
          await io.create(path, text, { overwrite: false, dedupeName: false, createMissingParents: true });
        } catch (e) {
          if (!['409', 'conflict', 'item_with_same_name_exists'].includes(codeOf(e))) throw e;
        }
        check((await read(path)) === text);
      }
      async function stageItem(i: number) {
        const { note, id: rev, path, reuse } = m.items[i];
        if (reuse) return;
        check(validId(note) && validId(rev));
        const revision = { note, id: rev, path, text: files.get(path)!, parents: [] };
        await publish(
          { revision, scope, seq: i, attempted: true, plan: await prepare(revision) },
          b,
          stage,
        );
      }
      async function verifyItem(i: number) {
        const { note, id: rev, path, hash } = m.items[i];
        const dir = prefix + 'docs/' + note + '/';
        const record = await read(dir + rev + '.json');
        const expected = await prepare({ note, id: rev, path, parents: [], text: files.get(path)! });
        check(record === expected.record);
        const v = await load(
          (name) => (name === rev + '.json' ? Promise.resolve(record) : read(dir + name)),
          note,
          rev,
        );
        check(!v.parents.length && v.path === path && v.text === files.get(path) && v.hash === hash);
        check((await read(prefix + 'events/' + rev + '.json')) === json({ v: 1, note, id: rev }));
      }
      async function audit(sealed: boolean) {
        check((await read(prefix + 'manifest.json')) === json(m));
        for (let i = 0; i < m.items.length; i++) {
          guard();
          io.progress?.('checking', i, m.items.length);
          if (m.items[i].reuse) continue;
          try {
            await verifyItem(i);
          } catch (error) {
            // A checkpoint is a hint. Repair only explicitly missing uncommitted
            // objects. Never replace conflicting bytes or change a sealed batch.
            if (sealed || !['404', 'subject_does_not_exist'].includes(codeOf(error))) throw error;
            if (await matches(marker, seal)) throw error;
            io.progress?.('staging', i, m.items.length);
            await stageItem(i);
            await verifyItem(i);
          }
        }
      }
      try {
        const sealed = await matches(marker, seal);
        if (!sealed) {
          check(progress.phase !== 'committed');
          await unchanged();
          await immutable(prefix + 'manifest.json', json(m));
          for (let i = progress.verified; i < m.items.length; i++) {
            guard();
            io.progress?.('staging', i, m.items.length);
            await stageItem(i);
            progress.verified = i + 1;
            await save(id, { verified: i + 1, phase: 'staging' });
          }
          progress.phase = 'checking';
          await save(id, { phase: 'checking', verified: m.items.length });
        }
        await audit(sealed);
        io.progress?.('finalizing', m.items.length, m.items.length);
        await unchanged();
        if (!sealed) await immutable(marker, seal);
        if (!(await matches(marker, seal))) throw new TransportError('404');
        guard();
        const done: Progress = { phase: 'committed', verified: m.items.length };
        await save(id, done);
        return done;
      } catch (e) {
        if (!signal.aborted) {
          const pause = policy(e, (progress.pause?.failures ?? 0) + 1, now());
          if (codeOf(e) === 'snapshot_changed') pause.reason = 'replan';
          await save(id, { ...progress, pause });
        }
        throw e;
      }
    });
  }
  return {
    start,
    backup,
    status,
    run,
    close: () => db.close(),
    list: () => transaction(false, (tx) => tx.objectStore('progress').getAllKeys()),
  };
}
