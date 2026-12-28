import { check, prepare, type Plan, type Revision } from './revisions.ts';

export type Item = { attempted?: boolean; seq: number; scope: string; revision: Revision; plan: Plan };
export type Pause = { reason: string; until: number | null; failures: number };
export type Binding = { account: string; app: string; vault: string };

export async function openJournal() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('superlight-note-puter-outbox', 1);
    req.onupgradeneeded = () => {
      const q = req.result.createObjectStore('pending', { keyPath: 'seq', autoIncrement: true });
      q.createIndex('scope', 'scope');
      req.result.createObjectStore('pause');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.onversionchange = () => db.close();

  // Resolve only after commit. Never hold a database transaction over a network await.
  function transact<T>(
    name: string,
    write: boolean,
    work: (s: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(name, write ? 'readwrite' : 'readonly', { durability: 'strict' });
      tx.onabort = () => reject(tx.error ?? Error('Journal aborted'));
      const req = work(tx.objectStore(name));
      tx.oncomplete = () => resolve(req.result);
    });
  }
  return {
    close: () => db.close(),
    async append(scope: string, revision: Revision, plan: Plan) {
      await transact('pending', true, (s) => s.add({ scope, revision, plan }));
    },
    first: (scope: string): Promise<Item | undefined> =>
      transact('pending', false, (s) => s.index('scope').get(scope)),
    count: (scope: string) => transact('pending', false, (s) => s.index('scope').count(scope)),
    markAttempt: (item: Item) => transact('pending', true, (s) => s.put({ ...item, attempted: true })),
    ack: (seq: number) => transact('pending', true, (s) => s.delete(seq)),
    state: (key: string): Promise<Pause | undefined> => transact('pause', false, (s) => s.get(key)),
    set: (key: string, p: Pause) => transact('pause', true, (s) => s.put(p, key)),
    clear: (key: string) => transact('pause', true, (s) => s.delete(key)),
  };
}
export type Journal = Awaited<ReturnType<typeof openJournal>>;
export async function enqueue(
  db: Journal,
  binding: Binding,
  change: Omit<Revision, 'id'>,
  base?: Parameters<typeof prepare>[1],
) {
  const scope = scopeOf(binding);
  const revision: Revision = {
    note: change.note,
    id: crypto.randomUUID().replaceAll('-', ''),
    path: change.path,
    parents: [...change.parents],
    text: change.text,
  };
  const plan = await prepare(revision, base);
  await db.append(scope, revision, plan);
  return revision.id;
}
export function scopeOf(b: Binding) {
  check([b.account, b.app, b.vault].every((v) => typeof v === 'string' && !!v.trim()));
  check(/^[a-f0-9]{32}$/.test(b.vault));
  return JSON.stringify([b.account, b.app, b.vault]);
}
