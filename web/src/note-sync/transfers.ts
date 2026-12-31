import { durable } from './durable.ts';
import { check, digest } from '../puter-sync/revisions.ts';
import { codeOf, policy, TransportError } from '../puter-sync/worker.ts';
import { identity, openOutbox, validate, boundPuter, type Target, type SyncCloud } from './puter-lab.ts';
import type { Pause } from '../puter-sync/journal.ts';
import { compareFirst } from './first-preview.ts';
import type { Row } from '../puter-sync/preview.ts';
import type { Publish } from './publish.ts';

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
  issued?: boolean;
  approvals?: string[];
};
const hash = /^[0-9a-f]{64}$/;
const ticketId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function validHistory(job:Incoming) {
  check(['queued','applying','paused','conflict','verified'].includes(job.state) &&
    (job.issued===undefined || typeof job.issued==='boolean') &&
    (job.approvals===undefined || (Array.isArray(job.approvals) &&
      job.approvals.every(id=>typeof id==='string'&&ticketId.test(id)) &&
      new Set(job.approvals).size===job.approvals.length)));
}

export type Approval={path:string; direction:'send'|'receive'|'stage'|'push'; expected:string;base?:string}
type Confirmation = {
  target: Target; complete: boolean; rows: Row[]; edit: number; approval?: string;
  approved: Approval[];
  publish?: Publish;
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

export function openBoundTransfers(target:Target,session:Parameters<typeof boundPuter>[1],current:()=>Target,local:LocalReplica,stores?:{inbox:string;outbox:string}) {
  return openTransfers(boundPuter(target,session,current),local,stores);
}

export async function openTransfers(cloud: SyncCloud, local: LocalReplica, stores?:{inbox:string;outbox:string}) {
  cloud.guard();
  const incoming = await durable<Incoming>(stores?.inbox??'sl-note-inbox-v1');
  const outgoing = await openOutbox(cloud,stores?.outbox).catch(error=>{incoming.close();throw error});
  const locked = <T>(f:()=>Promise<T>)=>navigator.locks.request('sl-queue:'+cloud.account,f);
  async function list() {
    cloud.guard();
    return (await incoming.all()).filter(x=>x.binding===cloud.binding);
  }
  async function receive(path:string, expected:string, confirmed=false, approval?:string) {
    validate(path);
    check(hash.test(expected));
    return locked(async()=>{
      const id = await digest(JSON.stringify([cloud.binding,path,expected]));
      cloud.guard();
      const old = await incoming.get(id);
      if(old){validHistory(old);check(old.id===id && old.path===path && old.expected===expected && old.binding===cloud.binding)}
      if(approval!==undefined) check(confirmed && ticketId.test(approval));
      if(!old) {
        await incoming.put(id,{id,binding:cloud.binding,path,expected,state:'queued',issued:false,approvals:approval?[approval]:[]});
      } else if(confirmed) {
        const seen=old.approvals??[];
        // Replaying any old ticket cannot re-arm a newer decision.
        if(approval && seen.includes(approval) && seen.at(-1)!==approval) throw Error('expired approval');
        const fresh=!!approval && !seen.includes(approval);
        const approvals=fresh?[...seen,approval!]:seen;
        if(fresh && old.approvals && (old.state==='verified'||old.state==='conflict'))
          await incoming.put(id,{id,binding:cloud.binding,path,expected,state:'queued',issued:false,approvals});
        else if(old.state==='verified')
          await incoming.put(id,{...old,state:'applying',issued:true,approvals});
        else if(fresh)await incoming.put(id,{...old,approvals});
      }
      return id;
    });
  }
  async function apply(job:Incoming, signal?:AbortSignal) {
    const {path,expected,id}=job;
    const mark = (state:Incoming['state'],pause?:Pause)=>incoming.put(id,{...job,state,pause});
    try {
      validate(path);
      validHistory(job);
      check(id===await digest(JSON.stringify([cloud.binding,path,expected])) && hash.test(expected));
      cloud.guard();
      const original=await local.read(path);
      if(original!==null && await digest(original)!==expected) return mark('conflict');
      if(original===null && (job.issued===true || job.state==='applying' ||
          (job.issued===undefined && job.state==='paused')))return mark('conflict');
      const text=await cloud.read('notes/'+path);
      if(await digest(text)!==expected) return mark('conflict');
      if(signal?.aborted) return;
      if(original===null) {
        job={...job,issued:true};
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
    const localHashes=new Map(rows.filter(r=>r.source==='local').map(r=>[r.path,r.hash]));
    const remoteHashes=new Map(rows.filter(r=>r.source==='legacy').map(r=>[r.path,r.hash]));
    for(const {path,direction,expected,base} of confirmation.approved) {
      if(direction==='stage'||direction==='push'){
        check(direction!=='push'||!!confirmation.publish);
        check(!selected.has(path)&&!!base&&hash.test(base)&&expected!==base&&
          localHashes.get(path)===expected&&remoteHashes.get(path)===base);
        selected.add(path);
        continue;
      }
      check(!selected.has(path) && index.get(path)?.hash===expected &&
        (direction==='send'?upload.has(path):direction==='receive' && download.has(path)));
      selected.add(path);
    }
    const ids=new Set<string>();
    const pushes=new Set<string>();
    const stale:string[]=[];
    for(const {path,direction,expected,base} of confirmation.approved){
      if(direction!=='stage'&&direction!=='push')continue;
      signal?.throwIfAborted();
      const text=await local.read(path);
      if(text===null||await digest(text)!==expected||await digest(await cloud.read('notes/'+path))!==base){
        stale.push(path);
        continue;
      }
      signal?.throwIfAborted();
      const key=await outgoing.enqueue(path,text,edit,base!,true,undefined,direction==='push');
      ids.add(key.operation);
      if(direction==='push')pushes.add(key.operation);
    }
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
      ids.add(await receive(path,index.get(path)!.hash!,true,confirmation.approval));
    }
    const result=await run(true,signal,ids);
    for(const job of result.sent){
      if(!pushes.has(job.key.operation)||job.state!=='staged')continue;
      signal?.throwIfAborted();
      job.state=await outgoing.publish(job.key.operation,confirmation.publish!,path=>local.read(path));
    }
    return {stale,conflicts:report.conflict,
      received:result.received.filter(job=>ids.has(job.id)).map(({path,state})=>({path,state})),
      sent:result.sent.filter(job=>ids.has(job.key.operation)).map(({path,state})=>({path,state}))};
  }
  return {send:outgoing.enqueue,receive,run,dispatch,close(){incoming.close();outgoing.close()}};
}
