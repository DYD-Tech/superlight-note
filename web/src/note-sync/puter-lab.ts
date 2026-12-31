import type { PuterFS } from '../puter';
import { scopeOf, type Binding, type Pause } from '../puter-sync/journal.ts';
import { check, digest, validId } from '../puter-sync/revisions.ts';
import { TransportError, codeOf, policy } from '../puter-sync/worker.ts';
import { advance, plan, type Task, type Event } from './policy.ts';
import { durable } from './durable.ts';
import type {Publish} from './publish.ts';

export type Target = Binding & { generation: number };
export function identity(b: Target) {
  check(Number.isSafeInteger(b.generation) && b.generation >= 0);
  return JSON.stringify([scopeOf(b), b.generation]);
}
export function validate(path: string) {
  check(
    path.length <= 1024 &&
      /\.md$/i.test(path) &&
      path
        .split('/')
        .every((p) => p && p === p.trim() && !p.startsWith('.') && !/[\\:*?"<>|%\x00-\x1f]/.test(p)),
  );
}
const missing = (e: unknown) => ['404', 'subject_does_not_exist'].includes(codeOf(e));
const exists = (e: unknown) => ['409', 'item_with_same_name_exists', 'conflict'].includes(codeOf(e));

// Supply an account-pinned SDK instance. No global auth, delete or overwrite API.
export function isolatedPuter(
  target: Target,
  fs: Pick<PuterFS, 'read' | 'write'> & Partial<Pick<PuterFS, 'delete' | 'readdir'>>,
  current: () => Target,
) {
  return transport(target, fs, current, 'sl-lab-' + target.vault + '/', 'sync/');
}

// The caller must pin both the session and the already verified auxiliary namespace.
// An arbitrary account-global SDK object must never be treated as an active binding.
export function boundPuter(
  target:Target,
  fs:Pick<PuterFS,'read'|'write'> & { current(): Binding },
  current:()=>Target,
) {
  const scope=scopeOf(target);
  const {account,binding,guard,read,create}=transport(target,fs,()=>{
    const active=current();
    if(scopeOf(fs.current())!==scope) throw new TransportError('account');
    return active;
  },'','sync/v1/'+target.vault+'/');
  return {account,binding,guard,read,create};
}

function transport(
  target: Target,
  fs: Pick<PuterFS, 'read' | 'write'> & Partial<Pick<PuterFS, 'delete' | 'readdir'>>,
  current: () => Target,
  root:string,
  aux:string,
) {
  const binding = identity(target);
  const account = target.account;
  function guard() {
    if (identity(current()) !== binding) throw new TransportError('account');
  }
  async function call<T>(work: () => Promise<T>) {
    guard();
    let timer: number | undefined;
    try {
      const result = await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new TransportError('timeout')), 30000);
        }),
      ]);
      guard();
      return result;
    } finally {
      clearTimeout(timer);
    }
  }
  function location(path: string) {
    if (path.startsWith('notes/')) validate(path.slice(6));
    else check(/^sync\/[a-f0-9]{32}\.(md|json|history|intent|done)$/.test(path));
    return root + (path.startsWith('sync/') ? aux + path.slice(5) : path);
  }
  async function read(path: string) {
    const value = await call(() => fs.read(location(path)));
    if (typeof value === 'string') return value;
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await value.arrayBuffer());
  }
  async function create(path: string, text: string) {
    const dest = location(path);
    const options = { overwrite: false, dedupeName: false, createMissingParents: true };
    const result = await call(() => fs.write(dest, text, options));
    if (result.path !== dest && !result.path?.endsWith('/' + dest)) throw new TransportError('integrity');
  }
  async function inventory() {
    check(fs.readdir);
    const items = await call(() => fs.readdir!(root + 'sync'));
    const names = items.map((f) => {
      check(!f.isDir && !f.is_dir);
      return location('sync/' + f.name).slice(root.length);
    });
    check(new Set(names).size === names.length);
    return names.sort();
  }
  async function retire(id: string, expected: string) {
    check(validId(id) && fs.delete);
    const path = 'sync/' + id + '.history';
    check((await digest(await read(path))) === expected);
    await call(() => fs.delete!(location(path), { recursive: false }));
  }
  return { account, binding, guard, read, create, inventory, retire };
}

type Job = Task & {
  // Immutable receipt observed when editing began. Never infer it on restart.
  parent?: string;
  path: string;
  text: string;
  base: string | null;
  suppliedBase: string | null;
  created: number;
  failures: number;
  pause?: Pause;
};
type Store = Job | { limit: Pause };

// Called only after fresh, equal local and remote Markdown reads. This records
// convergence, never attribution of a cloud write. Keep the recovery snapshot.
export async function reconcileStaged(target:Target, matches:ReadonlyArray<{path:string;base:string;expected:string}>,
  active:()=>boolean, database='sl-note-outbox-v1') {
  if(!matches.length)return;
  const binding=identity(target);
  const byPath=new Map(matches.map(m=>[m.path,m]));
  check(byPath.size===matches.length);
  await navigator.locks.request('sl-queue:'+target.account,async()=>{
    check(active());
    const db=await durable<Store>(database);
    try{
      for(const job of await db.all()){
        if(!('key' in job)||job.key.binding!==binding||job.state!=='staged'||
           job.plan!=='stage_only'||job.parent)continue;
        const m=byPath.get(job.path);
        if(!m||m.base!==job.base||m.expected!==job.expected)continue;
        const observed=await digest(job.text);
        const next=advance(job,job.key,'managed_readback_ok',observed);
        check(active()&&validId(job.key.operation)&&next.state==='verified');
        await db.put(job.key.operation,{...job,...next});
      }
    }finally{db.close()}
  });
}
type Cloud = ReturnType<typeof isolatedPuter>;
const uuid = () => crypto.randomUUID().replaceAll('-', '');
export async function openLabQueue(cloud: Cloud) {
  return openQueue(cloud, 'sl-isolated-puter-queue-v1');
}
export type SyncCloud = Pick<Cloud,'account'|'binding'|'guard'|'read'|'create'>;
export async function openOutbox(cloud: SyncCloud, database = 'sl-note-outbox-v1') {
  const { enqueue, list, run, limited, limit, publish, close } = await openQueue(cloud, database);
  return { enqueue, list, run, limited, limit, publish, close };
}
async function openQueue(cloud: SyncCloud, database: string) {
  const db = await durable<Store>(database);
  const rateKey = 'rate:' + cloud.account;
  const locked = <T>(fn: () => Promise<T>) => navigator.locks.request('sl-queue:' + cloud.account, fn);
  async function list() {
    cloud.guard();
    return (await db.all())
      .filter((x): x is Job => 'key' in x && x.key.binding === cloud.binding)
      .sort(
        (a, b) => a.path.localeCompare(b.path, 'en', { sensitivity: 'variant' }) || a.key.edit - b.key.edit,
      );
  }
  async function enqueue(path: string, text: string, edit: number, base: string | null, confirmed=false, parent?: string, push=false) {
    validate(path);
    check(parent === undefined || (validId(parent) && base !== null && !confirmed));
    check(
      Number.isSafeInteger(edit) && edit >= 0 && typeof text === 'string' && !/[\ud800-\udfff]/u.test(text),
    );
    check(base === null || /^[a-f0-9]{64}$/.test(base));
    const expected = await digest(text);
    return locked(async () => {
      cloud.guard();
      const jobs = (await list()).filter((j) => j.path === path);
      // A fresh approval may resume the identical pending create, never a different edit.
      const pending=jobs.filter(j=>j.state!=='verified').at(-1);
      if(confirmed && base!==null && pending){
        check(pending.plan==='stage_only' && pending.state!=='conflict' && !pending.parent);
        if(pending.base===base&&pending.expected===expected)return pending.key;
        // A newer local save may supersede an unsubmitted draft. Keep the
        // old snapshot for recovery. The version ticket still fences a PUT.
        check(push && pending.key.edit<edit);
      }
      if(confirmed && pending?.plan==='create_only' && pending.expected===expected &&
         pending.suppliedBase===base && pending.state!=='conflict') return pending.key;
      const same = jobs.find((j) => j.key.edit === edit);
      if (same) {
        check(same.expected === expected && same.suppliedBase === base && same.parent === parent);
        return same.key;
      }
      check(jobs.every((j) => j.key.edit < edit));
      // Another edit can arrive while a new note is being created. It may never issue a second create.
      const predecessor = jobs.at(-1);
      const baseline =
        base ?? (predecessor?.plan === 'create_only' ? predecessor.expected : (predecessor?.base ?? null));
      const key = { binding: cloud.binding, operation: uuid(), edit };
      const job: Job = {
        key,
        path,
        text,
        base: baseline,
        suppliedBase: base,
        ...(parent === undefined ? {} : { parent }),
        expected,
        created: Date.now(),
        state: 'queued',
        plan: plan(null, baseline, expected, baseline, true),
        failures: 0,
      };
      check(job.plan === 'create_only' || job.plan === 'stage_only');
      await db.put(key.operation, job);
      return key;
    });
  }
  async function process(job: Job) {
    const { key, path, text, expected, base } = job;
    const id = key.operation;
    const record = 'sync/' + id + '.json',
      body = 'sync/' + id + '.md',
      dest = 'notes/' + path;
    const meta = JSON.stringify({ v: 1, key, path, expected, base });
    async function move(event: Event, observed?: string) {
      const next = advance(job, key, event, observed);
      check(next !== job);
      const updated = { ...job, ...next, pause: undefined };
      await db.put(id, updated);
      job = updated;
    }
    async function immutable(name: string, value: string) {
      try {
        check((await cloud.read(name)) === value);
        return;
      } catch (e) {
        if (!missing(e)) throw e;
      }
      try {
        await cloud.create(name, value);
      } catch (e) {
        if (!exists(e)) throw e;
      }
      check((await cloud.read(name)) === value);
    }
    try {
      cloud.guard();
      validate(path);
      check(
        validId(id) &&
          key.binding === cloud.binding &&
          (await digest(text)) === expected &&
          job.plan === plan(null, base, expected, base, true),
      );
      if (job.state === 'paused') await move('resume');
      if (job.state === 'queued') await move('start');
      if (job.state === 'staging') {
        await immutable(body, text);
        await immutable(record, meta);
        if (job.plan === 'stage_only') {
          try {
            const observed = await digest(await cloud.read(dest));
            if (observed !== base) {
              await move('diverged');
              return;
            }
          } catch (e) {
            if (!missing(e)) throw e;
            await move('diverged');
            return;
          }
        }
        await move('snapshot_ok', expected);
        if (job.plan === 'stage_only') return;
      }
      if (job.state === 'sending') await move('timeout');
      check((await cloud.read(record)) === meta && (await cloud.read(body)) === text);
      if (job.state === 'staged') {
        try {
          await cloud.read(dest);
          await move('diverged');
          return;
        } catch (e) {
          if (!missing(e)) throw e;
        }
        await move('dispatch');
        try {
          await cloud.create(dest, text);
        } catch (e) {
          if (exists(e)) {
            await move('diverged');
            return;
          }
          throw e;
        }
        await move('receipt');
      }
      const observed = await digest(await cloud.read(dest));
      cloud.guard();
      await move('readback_ok', observed);
    } catch (e) {
      const failures = job.failures + 1;
      const retry = (e as { retryAfterMs?: number })?.retryAfterMs;
      const pause = policy(
        typeof retry === 'number' ? new TransportError(codeOf(e), retry) : e,
        failures,
        Date.now(),
      );
      const next = advance(job, key, 'pause');
      if (pause.reason === 'rate') await db.put(rateKey, { limit: pause });
      await db.put(id, { ...job, ...next, pause, failures });
    }
  }
  async function limited() {
    const gate = await db.get(rateKey);
    return !!gate && 'limit' in gate && (gate.limit.until ?? 0) > Date.now();
  }
  async function limit(pause: Pause) {
    await db.put(rateKey, {limit: pause});
  }
  async function run(resume = false, signal?: AbortSignal, approved?: ReadonlySet<string>) {
    return locked(async () => {
      cloud.guard();
      const blocked = new Set<string>();
      for (const job of await list()) {
        if (signal?.aborted) break;
        cloud.guard();
        if (await limited()) break;
        if (job.state === 'verified' || (job.state === 'staged' && job.plan === 'stage_only')) continue;
        if (approved && !approved.has(job.key.operation)) continue;
        if (blocked.has(job.path)) continue;
        blocked.add(job.path);
        if (job.state === 'conflict') continue;
        if (job.pause && (job.pause.until === null ? !resume : job.pause.until > Date.now())) continue;
        await process(job);
      }
      return list();
    });
  }
  // Only explicitly approved push jobs can replace an original. Never promote
  // a legacy stage on a background queue drain.
  async function publish(id:string, submit:Publish, read:(path:string)=>Promise<string|null>){
    return locked(async()=>{
      cloud.guard();
      const job=await db.get(id);
      check(job&&'key' in job&&job.key.binding===cloud.binding&&validId(id)&&job.key.operation===id&&
        job.plan==='stage_only'&&!job.parent&&job.base&&job.state==='staged'&&!await limited());
      const {path,text,base,expected}=job;
      check(await cloud.read('sync/'+id+'.md')===text&&await digest(text)===expected);
      check(await cloud.read('sync/'+id+'.json')===JSON.stringify({v:1,key:job.key,path,expected,base}));
      await submit({operation:id,path,text,base,expected},async()=>await read(path)===text);
      const body=await cloud.read('notes/'+path);
      const next=advance(job,job.key,'managed_readback_ok',await digest(body));
      check(body===text&&next.state==='verified');
      cloud.guard();
      await db.put(id,{...job,...next});
      return next.state;
    });
  }
  // Only the isolated adapter can commit a managed edit. Keep the local writer
  // lock through dispatch so a newer edit cannot be accepted between checks.
  async function commitEdit(id: string, submit: () => Promise<string>) {
    return locked(async () => {
      cloud.guard();
      const job = await db.get(id);
      check(job && 'key' in job && job.key.binding === cloud.binding &&
        job.key.operation === id && job.plan === 'stage_only' && job.parent && validId(job.parent));
      if (job.state !== 'staged' || await limited()) return 'wait';
      const result = await submit();
      if (result !== 'verified') return result;
      const body = await cloud.read('notes/' + job.path);
      const next = advance(job, job.key, 'managed_readback_ok', await digest(body));
      if (body !== job.text || next.state !== 'verified') return 'changed_after_commit';
      cloud.guard();
      await db.put(id, { ...job, ...next });
      return result;
    });
  }
  return { enqueue, list, run, limited, limit, publish, commitEdit, close: db.close };
}
