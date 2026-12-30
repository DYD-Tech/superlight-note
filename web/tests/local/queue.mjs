import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const { chromium } = await import(
  process.env.PW_CORE ? pathToFileURL(process.env.PW_CORE) : 'playwright-core'
);
const result = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'tests/local/recovery-entry.mjs', formats: ['es'], fileName: 'lab' },
  },
});
const js = [result].flat()[0].output[0].code;
const server = createServer((req, res) => {
  if (req.url === '/lab.js') {
    res.setHeader('Content-Type', 'application/javascript');
    res.end(js);
  } else res.end('<!doctype html><title>Queue test</title>');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  const target = {
    account: 'fixture',
    app: 'synthetic',
    vault: crypto.randomUUID().replaceAll('-', ''),
    generation: 1,
  };
  async function setup(target) {
    const { openLabQueue, isolatedPuter } = await import('/lab.js');
    const dir = await navigator.storage.getDirectory();
    const paths = async (p, create) => {
      if (!p.startsWith('sl-lab-' + target.vault + '/') || p.includes('..')) throw Error('out of scope');
      const parts = p.split('/'),
        name = parts.pop();
      let d = dir;
      for (const part of parts) d = await d.getDirectoryHandle(part, { create });
      return [d, name];
    };
    const fail = (code, ms) => {
      throw { code, retryAfterMs: ms };
    };
    const fs = {
      async readdir(p) {
        const [dir] = await paths(p + '/placeholder', false);
        const list = [];
        for await (const h of dir.values()) list.push({ name: h.name });
        return window.partial ? list.slice(1) : list;
      },
      async delete(p, o) {
        if (!p.endsWith('.history') || o.recursive !== false) throw Error('unsafe delete');
        const [dir, name] = await paths(p, false);
        await dir.removeEntry(name);
        if (window.gcLost) fail('timeout');
      },
      async read(p) {
        if (window.failure === 'rate') fail('429', 60000);
        if (window.failure === 'offline') fail('offline');
        try {
          const [d, name] = await paths(p, false);
          return await (await d.getFileHandle(name)).getFile();
        } catch (e) {
          if (e.name === 'NotFoundError') fail('404');
          throw e;
        }
      },
      async write(p, text, options) {
        if (options.overwrite !== false || options.dedupeName !== false || !options.createMissingParents)
          throw Error('unsafe');
        if (window.failure === 'full') fail('storage_limit_reached');
        const [d, name] = await paths(p, true);
        try {
          await d.getFileHandle(name);
          fail('409');
        } catch (e) {
          if (e.name !== 'NotFoundError') throw e;
        }
        const out = await (await d.getFileHandle(name, { create: true })).createWritable();
        await out.write(text);
        await out.close();
        if (p.includes('/notes/')) {
          window.writes++;
          if (window.failure === 'lost') fail('timeout');
          if (window.failure === 'hang') await new Promise(() => {});
        }
        return { path: '/fixture/' + p };
      },
    };
    window.replaceFixture = async (p, text) => {
      const [dir, name] = await paths('sl-lab-' + target.vault + '/' + p, true);
      if (text === null) return dir.removeEntry(name);
      const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await stream.write(text);
      await stream.close();
    };
    window.writes = 0;
    window.target = target;
    window.remote = isolatedPuter(target, fs, () => window.target);
    window.queue = await openLabQueue(remote);
  }
  await page.evaluate(setup, target);
  await page.evaluate(async () => {
    await queue.enqueue('dir/a.md', '# 原文', 1, null);
    window.failure = 'hang';
    void queue.run();
  });
  await page.waitForFunction(() => window.writes === 1);
  await page.reload();
  await page.evaluate(setup, target);
  await page.evaluate(async () => {
    const expect = (v, label) => {
      if (!v) throw Error(label);
    };
    const state = async (p) => (await queue.list()).find((j) => j.path === p);
    const now = Date.now();
    let offset = 0;
    Date.now = () => now + offset;
    await Promise.all([queue.run(), queue.run()]);
    expect((await state('dir/a.md')).state === 'verified' && window.writes === 0, 'replay');
    const key = await queue.enqueue('dir/a.md', '# 原文', 1, null);
    expect((await queue.list()).length === 1 && key.edit === 1, 'idempotence');
    const base = (await state('dir/a.md')).expected;
    await queue.enqueue('dir/a.md', '# 修改', 2, base);
    await queue.run();
    expect(
      (await queue.list()).some((j) => j.state === 'staged') &&
        (await remote.read('notes/dir/a.md')) === '# 原文',
      'stage',
    );
    for (const [f, reason] of [
      ['lost', 'retry'],
      ['offline', 'retry'],
      ['full', 'storage'],
      ['rate', 'rate'],
    ]) {
      offset += 100000;
      const p = f + '.md';
      await queue.enqueue(p, '# ' + f, 1, null);
      window.failure = f;
      await queue.run();
      const job = await state(p);
      expect(job.pause?.reason === reason, JSON.stringify(job));
      if (f === 'lost') expect(job.state === 'uncertain', 'uncertain');
      window.failure = '';
      if (f === 'rate') {
        await queue.enqueue('next.md', 'next', 1, null);
        await queue.run(true);
        expect(
          (await state('next.md')).state === 'queued' && job.pause.until - Date.now() >= 60000,
          'rate gate',
        );
      }
      offset += 100000;
      await queue.run(true);
      expect((await state(p)).state === 'verified', 'resume ' + p);
    }
    expect(window.writes === 5, 'unexpected repeats');
    await queue.enqueue('quick.md', '# one', 1, null);
    await queue.enqueue('quick.md', '# two', 2, null);
    await queue.run();
    await queue.run();
    expect(
      (await remote.read('notes/quick.md')) === '# one' &&
        (await queue.list()).some((j) => j.path === 'quick.md' && j.key.edit === 2 && j.state === 'staged'),
      'rapid edits',
    );
    await remote.create('notes/occupied.md', 'original');
    await queue.enqueue('occupied.md', 'other', 1, null);
    await queue.run();
    expect(
      (await state('occupied.md')).state === 'conflict' &&
        (await remote.read('notes/occupied.md')) === 'original',
      'occupied',
    );
    let refused = 0;
    try {
      await queue.enqueue('../x.md', 'oops', 1, null);
    } catch {
      refused++;
    }
    target.generation++;
    try {
      await queue.run();
    } catch {
      refused++;
    }
    expect(refused === 2, 'guard');
    queue.close();
  });
  assert.equal(await page.evaluate(() => window.writes), 7);
  await page.evaluate(async () => {
    const { review, checkpoint, openCleanup, preview, restoreHistory, recoverCopy } =
      await import('/lab.js');
    target.generation--;
    const c = remote;
    const assert = (v) => {
      if (!v) throw Error('bad recovery');
    };
    const refuse = async (fn) => {
      let failed = false;
      try {
        await fn();
      } catch {
        failed = true;
      }
      assert(failed);
    };
    const q = await (await import('/lab.js')).openLabQueue(c);
    const id = (await q.list()).find((x) => x.path === 'dir/a.md' && x.key.edit === 2).key.operation;
    q.close();
    assert((await review(c, id)).state === 'stage_only');
    await replaceFixture('notes/dir/a.md', 'outside');
    assert((await review(c, id)).state === 'conflict');
    await replaceFixture('notes/dir/a.md', null);
    assert((await review(c, id)).state === 'missing');
    const targetName = 'dir/a-recovered-' + id.slice(0, 10) + '.md';
    await replaceFixture('notes/' + targetName, 'occupied');
    window.failure = 'lost';
    await refuse(() => recoverCopy(c, id));
    window.failure = '';
    const restored = await recoverCopy(c, id);
    assert(restored.state === 'recovered' && restored.target !== targetName);
    await replaceFixture('notes/' + restored.target, 'changed');
    assert(
      (await recoverCopy(c, id)).state === 'already_confirmed' &&
        (await c.read('notes/' + restored.target)) === 'changed',
    );
    const budget = { limit: 500000, reserve: 900, next: 120 };
    const docs = [];
    for (let n = 1; n <= 5; n++) {
      await replaceFixture('notes/h.md', 'v' + n);
      docs.push(await checkpoint(c, 'h.md', n, n === 1, await c.inventory(), budget));
    }
    const names = await c.inventory();
    const gc = await openCleanup(c);
    const plan = await gc.freeze(names, [], budget);
    assert(plan.candidates.length === 2);
    const hash = JSON.parse(await c.read(docs[1])).expected;
    assert((await preview(c, names, [hash], budget)).candidates.length === 1);
    await refuse(() => checkpoint(c, 'h.md', 6, false, names, { ...budget, limit: 1 }));
    window.partial = true;
    await refuse(() => gc.step(plan.id));
    window.partial = false;
    const raw = await c.read(docs[0]);
    await replaceFixture(docs[0], raw.replace('"pinned":true', '"pinned":false'));
    await refuse(() => gc.step(plan.id));
    await replaceFixture(docs[0], raw);
    window.gcLost = true;
    await refuse(() => gc.step(plan.id));
    window.gcLost = false;
    gc.close();
    const reopened = await openCleanup(c);
    assert((await reopened.step(plan.id)) === 'retired');
    assert((await reopened.step(plan.id)) === 'retired');
    assert((await reopened.step(plan.id)) === 'done');
    reopened.close();
    assert((await c.read(docs[0])) === raw);
    const arch = docs[3].slice(5, 37);
    const copy = await restoreHistory(c, arch);
    assert((await c.read('notes/' + copy.target)) === 'v4' && (await c.read('notes/h.md')) === 'v5');
    assert((await restoreHistory(c, arch)).state === 'already_confirmed');
  });
  console.log(
    'PASS conflict, deletion, copy replay, incomplete scan, damaged metadata, budget, pins, interrupted cleanup and explicit history restore',
  );
  console.log(
    'PASS isolated SDK fixture: restart after write, deduplication, stage only, lost receipt, offline, quota, rate, concurrent run, conflict and binding',
  );
} finally {
  await browser.close();
  server.close();
}
