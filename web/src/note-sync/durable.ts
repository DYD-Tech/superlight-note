// Resolve after durable commit. Open distinct databases for drafts and the isolated sync lab.
export async function durable<T>(name: string) {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('entries');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  db.onversionchange = () => db.close();
  function run<V>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<V>) {
    return new Promise<V>((ok, fail) => {
      const tx = db.transaction('entries', mode, { durability: 'strict' });
      tx.onabort = () => fail(tx.error ?? Error('Commit aborted'));
      const request = work(tx.objectStore('entries'));
      tx.oncomplete = () => ok(request.result);
    });
  }
  return {
    close: () => db.close(),
    put: (key: string, value: T) => run('readwrite', (s) => s.put(value, key)),
    remove: (key: string) => run('readwrite', (s) => s.delete(key)),
    get: (key: string): Promise<T | undefined> => run('readonly', (s) => s.get(key)),
    all: (): Promise<T[]> => run('readonly', (s) => s.getAll()),
  };
}
