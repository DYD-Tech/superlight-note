import { InvalidRevision, check, load, validId } from './revisions.ts';
import { scopeOf, type Binding, type Item, type Journal, type Pause } from './journal.ts';

// The caller supplies a session pinned to this account and app, never a global token.
export interface Session {
  current(): Binding;
  read(path: string): Promise<string>;
  create(
    path: string,
    content: string,
    options: { overwrite: false; dedupeName: false; createMissingParents: true },
  ): Promise<unknown>;
}
export class TransportError extends Error {
  code: string;
  retryAfterMs: number;
  constructor(code: string, retryAfterMs = 0) {
    super(code);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}
export function codeOf(e: unknown): string {
  if (e instanceof InvalidRevision || e instanceof SyntaxError) return 'integrity';
  const x = e as { code?: string; error?: { code?: string }; status?: number };
  return String(x?.code ?? x?.error?.code ?? x?.status ?? 'unknown');
}
export function policy(error: unknown, failures: number, now: number): Pause {
  const code = codeOf(error);
  const stopped = (reason: string) => ({ reason, failures, until: null });
  if (['401', '403', 'auth', 'account'].includes(code)) return stopped('auth');
  if (['413', 'storage_limit_reached'].includes(code)) return stopped('storage');
  if (['402', 'insufficient_funds'].includes(code)) return stopped('credit');
  if (code === 'integrity') return stopped('integrity');
  const limited = ['429', 'too_many_requests'].includes(code);
  if (
    !limited &&
    !['timeout', 'offline', 'network', 'subject_does_not_exist', '404', '408'].includes(code) &&
    !/^5\d\d$/.test(code)
  )
    return stopped('unclassified');
  const delay = Math.min(32000, 2000 * 2 ** Math.min(4, failures - 1));
  const wait =
    error instanceof TransportError && Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : 0;
  return {
    reason: limited ? 'rate' : 'retry',
    failures,
    until: now + Math.max(wait, delay + Math.floor((Math.random() * delay) / 4)),
  };
}

export async function publish(item: Item, b: Binding, session: Session) {
  const { revision: r, plan } = item;
  check(validId(r.note) && validId(r.id));
  const root = 'notes-v1/' + b.vault + '/';
  const dir = root + 'docs/' + r.note + '/';
  const guard = () => {
    if (scopeOf(session.current()) !== item.scope) throw new TransportError('account');
  };
  const read = async (path: string) => {
    guard();
    const value = await session.read(path);
    guard();
    return value;
  };
  async function put(path: string, text: string) {
    guard();
    if (item.attempted) {
      try {
        const existing = await read(path);
        check(existing === text);
        if (path.startsWith(dir)) cache.set(path.slice(dir.length), existing);
        return;
      } catch (e) {
        if (!['404', 'subject_does_not_exist'].includes(codeOf(e))) throw e;
      }
      guard();
    }
    try {
      await session.create(path, text, { overwrite: false, dedupeName: false, createMissingParents: true });
    } catch (e) {
      // Existing immutable objects may be from an earlier attempt that lost its reply.
      if (!['conflict', 'item_with_same_name_exists', '409'].includes(codeOf(e))) throw e;
    }
    const stored = await read(path);
    check(stored === text);
    if (path.startsWith(dir)) cache.set(path.slice(dir.length), stored);
  }
  // Parent data is immutable. Reuse validated bytes within this attempt only.
  const cache = new Map<string, string>();
  const readVersion = async (name: string) => {
    const hit = cache.get(name);
    if (hit !== undefined) return hit;
    const value = await read(dir + name);
    cache.set(name, value);
    return value;
  };
  const planned = await load(
    async (name) => {
      if (name === r.id + '.json') return plan.record;
      if (name === r.id + '.md') {
        check(plan.body !== undefined);
        return plan.body;
      }
      return readVersion(name);
    },
    r.note,
    r.id,
  );
  check(planned.text === r.text && planned.path === r.path && planned.parents.join() === r.parents.join());
  // A merge, deletion or checkpoint must not confirm if a parent is missing.
  if (plan.body !== undefined || r.text === null) {
    for (const parent of r.parents) {
      await load(readVersion, r.note, parent);
      cache.clear();
    }
  }
  if (plan.body !== undefined) await put(dir + r.id + '.md', plan.body);
  await put(dir + r.id + '.json', plan.record);
  const restored = await load(readVersion, r.note, r.id);
  check(
    restored.text === r.text && restored.path === r.path && restored.parents.join() === r.parents.join(),
  );
  await put(root + 'events/' + r.id + '.json', JSON.stringify({ v: 1, note: r.note, id: r.id }));
  guard();
}

// One worker per origin and account. No timer or background work on import.
// The host schedules the next attempt at "until". Each call runs a bounded batch.
export async function drain(db: Journal, binding: Binding, session: Session, now = Date.now, budget = 8) {
  const b = { ...binding },
    scope = scopeOf(b);
  const account = JSON.stringify([b.account, b.app]);
  return navigator.locks.request('note-sync:' + account, async () => {
    let done = 0;
    for (; done < budget; done++) {
      const global = await db.state(account);
      const local = await db.state(scope);
      for (const pause of [global, local]) {
        if (pause && (pause.until === null || pause.until > now())) return { done, pause };
      }
      const item = await db.first(scope);
      if (!item) break;
      // Durable before any network I/O, including a browser exit before the first reply.
      if (!item.attempted) await db.markAttempt(item);
      try {
        await publish(item, b, session);
      } catch (e) {
        const limited = ['429', 'too_many_requests'].includes(codeOf(e));
        const key = limited ? account : scope;
        const pause = policy(e, ((limited ? global : local)?.failures ?? 0) + 1, now());
        await db.set(key, pause);
        return { done, pause };
      }
      await db.ack(item.seq);
      if (global) await db.clear(account);
      if (local) await db.clear(scope);
    }
    return { done, pause: null };
  });
}
export async function resume(db: Journal, binding: Binding) {
  const key = scopeOf(binding);
  const account = JSON.stringify([binding.account, binding.app]);
  await navigator.locks.request('note-sync:' + account, async () => {
    const state = await db.state(key);
    if (state?.until === null) await db.clear(key);
  });
}
