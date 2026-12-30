import { durable } from './durable.ts';
import { check, digest } from '../puter-sync/revisions.ts';
import { codeOf, policy, TransportError } from '../puter-sync/worker.ts';
import { identity, openOutbox, validate, boundPuter, type Target, type SyncCloud } from './puter-lab.ts';
import type { Pause } from '../puter-sync/journal.ts';
import { compareFirst } from './first-preview.ts';
import type { Row } from '../puter-sync/preview.ts';

// The host owns the root and the atomic create operation. Never expose arbitrary paths to a remote document.
export interface LocalReplica {
  read(path: string): Promise<string | null>;
  createExclusive(path: string, text: string, binding: string): Promise<void>;
}
type Incoming = {
  id: string;
  binding: string;
  path: string;
  expected: string;
  state: 'queued' | 'applying' | 'paused' | 'conflict' | 'verified';
  pause?: Pause;
};
const hash = /^[0-9a-f]{64}$/;

type Confirmation = {
  target: Target; complete: boolean; rows: Row[]; edit: number;
  approved: { path:string; direction:'send'|'receive'; expected:string }[];
};

// A host keeps the approved paths and fingerprints under a short-lived ticket.
// No path, destination or overwrite flag is accepted by its file callbacks.
export interface HostBatch {
  current(): Target;
  readApproved(index:number): Promise<string|null>;
  receiveApproved(index:number,text:string): Promise<void>;
  signal:AbortSignal;
}

export async function dispatchHostBatch(
  confirmation:Confirmation, session:Parameters<typeof boundPuter>[1], host:HostBatch,
) {
  const approved=confirmation.approved.map(item=>({...item}));
  const target={...confirmation.target};
  const lookup=new Map(approved.map((item,i)=>[item.path,i]));
  const guard=()=>{
    host.signal.throwIfAborted();
    const current=host.current();
    if(identity(current)!==identity(target)) throw new TransportError('account');
    return current;
  };
  const index=(path:string)=>{
    guard();
    const i=lookup.get(path);
    check(i!==undefined);
    return i;
  };
  const queue=await openBoundTransfers(target,session,guard,{
    read(path){return host.readApproved(index(path))},
    async createExclusive(path,text,binding){
      const i=index(path);
      check(binding===identity(target) && approved[i].direction==='receive' &&
        await digest(text)===approved[i].expected);
      guard();
      await host.receiveApproved(i,text);
    }
  });
  try {
    return await queue.dispatch({...confirmation,target,approved},host.signal);
  } finally {
    queue.close();
  }
}

export function openBoundTransfers(target:Target,session:Parameters<typeof boundPuter>[1],current:()=>Target,local:LocalReplica) {
  return openTransfers(boundPuter(target,session,current),local);
}

export async function openTransfers(cloud: SyncCloud, local: LocalReplica) {
  cloud.guard();
  const incoming = await durable<Incoming>('sl-note-inbox-v1');
  const outgoing = await openOutbox(cloud).catch(error=>{incoming.close();throw error});
  const locked = <T>(f:()=>Promise<T>)=>navigator.locks.request('sl-queue:'+cloud.account,f);
  async function list() {
    cloud.guard();
    return (await incoming.all()).filter(x=>x.binding===cloud.binding);
  }
  async function receive(path:string, expected:string, confirmed=false) {
    validate(path);
    check(hash.test(expected));
    return locked(async()=>{
      const id = await digest(JSON.stringify([cloud.binding,path,expected]));
      cloud.guard();
      const old = await incoming.get(id);
      if (!old || (confirmed && old.state==='verified'))
        await incoming.put(id,{id,binding:cloud.binding,path,expected,state:'queued'});
      return id;
    });
  }
  async function apply(job:Incoming, signal?:AbortSignal) {
    const {path,expected,id}=job;
    const mark = (state:Incoming['state'],pause?:Pause)=>incoming.put(id,{...job,state,pause});
    try {
      validate(path);
      check(id===await digest(JSON.stringify([cloud.binding,path,expected])) && hash.test(expected));
      cloud.guard();
      const original=await local.read(path);
      if(original!==null && await digest(original)!==expected) return mark('conflict');
      const text=await cloud.read('notes/'+path);
      if(await digest(text)!==expected) return mark('conflict');
      if(signal?.aborted) return;
      if(original===null) {
        await mark('applying');
        cloud.guard();
        if(signal?.aborted) return;
        await local.createExclusive(path,text,cloud.binding);
      }
      const actual=await local.read(path);
      cloud.guard();
      if(actual===null || await digest(actual)!==expected) return mark('conflict');
      await mark('verified');
    } catch(e) {
      if(['409','conflict','item_with_same_name_exists','404','subject_does_not_exist'].includes(codeOf(e)))
        return mark('conflict');
      const retry=(e as {retryAfterMs?:number})?.retryAfterMs;
      const pause=policy(typeof retry==='number'?new TransportError(codeOf(e),retry):e,(job.pause?.failures??0)+1,Date.now());
      if(pause.reason==='rate') await outgoing.limit(pause);
      await mark('paused',pause);
    }
  }
  async function run(resume=false,signal?:AbortSignal,approved?:ReadonlySet<string>) {
    const blocked=await locked(async()=>{
      if(await outgoing.limited()) return true;
      const pending = new Set((await outgoing.list()).filter(job=>job.state!=='verified').map(job=>job.path));
      for(const job of await list()){
        if(signal?.aborted) return true;
        if(approved && !approved.has(job.id)) continue;
        if(job.state==='verified'||job.state==='conflict') continue;
        if(pending.has(job.path)) {
          await incoming.put(job.id,{...job,state:'conflict'});
          continue;
        }
        if(job.pause && (job.pause.until===null?!resume:job.pause.until>Date.now())) continue;
        await apply(job,signal);
        if(await outgoing.limited()) return true;
      }
      return false;
    });
    cloud.guard();
    const sent=blocked?await outgoing.list():await outgoing.run(resume,signal,approved);
    return {sent,received:await list()};
  }
  // The host supplies the confirmed comparison. Never resume unrelated tasks from an older preview.
  async function dispatch(confirmation:Confirmation, signal?: AbortSignal) {
    const {target,complete,edit}=confirmation;
    check(complete === true && Number.isSafeInteger(edit) && edit>=0);
    check(cloud.binding===identity(target));
    cloud.guard();
    const rows=confirmation.rows.filter(row=>row.issue!=='folder')
      .map(({path,source,hash,bytes,issue})=>({path,source,hash,bytes,issue}));
    check(rows.length<=20000);
    for(const row of rows) {
      validate(row.path);
      check((row.source==='legacy'||row.source==='local') && !row.issue &&
        !!row.hash && hash.test(row.hash) && Number.isSafeInteger(row.bytes) &&
        row.bytes>=0 && row.bytes<=20*1024*1024);
    }
    const report=compareFirst(rows,true);
    check(!report.review.length);
    const index=new Map(rows.map(row=>[row.path,row]));
    const upload=new Set(report.upload), download=new Set(report.download);
    const selected=new Set<string>();
    for(const {path,direction,expected} of confirmation.approved) {
      check(!selected.has(path) && index.get(path)?.hash===expected &&
        (direction==='send'?upload.has(path):direction==='receive' && download.has(path)));
      selected.add(path);
    }
    const ids=new Set<string>();
    const stale:string[]=[];
    for(const path of report.upload) {
      if(!selected.has(path)) continue;
      signal?.throwIfAborted();
      cloud.guard();
      const text=await local.read(path);
      if(text===null||await digest(text)!==index.get(path)!.hash) {
        stale.push(path);
        continue;
      }
      signal?.throwIfAborted();
      ids.add((await outgoing.enqueue(path,text,edit,null,true)).operation);
    }
    for(const path of report.download) {
      if(!selected.has(path)) continue;
      signal?.throwIfAborted();
      ids.add(await receive(path,index.get(path)!.hash!,true));
    }
    const result=await run(true,signal,ids);
    return {stale,conflicts:report.conflict,
      received:result.received.filter(job=>ids.has(job.id)).map(({path,state})=>({path,state})),
      sent:result.sent.filter(job=>ids.has(job.key.operation)).map(({path,state})=>({path,state}))};
  }
  return {send:outgoing.enqueue,receive,run,dispatch,close(){incoming.close();outgoing.close()}};
}
