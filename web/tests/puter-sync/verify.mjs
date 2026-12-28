import { openJournal, enqueue, scopeOf } from '../../src/puter-sync/journal.ts';
import { load, heads } from '../../src/puter-sync/revisions.ts';
import { drain, resume, TransportError } from '../../src/puter-sync/worker.ts';

// Only synthetic documents and a fake remote. Run on a disposable origin.
export async function verify(phase) {
  if (location.protocol !== 'file:' || window.puter) throw Error('Disposable file origin required');
  const b = { account: 'synthetic', app: 'note-test', vault: '1'.repeat(32) };
  const note = '2'.repeat(32),
    scope = scopeOf(b),
    root = 'notes-v1/' + b.vault + '/docs/' + note + '/';
  let db = await openJournal(),
    clock = 500,
    calls = 0,
    attempts = 0,
    writes = 0;
  const now = () => clock,
    results = [];
  const ok = (condition, label) => {
    if (!condition) throw Error(label);
    results.push(label);
  };
  const remote = localStorage;
  let fault = '',
    current = b;
  const session = {
    current: () => current,
    async read(path) {
      calls++;
      const text = remote.getItem(path);
      if (text === null) throw new TransportError('404');
      return text;
    },
    async create(path, text, options) {
      calls++;
      attempts++;
      if (options.overwrite !== false || options.dedupeName !== false) throw Error('unsafe create');
      if (fault === 'rate') throw new TransportError('429', 60000);
      if (fault === 'quota') throw new TransportError('storage_limit_reached');
      if (fault === 'credit') throw new TransportError('insufficient_funds');
      if (fault === 'offline') throw new TransportError('offline');
      if (remote.getItem(path) !== null) throw new TransportError('conflict');
      remote.setItem(path, text);
      writes++;
      if (fault === 'lost' && path.endsWith('.json')) throw new TransportError('timeout');
    },
  };
  const read = (id) => load((name) => session.read(root + name), note, id);
  const flush = () => drain(db, b, session, now);
  const add = (text, parents = [], base) => enqueue(db, b, { note, path: '笔记.md', parents, text }, base);
  const text = '# 测试🌿\r\n' + '重复文字'.repeat(200);
  try {
    if (phase === 'start') {
      ok((await db.count(scope)) === 0, 'fresh');
      const id = await add(text);
      remote.setItem('id', id);
      fault = 'lost';
      ok((await flush()).pause.reason === 'retry', 'lost response');
      ok((await db.first(scope)).revision.id === id, 'pending stable id');
      return results;
    }
    const id = remote.getItem('id');
    ok((await db.first(scope)).revision.id === id, 'reopened');
    ok((await flush()).done === 0 && calls === 0, 'cooldown survived restart');
    clock += 10000;
    ok((await flush()).done === 1 && writes === 1 && attempts === 1, 'only missing event written');
    const base = await read(id);
    ok(base.text === text, 'unicode');
    const ids = await Promise.all(['手机', '电脑', '网页'].map((s) => add(text + s, [id], base)));
    fault = 'rate';
    ok((await flush()).pause.until === clock + 60000, 'retry after');
    db.close();
    db = await openJournal();
    const before = calls;
    await resume(db, b);
    ok((await flush()).done === 0 && calls === before, 'no bypass');
    clock += 60000;
    fault = '';
    await Promise.all([flush(), flush()]);
    ok((await db.count(scope)) === 0, 'concurrent drains');
    const branches = await Promise.all(ids.map(read));
    ok(branches.every((v) => v.depth === 1) && heads([base, ...branches]).length === 3, 'three branches');
    const merged = await add(text + '合并', ids);
    fault = 'quota';
    ok((await flush()).pause.reason === 'storage', 'quota');
    fault = 'credit';
    await resume(db, b);
    ok((await flush()).pause.reason === 'credit', 'credit');
    await resume(db, b);
    fault = '';
    current = { ...b, account: 'other' };
    const n = calls;
    ok((await flush()).pause.reason === 'auth' && calls === n, 'identity');
    current = b;
    await resume(db, b);
    fault = 'offline';
    ok((await flush()).pause.reason === 'retry', 'offline');
    clock += 10000;
    fault = '';
    await flush();
    const merge = await read(merged);
    ok(heads([base, ...branches, merge])[0].id === merged, 'merge');
    let last = merge;
    for (let i = 1; i <= 5; i++) {
      const child = await add(text + i, [last.id], last);
      await flush();
      last = await read(child);
      ok(last.depth === i % 5, 'chain ' + i);
    }
    const tomb = await add(null, [last.id]);
    await flush();
    ok((await read(tomb)).text === null && (await read(last.id)).text !== null, 'delete retains history');
    const inactive = { ...b, vault: '3'.repeat(32) };
    await enqueue(db, inactive, { note, path: 'other.md', parents: [], text: 'other' });
    ok((await flush()).done === 0 && (await db.count(scopeOf(inactive))) === 1, 'vault isolation');
    const orphan = await add('needs parent', ['4'.repeat(32)]);
    ok(
      (await flush()).pause.reason === 'retry' && !remote.getItem(root + orphan + '.json'),
      'missing parent',
    );
    // Simulate arrival of the missing parent before the next retry.
    const missing = '4'.repeat(32);
    remote.setItem(
      root + missing + '.json',
      JSON.stringify({ v: 1, note, id: missing, path: '笔记.md', parents: [], kind: 'delete', hash: null }),
    );
    clock += 10000;
    ok((await flush()).done === 1, 'parent recovered');
    const collision = await add('new');
    remote.setItem(root + collision + '.md', 'foreign');
    ok((await flush()).pause.reason === 'integrity' && (await db.count(scope)) === 1, 'collision retained');
    ok(remote.getItem(root + collision + '.md') === 'foreign', 'original untouched');
    return results;
  } finally {
    db.close();
  }
}
