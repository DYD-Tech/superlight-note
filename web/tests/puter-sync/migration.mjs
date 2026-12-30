import { openMigrations, restore, exportBackup, readBackup } from '../../src/puter-sync/migration.ts';
import { TransportError } from '../../src/puter-sync/worker.ts';
import { openJournal } from '../../src/puter-sync/journal.ts';

export async function verify(phase) {
  if (location.protocol !== 'file:' || window.puter) throw Error('Synthetic environment required');
  const results = [];
  function ok(condition, name) {
    if (!condition) throw Error(name);
    results.push(name);
  }
  async function fails(fn, name) {
    let failed = false;
    try {
      await fn();
    } catch {
      failed = true;
    }
    ok(failed, name);
  }
  const binding = { account: 'synthetic', app: 'migration-test', vault: 'a'.repeat(32) };
  const snapshot = (source, files, empty = []) => ({
    source,
    complete: true,
    clean: true,
    files: new Map(files),
    empty,
  });
  const src = snapshot(
    'old',
    [
      ['a.md', ''],
      ['b.md', '\uFEFF---\r\ntitle: 云\r\n---\r\n# 文本 🐈\r\n'],
      ['重复.md', '同文'],
      ['目录/深层.md', 'one\ntwo\n'],
    ],
    ['空目录'],
  );
  const target = snapshot('new', [
    ['重复.md', '同文'],
    ['保留.md', 'not touched'],
  ]);
  let current = binding,
    clock = 100,
    controller = new AbortController(),
    creates = 0,
    reads = 0,
    hook = () => {},
    scan = () => [src, target];
  const store = localStorage,
    db = await openMigrations();
  const io = {
    current: () => current,
    snapshots: async () => scan(),
    async read(p) {
      reads++;
      const v = store.getItem(p);
      if (v === null) throw new TransportError('404');
      return v;
    },
    async create(p, text, opts) {
      if (
        !p.startsWith('note-imports-v1/' + binding.vault + '/') ||
        opts.overwrite !== false ||
        opts.dedupeName !== false
      )
        throw Error('unsafe path');
      if (store.getItem(p) !== null) throw new TransportError('409');
      creates++;
      store.setItem(p, text);
      hook(p);
    },
  };
  const run = (id) => db.run(id, binding, io, controller.signal, () => clock);
  const dir = (id) => 'note-imports-v1/' + binding.vault + '/' + id + '/';
  const seal = (id) => store.getItem(dir(id) + 'complete.json');
  try {
    const id = await db.start(binding, src, target);
    const backup = await db.backup(id);
    if (phase === 'import-start') {
      store.setItem('import-id', id);
      ok(backup.manifest.items.filter((x) => x.reuse).length === 1, 'reuse');
      const archive = new Map();
      const sink = {
        add: async (p, t) => {
          if (archive.has(p)) throw Error();
          archive.set(p, t);
        },
        list: async () => [...archive.keys()],
        read: async (p) => archive.get(p),
      };
      const recovered = await exportBackup(id, backup, sink);
      ok(
        recovered.empty[0] === '空目录' && [...src.files].every(([k, v]) => recovered.files.get(k) === v),
        'restore UTF-8 BOM CRLF empty files and folders',
      );
      await fails(() => exportBackup(id, backup, sink), 'no backup overwrite');
      archive.set('data/a.md', 'damage');
      await fails(() => readBackup(id, sink), 'damaged export');
      backup.files.delete('b.md');
      await fails(() => restore(id, backup), 'incomplete backup');
      hook = () => {
        if (creates === 5) throw new TransportError('timeout');
      };
      await fails(() => run(id), 'lost reply after write');
      ok((await db.status(id)).verified === 1 && !seal(id), 'durable cursor');
      return results;
    }
    ok(id === store.getItem('import-id') && (await db.list()).includes(id), 'stable restart ID');
    ok((await run(id)).pause.reason === 'retry' && !reads, 'persisted retry');
    clock = 100000;
    hook = (p) => {
      if (p.endsWith('/complete.json')) throw new TransportError('timeout');
    };
    await fails(() => run(id), 'lost commit reply');
    ok(creates === 6 && seal(id), 'only missing objects written');
    clock += 100000;
    hook = () => {};
    const pair = await Promise.all([run(id), run(id)]);
    ok(
      pair.every((x) => x.phase === 'committed') && creates === 6,
      'concurrent replay verifies without writes',
    );
    const first = backup.manifest.items[0];
    const path = dir(id) + 'docs/' + first.note + '/' + first.id + '.md';
    store.setItem(path, 'changed');
    await fails(() => run(id), 'sealed corruption detected');
    ok(store.getItem(path) === 'changed' && creates === 6, 'foreign data preserved');
    store.removeItem(path);
    await fails(() => run(id), 'missing sealed data rejected');
    ok(store.getItem(path) === null && creates === 6, 'sealed batch immutable');
    clock += 100000;
    store.setItem(path, '');
    ok((await run(id)).phase === 'committed', 'revalidate after restoration');
    await fails(() => db.start(binding, { ...src, complete: false }, target), 'incomplete scan');
    await fails(() => db.start(binding, { ...src, clean: false }, target), 'dirty source');
    for (const bad of ['../escape.md', 'A.md', 'a.md/nested.md', 'CON.md', 'image.png', 'bad.md.']) {
      await fails(
        () => db.start(binding, snapshot('bad', [...src.files, [bad, 'x']]), target),
        'reject ' + bad,
      );
    }
    await fails(() => db.start(binding, src, snapshot('new', [['a.md', 'changed']])), 'target conflict');
    await fails(
      () => db.run(id, { ...binding, account: 'other' }, io, controller.signal),
      'misbound restore',
    );
    const next = { ...src, source: 'another' };
    scan = () => [next, target];
    const second = await db.start(binding, next, target);
    current = { ...binding, account: 'other' };
    await fails(() => run(second), 'account switched');
    current = binding;
    hook = () => controller.abort();
    await fails(() => run(second), 'cancel after create');
    ok(!seal(second), 'cancel leaves batch unpublished');
    controller = new AbortController();
    hook = (p) => {
      if (p.endsWith('.md')) throw new TransportError('429', 60000);
    };
    await fails(() => run(second), 'rate limited');
    clock += 50000;
    ok((await run(second)).pause.reason === 'rate', 'retry-after');
    clock += 50000;
    hook = () => {
      throw new TransportError('413');
    };
    await fails(() => run(second), 'quota');
    ok((await db.status(second)).pause.reason === 'storage', 'storage pause');
    hook = () => {
      next.files.set('a.md', 'late edit');
    };
    await fails(() => run(second), 'source drift');
    ok(!seal(second) && (await db.status(second)).pause.reason === 'replan', 'no seal after change');
    next.files.set('a.md', '');
    hook = () => {};
    const dest = { ...target, files: new Map(target.files) };
    dest.files.set('c.md', 'late');
    scan = () => [next, dest];
    await fails(() => run(second), 'target drift');
    scan = () => [next, target];
    ok((await run(second)).phase === 'committed', 'resumed after recheck');
    const thirdSrc = { ...src, source: 'repair' };
    const third = await db.start(binding, thirdSrc, target);
    scan = () => [thirdSrc, target];
    const entry = (await db.backup(third)).manifest.items[0];
    const body = dir(third) + 'docs/' + entry.note + '/' + entry.id + '.md';
    let removed = false;
    hook = (p) => {
      if (!removed && p.includes('/events/')) {
        removed = true;
        store.removeItem(body);
      }
    };
    const before = creates;
    ok(
      (await run(third)).phase === 'committed' && store.getItem(body) === '' && creates - before === 12,
      'repair only missing staged body',
    );
    const last = { ...src, source: 'wrong bytes' };
    const fourth = await db.start(binding, last, target);
    scan = () => [last, target];
    hook = (p) => {
      if (p.endsWith('.md')) store.setItem(p, 'foreign');
    };
    await fails(() => run(fourth), 'reject mismatched readback');
    ok(
      !seal(fourth) && (await db.status(fourth)).pause.reason === 'integrity',
      'unverified data invisible',
    );
    const journal = await openJournal();
    try {
      ok(!(await journal.count(backup.manifest.scope)), 'no outbox entries');
    } finally {
      journal.close();
    }
    return results;
  } finally {
    db.close();
  }
}
