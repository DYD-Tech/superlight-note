import { isolatedPuter, validate } from './puter-lab.ts';
import { check, digest, validId } from '../puter-sync/revisions.ts';
import { codeOf, TransportError } from '../puter-sync/worker.ts';
import { durable } from './durable.ts';

type Cloud = ReturnType<typeof isolatedPuter>;
type History = {
  v: 2;
  binding: string;
  id: string;
  path: string;
  order: number;
  expected: string;
  text: string;
  pinned: boolean;
};
type Entry = { id: string; hash: string; size: number };
type Budget = { limit: number; reserve: number; next: number };
type Batch = {
  binding: string;
  id: string;
  manifest: string[];
  protectedHashes: string[];
  candidates: Entry[];
  index: number;
  budget: Budget;
};
const bytes = (s: string) => new TextEncoder().encode(s).byteLength;
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
const sha = (s: string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const uid = () => crypto.randomUUID().replaceAll('-', '');
const absent = (e: unknown) => ['404', 'subject_does_not_exist'].includes(codeOf(e));
const collision = (e: unknown) => ['409', 'item_with_same_name_exists', 'conflict'].includes(codeOf(e));
async function optional(c: Cloud, path: string) {
  try {
    return await c.read(path);
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
}
function sync(id: string, ext: string) {
  check(validId(id));
  return 'sync/' + id + '.' + ext;
}
async function history(c: Cloud, id: string, raw: string) {
  const { checksum, ...h } = JSON.parse(raw);
  check((await digest(JSON.stringify(h))) === checksum);
  check(
    h.v === 2 &&
      h.binding === c.binding &&
      id === h.id &&
      integer(h.order) &&
      typeof h.pinned === 'boolean' &&
      typeof h.text === 'string' &&
      (await digest(h.text)) === h.expected,
  );
  validate(h.path);
  return h;
}
// Existing files never pass through create(). Compare only against verified immutable data.
async function candidate(c: Cloud, id: string) {
  const raw = await c.read(sync(id, 'json'));
  const m = JSON.parse(raw);
  check(
    m.v === 1 &&
      m.key.binding === c.binding &&
      m.key.operation === id &&
      integer(m.key.edit) &&
      (m.base === null || sha(m.base)),
  );
  validate(m.path);
  const text = await c.read(sync(id, 'md'));
  check((await digest(text)) === m.expected);
  return { path: m.path as string, expected: m.expected as string, base: m.base as string | null, text };
}
export async function review(c: Cloud, id: string) {
  const draft = await candidate(c, id);
  const remote = await optional(c, 'notes/' + draft.path);
  const actual = remote === null ? null : await digest(remote);
  c.guard();
  const state =
    actual === null
      ? 'missing'
      : actual === draft.expected
        ? 'matched'
        : actual === draft.base
          ? 'stage_only'
          : 'conflict';
  return { ...draft, remote, actual, state };
}
type Intent = { binding: string; id: string; source: string; target: string; expected: string };
function checkIntent(c: Cloud, id: string, raw: string) {
  const i: Intent = JSON.parse(raw);
  check(i.binding === c.binding && i.id === id && sha(i.expected) && i.source !== i.target);
  validate(i.source);
  validate(i.target);
  check(
    i.target === copyName(i.source, id, 0) ||
      Array.from({ length: 31 }, (_, k) => copyName(i.source, id, k + 1)).includes(i.target),
  );
  return i;
}
function copyName(path: string, id: string, n: number) {
  return path.slice(0, -3) + '-recovered-' + id.slice(0, 10) + (n ? '-' + n : '') + '.md';
}
// The exclusive intent is the one-shot permission to create a copy. After a lost
// reply all other sessions only verify; they cannot resurrect an edited/deleted copy.
export async function recoverCopy(c: Cloud, id: string) {
  const draft = await candidate(c, id);
  const claim = sync(id, 'intent'),
    done = sync(id, 'done');
  let raw = await optional(c, claim);
  let owner = false;
  if (raw === null) {
    check((await optional(c, done)) === null);
    for (let n = 0; n < 32; n++) {
      const target = copyName(draft.path, id, n);
      if ((await optional(c, 'notes/' + target)) !== null) continue;
      const value = JSON.stringify({
        binding: c.binding,
        id,
        source: draft.path,
        target,
        expected: draft.expected,
      });
      try {
        await c.create(claim, value);
        owner = true;
      } catch (e) {
        if (!collision(e)) throw e;
      }
      raw = await c.read(claim);
      if (owner) check(raw === value);
      break;
    }
  }
  check(raw !== null);
  const i = checkIntent(c, id, raw);
  check(i.source === draft.path && i.expected === draft.expected);
  const receipt = await optional(c, done);
  if (receipt !== null) {
    check(receipt === raw);
    return { state: 'already_confirmed', target: i.target };
  }
  const path = 'notes/' + i.target;
  if (owner) {
    try {
      await c.create(path, draft.text);
    } catch (e) {
      if (!collision(e)) throw e;
    }
  }
  const v = await optional(c, path);
  if (v !== draft.text) return { state: v === null ? 'uncertain' : 'occupied', target: i.target };
  try {
    await c.create(done, raw);
  } catch (e) {
    if (!collision(e)) throw e;
  }
  check((await c.read(done)) === raw);
  return { state: 'recovered', target: i.target };
}

// Caller provides an independently verified complete inventory, not merely one SDK page.
export async function preview(c: Cloud, manifest: string[], protectedHashes: string[], budget: Budget) {
  const { limit, reserve, next } = budget;
  check([limit, reserve, next].every(integer) && protectedHashes.every(sha));
  const names = [...manifest].sort();
  const verify = async () => check(JSON.stringify(await c.inventory()) === JSON.stringify(names));
  await verify();
  const keep = new Set(protectedHashes);
  const groups = new Map<string, (History & Entry)[]>();
  let used = 0;
  const records = new Map<string, string>();
  for (const name of names) {
    const raw = await c.read(name);
    used += bytes(raw);
    const [id, ext] = name.slice(5).split('.');
    check(validId(id));
    if (ext === 'history') {
      const h = await history(c, id, raw);
      const bucket = groups.get(h.path) ?? [];
      bucket.push({ ...h, size: bytes(raw), hash: await digest(raw) });
      groups.set(h.path, bucket);
    } else records.set(name, raw);
  }
  for (const [name, raw] of records) {
    const [id, ext] = name.slice(5).split('.');
    const meta = records.get(sync(id, 'json')),
      body = records.get(sync(id, 'md'));
    check(meta !== undefined && body !== undefined);
    const m = JSON.parse(meta);
    check(
      m.v === 1 &&
        m.key.operation === id &&
        m.key.binding === c.binding &&
        integer(m.key.edit) &&
        (await digest(body)) === m.expected,
    );
    validate(m.path);
    if (m.base !== null) {
      check(sha(m.base));
      keep.add(m.base);
    }
    keep.add(m.expected);
    if (ext === 'intent' || ext === 'done') {
      const i = checkIntent(c, id, raw);
      check(i.source === m.path && i.expected === m.expected && records.get(sync(id, 'intent')) === raw);
    }
  }
  const candidates: Entry[] = [];
  for (const [path, items] of groups) {
    items.sort((a, b) => b.order - a.order);
    const live = await optional(c, 'notes/' + path);
    if (live === null) continue;
    const current = await digest(live);
    if (items[0].expected !== current) continue;
    for (const [index, h] of items.entries()) {
      if (index) check(h.order !== items[index - 1].order);
      if (index >= 2 && !h.pinned && !keep.has(h.expected) && h.expected !== current)
        candidates.push({ id: h.id, size: h.size, hash: h.hash });
    }
  }
  await verify();
  const reclaimable = candidates.reduce((n, e) => n + e.size, 0);
  const peak = used + reserve + next;
  check(integer(peak));
  return { used, reclaimable, peak, paused: peak > limit, after: peak - reclaimable, candidates };
}
export async function checkpoint(
  c: Cloud,
  path: string,
  order: number,
  pinned: boolean,
  manifest: string[],
  budget: Budget,
) {
  validate(path);
  check(integer(order) && integer(budget.next));
  const text = await c.read('notes/' + path);
  const id = uid();
  const h: History = {
    v: 2,
    id,
    binding: c.binding,
    path,
    order,
    pinned,
    text,
    expected: await digest(text),
  };
  const raw = JSON.stringify({ ...h, checksum: await digest(JSON.stringify(h)) });
  const forecast = await preview(c, manifest, [], { ...budget, next: budget.next + bytes(raw) });
  if (forecast.paused) throw new TransportError('storage_limit_reached');
  check((await c.read('notes/' + path)) === text);
  const name = sync(id, 'history');
  await c.create(name, raw);
  check((await c.read(name)) === raw);
  return name;
}
// An explicit restore pins a private verified copy before any new Markdown
// is created. A concurrent history sweep cannot invalidate that operation.
export async function restoreHistory(c: Cloud, id: string) {
  check(validId(id));
  const operation = (await digest(JSON.stringify(['restore', c.binding, id]))).slice(0, 32);
  const metaName = sync(operation, 'json');
  if ((await optional(c, metaName)) === null) {
    const h = await history(c, id, await c.read(sync(id, 'history')));
    const key = { binding: c.binding, operation, edit: 0 };
    const meta = JSON.stringify({ v: 1, key, path: h.path, expected: h.expected, base: null });
    for (const [path, value] of [
      [sync(operation, 'md'), h.text],
      [metaName, meta],
    ]) {
      try {
        await c.create(path, value);
      } catch (e) {
        if (!collision(e)) throw e;
      }
      check((await c.read(path)) === value);
    }
  }
  return recoverCopy(c, operation);
}
export async function openCleanup(c: Cloud) {
  const db = await durable<Batch>('sl-cleanup-lab-v1');
  async function freeze(manifest: string[], protectedHashes: string[], budget: Budget) {
    const { candidates } = await preview(c, manifest, protectedHashes, budget);
    const id = uid();
    await db.put(id, { binding: c.binding, id, manifest, protectedHashes, candidates, index: 0, budget });
    return { id, candidates };
  }
  // Explicit one-item steps only. Never expand an approved batch on rescan.
  async function step(id: string) {
    return navigator.locks.request('sl-gc-' + c.binding, async () => {
      const b = await db.get(id);
      check(b && validId(id) && b.id === id && b.binding === c.binding && integer(b.index));
      const item = b.candidates[b.index];
      if (!item) return 'done';
      const name = sync(item.id, 'history');
      const exists = (await optional(c, name)) !== null;
      const expected = b.manifest.filter(
        (n) => !b.candidates.slice(0, b.index + (exists ? 0 : 1)).some((x) => sync(x.id, 'history') === n),
      );
      const fresh = await preview(c, expected, b.protectedHashes, b.budget);
      if (exists) {
        check(fresh.candidates.some((x) => x.id === item.id && x.hash === item.hash));
        await c.retire(item.id, item.hash);
      }
      check((await optional(c, name)) === null);
      await db.put(id, { ...b, index: b.index + 1 });
      return 'retired';
    });
  }
  return { freeze, step, close: db.close };
}
