import {check,digest,validId} from '../puter-sync/revisions.ts';
import {durable} from './durable.ts';
import {safe,APP} from '../puter-sync/preview.ts';
import {codeOf} from '../puter-sync/worker.ts';
import type {Puter} from '../puter.ts';
import {packArchive,type ArchiveBackend,type ArchivePlan} from './intent-archive.ts';
const uid=()=>crypto.randomUUID().replaceAll('-','');
const encoder=new TextEncoder();
const size=(s:string)=>encoder.encode(s).length;
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const pathOK=(s:unknown):s is string=>typeof s==='string'&&safe(s)&&s.length<=1024&&/\.md$/i.test(s)&&!s.split('/').some(p=>p.startsWith('.'));
const absent=(e:unknown)=>['404','not_found','subject_does_not_exist'].includes(codeOf(e));
const occupied=(e:unknown)=>['409','conflict','item_with_same_name_exists'].includes(codeOf(e));
export type Change='register'|'edit'|'rename'|'delete'|'resolve';
type Version={kind:Change; id:string;scope:string;device:string;note:string;parents:string[];path:string;text:string|null;hash:string|null;origin:string;originHash:string;pin:boolean};
type Device={kind:'device';id:string;scope:string;device:string};
type Ack={kind:'ack';id:string;scope:string;device:string;seen:string[]};
export type Entry=Version|Device|Ack;
type Envelope={v:1;entry:Entry;checksum:string};
type Stored={scope:string;key:string;record?:string;device?:string;known?:string[];pending?:boolean;cache?:[string,string][];physical?:PhysicalPlan;archive?:ArchivePlan;archiveRaw?:string;archiveIssued?:boolean};
export type PhysicalPlan={operation:string;scope:string;manifest:string;roster:string;source:string;target:string|null;expected:string};
// A verified backend must atomically fence ledger manifest, device roster, source bytes,
// and absent destination. It must durably record the operation ID/result with the mutation.
// Ordinary SDK writes, client locks or check-then-delete do not satisfy this contract.
export interface PhysicalBackend {
  proof:'atomic-manifest-roster-source-target-v1';
  roster(scope:string):Promise<{complete:boolean;token:string;devices:string[]}>;
  commit(plan:PhysicalPlan):Promise<'verified'|'rejected'>;
  receipt(operation:string):Promise<'verified'|'rejected'|'unknown'>;
}
export type LedgerIO={scope:string;guard():Promise<void>;list():Promise<string[]>;get(id:string):Promise<string|null>;create(id:string,raw:string):Promise<void>;original(path:string):Promise<string|null>;physical?:PhysicalBackend;archive?:ArchiveBackend};
const isVersion=(e:Entry):e is Version=>!['device','ack'].includes(e.kind);
const unique=(ids:string[])=>Array.isArray(ids)&&ids.every(validId)&&new Set(ids).size===ids.length;
async function decode(raw:string,id:string,scope:string):Promise<Entry>{
  check(size(raw)<=21*1024*1024);
  const env:Envelope=JSON.parse(raw), e=env.entry;
  check(env.v===1&&e?.id===id&&validId(id)&&e.scope===scope&&validId(e.device)&&await digest(JSON.stringify(e))===env.checksum);
  if(e.kind==='device'){check(e.id===e.device);return e}
  if(e.kind==='ack'){check(unique(e.seen)&&e.seen.length<=5000);return e}
  check(['register','edit','rename','delete','resolve'].includes(e.kind)&&validId(e.note)&&unique(e.parents)&&e.parents.length<=256&&pathOK(e.path)&&pathOK(e.origin)&&hex(e.originHash)&&typeof e.pin==='boolean');
  check(e.text===null?e.hash===null:typeof e.text==='string'&&size(e.text)<=20*1024*1024&&!/[\ud800-\udfff]/u.test(e.text)&&await digest(e.text)===e.hash);
  return e;
}
export type Graph={entries:Map<string,Entry>;versions:Map<string,Version>;notes:Map<string,Version[]>;heads:Map<string,Version[]>;devices:Set<string>;acks:Map<string,Set<string>>;used:number;manifest:string};
export async function graph(records:Map<string,string>,scope:string):Promise<Graph>{
  const entries=new Map<string,Entry>(),versions=new Map<string,Version>(),devices=new Set<string>(),acks=new Map<string,Set<string>>(),notes=new Map<string,Version[]>(),heads=new Map<string,Version[]>(),used=[...records.values()].reduce((a,s)=>a+size(s),0);
  check(records.size<=5000&&used<=64*1024*1024);
  for(const [id,raw] of records){const e=await decode(raw,id,scope);entries.set(id,e);if(e.kind==='device')devices.add(e.device);else if(isVersion(e))versions.set(id,e)}
  for(const e of entries.values()){
    check(devices.has(e.device));
    if(e.kind==='ack'){
      const set=acks.get(e.device)??new Set<string>();
      for(const id of e.seen){check(versions.has(id));set.add(id)}
      acks.set(e.device,set);
    }else if(isVersion(e)){
      const all=notes.get(e.note)??[];all.push(e);notes.set(e.note,all);
    }
  }
  for(const [note,all] of notes){
    const parents=new Set<string>(),visiting=new Set<string>(),visited=new Set<string>();
    async function visit(v:Version){
      if(visited.has(v.id))return;
      check(!visiting.has(v.id));visiting.add(v.id);
      const ps=v.parents.map(id=>{const p=versions.get(id);check(p&&p.note===note&&p.origin===v.origin);return p});
      if(!ps.length)check(v.kind==='register'&&v.origin===v.path&&v.text!==null&&v.hash===v.originHash&&note===(await digest(JSON.stringify([scope,v.origin]))).slice(0,32));
      else{
        check(v.kind!=='register');
        if(v.kind!=='resolve'){
          check(ps.length===1);const p=ps[0];
          check(v.originHash===p.originHash);
          if(v.kind==='rename')check(v.hash!==null&&v.hash===p.hash&&v.path!==p.path);
          if(v.kind==='delete')check(v.text===null&&v.path===p.path&&p.text!==null);
          if(v.kind==='edit')check(v.text!==null&&p.text!==null&&v.path===p.path);
        }else check(ps.length>=2&&ps.some(p=>p.hash===v.hash&&p.path===v.path&&p.originHash===v.originHash));
      }
      for(const p of ps){parents.add(p.id);await visit(p)}
      visiting.delete(v.id);visited.add(v.id);
    }
    for(const v of all)await visit(v);
    for(const v of all)if(v.kind==='resolve'){
      // A merge may only select a seen independent branch, not an ancestor of another parent.
      const ancestors=new Set<string>(),walk=(id:string)=>{for(const p of versions.get(id)!.parents)if(!ancestors.has(p)){ancestors.add(p);walk(p)}};
      for(const id of v.parents)walk(id);
      check(!v.parents.some(id=>ancestors.has(id)));
    }
    heads.set(note,all.filter(v=>!parents.has(v.id)).sort((a,b)=>a.id.localeCompare(b.id)));
  }
  return {entries,versions,notes,heads,devices,acks,used,manifest:await digest(JSON.stringify([...records.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([id,raw])=>[id,raw])))};
}
const unchanged=(a:Version,b:Version)=>a.path===b.path&&a.hash===b.hash;
export function review(g:Graph){
  const paths=new Map<string,Set<string>>(),collisions=new Set<string>();
  for(const [note,tips] of g.heads)for(const v of tips)if(v.text!==null){const key=v.path.normalize('NFC').toLowerCase(),set=paths.get(key)??new Set();set.add(note);paths.set(key,set)}
  for(const set of paths.values())if(set.size>1)for(const id of set)collisions.add(id);
  return [...g.heads].map(([note,tips])=>({note,tips,conflict:tips.length>1&&!tips.every(t=>unchanged(t,tips[0]))||collisions.has(note)}));
}
export function retention(g:Graph,limit:number,reserve:number,next:number){
  check([limit,reserve,next].every(n=>Number.isSafeInteger(n)&&n>=0));
  const protectedIds=new Set<string>();
  for(const versions of g.notes.values()){
    // Ancestors closest to every tip; all branches and explicitly pinned revisions remain.
    for(const v of versions)if(v.pin||v.kind==='delete'||v.kind==='resolve')protectedIds.add(v.id);
    for(const tip of g.heads.get(versions[0].note)??[]){protectedIds.add(tip.id);for(const id of tip.parents)protectedIds.add(id)}
    if((g.heads.get(versions[0].note)?.length??0)>1)for(const v of versions)protectedIds.add(v.id);
  }
  const eligible=[...g.versions.values()].filter(v=>v.text!==null&&!protectedIds.has(v.id)&&[...g.devices].every(d=>g.acks.get(d)?.has(v.id)));
  const peak=g.used+reserve+next;
  check(Number.isSafeInteger(peak));
  return {used:g.used,peak,paused:peak>limit,reviewable:eligible.map(v=>v.id),reviewableBytes:eligible.reduce((n,v)=>n+size(v.text!),0),reclaimable:0,reason:'no-atomic-delete-or-complete-device-roster'};
}
export async function openLedger(io:LedgerIO,dbName='sl-note-intent-ledger-v1'){
  check(hex(io.scope));const db=await durable<Stored>(dbName);let device='';
  const prefix=io.scope+':';
  const lock=<T>(f:()=>Promise<T>)=>navigator.locks.request('sl-intent:'+io.scope,f);
  await lock(async()=>{const old=await db.get(prefix+'device');device=old?.device??uid();check(validId(device));if(!old)await db.put(prefix+'device',{scope:io.scope,key:'device',device})});
  async function scan(){
    await io.guard();
    const names=await io.list();check(unique(names)&&names.length<=5000);
    const old=await db.get(prefix+'known');check(!old||old.scope===io.scope&&unique(old.known!));
    // An omitted previously observed version/device/ack disables mutations. Recovery never trusts a partial listing.
    check((old?.known??[]).every(id=>names.includes(id)));
    const raw=new Map<string,string>();let bytes=0;
    for(const id of names){const r=await io.get(id);check(r!==null);bytes+=size(r);check(bytes<=64*1024*1024);raw.set(id,r)}
    await io.guard();
    for(const [id,previous] of old?.cache??[])check(raw.get(id)===previous);
    const g=await graph(raw,io.scope);
    // A second listing fences unstable/incomplete inventories. Still not a global lock.
    check(JSON.stringify([...names].sort())===JSON.stringify((await io.list()).sort()));
    await db.put(prefix+'known',{scope:io.scope,key:'known',known:[...names].sort(),cache:[...raw]});
    return g;
  }
  async function put(e:Entry,localOnly=false){
    const record=JSON.stringify({v:1,entry:e,checksum:await digest(JSON.stringify(e))});
    await decode(record,e.id,io.scope);
    const cache=await db.get(prefix+'known');
    const jobs=(await db.all()).filter(x=>x.scope===io.scope&&x.pending);
    const total=(cache?.cache??[]).reduce((n,[,v])=>n+size(v),0)+jobs.reduce((n,j)=>n+size(j.record!),0)+size(record);
    check(total<=64*1024*1024-64*1024&&new Set([...(cache?.known??[]),...jobs.map(x=>x.key.slice((prefix+'job:').length)),e.id]).size<=5000);
    const key=prefix+'job:'+e.id;
    const old=await db.get(key);
    check(!old||old.record===record);
    if(!old)await db.put(key,{scope:io.scope,key,record,pending:true});
    if(!localOnly)await publish(e.id,record,key);
    return e.id;
  }
  async function publish(id:string,record:string,key:string){
    await io.guard();
    const found=await io.get(id);
    if(found===null){try{await io.create(id,record)}catch(e){if(!occupied(e))throw e}}
    check(await io.get(id)===record);await io.guard();
    const old=await db.get(prefix+'known');const known=new Set(old?.known??[]);known.add(id);
    await db.put(prefix+'known',{...old,scope:io.scope,key:'known',known:[...known].sort()});
    await db.put(key,{scope:io.scope,key,record,pending:false});
  }
  async function enroll(g:Graph){
    if(!g.devices.has(device))await put({kind:'device',id:device,scope:io.scope,device});
  }
  async function cached(){
    const old=await db.get(prefix+'known');check(old?.cache);
    return graph(new Map(old.cache),io.scope);
  }
  async function pending(){return (await db.all()).filter(x=>x.scope===io.scope&&x.pending===true).length}
  // Local-only emergency export: a service failure, incomplete scan or account revocation
  // cannot make pending original bytes inaccessible. The caller explicitly requests a file.
  async function recoveryExport(){return lock(async()=>{
    const all=(await db.all()).filter(s=>s.scope===io.scope&&s.key.startsWith(prefix+'job:')&&typeof s.record==='string');
    const rows=[];
    for(const s of all){
      const id=s.key.slice((prefix+'job:').length);
      let valid=false;try{await decode(s.record!,id,io.scope);valid=true}catch{}
      rows.push({id,pending:s.pending===true,valid,record:s.record});
    }
    return JSON.stringify({format:'sl-note-intent-recovery-v1',scope:io.scope,device,rows},null,2);
  })}
  async function queueChange(note:string,parent:string,kind:'rename'|'delete',target:string,manifest:string){return lock(async()=>{
    const g=await cached(),p=g.versions.get(parent);
    check(g.manifest===manifest&&p&&p.note===note&&p.text!==null&&g.devices.has(device)&&g.heads.get(note)?.some(v=>v.id===parent)&&pathOK(target));
    check(kind==='delete'?target===p.path:kind==='rename'&&target!==p.path);
    if(kind==='rename')check(!review(g).some(x=>x.note!==note&&x.tips.some(v=>v.text!==null&&v.path.normalize('NFC').toLowerCase()===target.normalize('NFC').toLowerCase())));
    // The actual observed parent and verified full text remain fixed during disconnect.
    // This only queues a logical proposal, not permission to change the original.
    return put({kind,id:uid(),scope:io.scope,device,note,parents:[parent],path:target,text:kind==='delete'?null:p.text,hash:kind==='delete'?null:p.hash,origin:p.origin,originHash:p.originHash,pin:false},true);
  })}
  async function resume(){return lock(async()=>{
    await io.guard();
    await scan();
    // No fresh user intent is synthesized. Only byte-for-byte persisted operations are retried.
    const jobs=(await db.all()).filter(x=>x.scope===io.scope&&x.pending===true);
    jobs.sort((a,b)=>Number(JSON.parse(b.record!).entry.kind==='device')-Number(JSON.parse(a.record!).entry.kind==='device'));
    for(const s of jobs){
      check(typeof s.record==='string');const id=s.key.slice((prefix+'job:').length);const e=await decode(s.record,id,io.scope);check(e.device===device);
      await publish(id,s.record,s.key);
    }
    return scan();
  })}
  async function register(path:string,expected:string,manifest:string){return lock(async()=>{
    const g=await scan();check(g.manifest===manifest&&pathOK(path)&&hex(expected));
    const note=(await digest(JSON.stringify([io.scope,path]))).slice(0,32);
    check(!g.notes.has(note)&&!review(g).some(x=>x.tips.some(v=>v.text!==null&&v.path.normalize('NFC').toLowerCase()===path.normalize('NFC').toLowerCase())));
    const text=await io.original(path);check(text!==null&&await digest(text)===expected&&size(text)<=20*1024*1024);
    await enroll(g);
    return put({kind:'register',id:uid(),scope:io.scope,device,note,parents:[],path,text,hash:expected,origin:path,originHash:expected,pin:true});
  })}
  async function change(note:string,parent:string,kind:'rename'|'delete'|'edit',target:string,text:string|null,manifest:string){return lock(async()=>{
    const g=await scan();check(g.manifest===manifest);const p=g.versions.get(parent);check(p&&p.note===note&&p.text!==null&&g.heads.get(note)?.some(v=>v.id===parent));
    check(pathOK(target));
    if(kind==='rename'){
      check(target!==p.path&&text===p.text&&await io.original(target)===null);
      check(!review(g).some(x=>x.note!==note&&x.tips.some(v=>v.text!==null&&v.path.normalize('NFC').toLowerCase()===target.normalize('NFC').toLowerCase())));
    }
    if(kind==='delete')check(target===p.path&&text===null);
    if(kind==='edit')check(target===p.path&&typeof text==='string'&&size(text)<=20*1024*1024);
    // External original edits are not interpreted as ledger edits/deletions.
    const original=await io.original(p.origin);check(original!==null&&await digest(original)===p.originHash);
    await enroll(g);
    return put({kind,id:uid(),scope:io.scope,device,note,parents:[parent],path:target,text,hash:text===null?null:await digest(text),origin:p.origin,originHash:p.originHash,pin:false});
  })}

  // A real, scoped and durably recorded user mutation. The caller proves the native
  // shared baseline separately. Never infer deletion from absence; never alter the raw original.
  async function explicit(event:{id:string;kind:'rename'|'delete';path:string;target:string|null;expected:string}, allowRegister:boolean){return lock(async()=>{
    check(validId(event.id)&&pathOK(event.path)&&hex(event.expected));
    check(event.kind==='delete'?event.target===null:event.kind==='rename'&&pathOK(event.target)&&event.target!==event.path);
    let g=await scan();
    const job=await db.get(prefix+'job:'+event.id);
    if(job){
      check(job.record);
      const e=await decode(job.record,event.id,io.scope);
      check(isVersion(e)&&e.kind===event.kind&&e.path===(event.target??event.path)&&e.parents.length===1);
      const parent=g.versions.get(e.parents[0]);check(parent&&parent.path===event.path&&parent.hash===event.expected);
      if(job.pending)await publish(event.id,job.record,prefix+'job:'+event.id);
      g=await scan();check(g.versions.has(event.id));return event.id;
    }
    const already=g.versions.get(event.id);
    if(already){
      const parent=g.versions.get(already.parents[0]);
      check(already.kind===event.kind&&already.path===(event.target??event.path)&&already.parents.length===1&&parent?.path===event.path&&parent.hash===event.expected);
      return event.id;
    }
    let candidates=review(g).filter(row=>row.tips.some(v=>v.path===event.path||v.origin===event.path));
    if(!candidates.length){
      check(allowRegister);
      const note=(await digest(JSON.stringify([io.scope,event.path]))).slice(0,32);
      const text=await io.original(event.path);
      check(text!==null&&await digest(text)===event.expected&&size(text)<=20*1024*1024);
      await enroll(g);
      await put({kind:'register',id:uid(),scope:io.scope,device,note,parents:[],path:event.path,text,hash:event.expected,origin:event.path,originHash:event.expected,pin:true});
      g=await scan();candidates=review(g).filter(row=>row.note===note);
    }
    check(candidates.length===1&&!candidates[0].conflict);
    const tips=candidates[0].tips;
    // For concurrent identical delete/rename, record our stable ID as a sibling
    // against the exact common parent, not against an inferred new path.
    let parent=tips.length===1&&tips[0].path===event.path&&tips[0].hash===event.expected?tips[0]:undefined;
    if(!parent){
      check(tips.length>0&&tips.every(v=>v.kind===event.kind&&v.path===(event.target??event.path)&&v.parents.length===1&&v.parents[0]===tips[0].parents[0]));
      parent=g.versions.get(tips[0].parents[0]);check(parent&&parent.path===event.path&&parent.hash===event.expected);
    }
    check(parent.text!==null);
    const raw=await io.original(parent.origin);check(raw!==null&&await digest(raw)===parent.originHash);
    if(event.target!==null){
      check(await io.original(event.target)===null);
      check(!review(g).some(row=>row.note!==parent!.note&&row.tips.some(v=>v.text!==null&&v.path.normalize('NFC').toLowerCase()===event.target!.normalize('NFC').toLowerCase())));
    }
    await enroll(g);
    await put({kind:event.kind,id:event.id,scope:io.scope,device,note:parent.note,parents:[parent.id],path:event.target??event.path,text:event.kind==='delete'?null:parent.text,hash:event.kind==='delete'?null:parent.hash,origin:parent.origin,originHash:parent.originHash,pin:false});
    g=await scan();check(g.versions.has(event.id));return event.id;
  })}
  async function resolve(note:string,parents:string[],selected:string,manifest:string){return lock(async()=>{
    const g=await scan(),p=g.versions.get(selected);check(g.manifest===manifest&&unique(parents)&&parents.length>=2&&p&&p.note===note&&parents.includes(selected));
    check(JSON.stringify([...parents].sort())===JSON.stringify(g.heads.get(note)?.map(v=>v.id).sort()));
    await enroll(g);
    return put({...p,kind:'resolve',id:uid(),device,parents:[...parents].sort(),pin:true});
  })}
  async function acknowledge(manifest:string){return lock(async()=>{
    const g=await scan();check(g.manifest===manifest);
    await enroll(g);
    const seen=[...g.versions.keys()].sort(), before=g.acks.get(device);
    if(seen.every(id=>before?.has(id)))return;
    return put({kind:'ack',id:uid(),scope:io.scope,device,seen});
  })}
  async function physicalPlan(note:string,manifest:string){
    const provider=io.physical;
    if(!provider||provider.proof!=='atomic-manifest-roster-source-target-v1')return {state:'blocked' as const,reason:'atomic-backend-unavailable'};
    const g=await scan(),tips=g.heads.get(note);
    check(g.manifest===manifest&&tips?.length===1);
    const tip=tips[0];
    check((tip.kind==='rename'||tip.kind==='delete')&&!review(g).some(x=>x.note===note&&x.conflict));
    const roster=await provider.roster(io.scope);
    check(roster.complete&&roster.token&&unique(roster.devices)&&JSON.stringify([...roster.devices].sort())===JSON.stringify([...g.devices].sort()));
    check(roster.devices.every(id=>g.acks.get(id)?.has(tip.id)));
    const raw=await io.original(tip.origin);
    check(raw!==null&&await digest(raw)===tip.originHash);
    const target=tip.kind==='delete'?null:tip.path;
    if(target!==null)check(target!==tip.origin&&tip.hash===tip.originHash&&await io.original(target)===null);
    return {state:'ready' as const,plan:{operation:tip.id,scope:io.scope,manifest,roster:roster.token,source:tip.origin,target,expected:tip.originHash}};
  }
  async function applyPhysical(note:string,manifest:string){return lock(async()=>{
    const provider=io.physical;
    if(!provider||provider.proof!=='atomic-manifest-roster-source-target-v1')return 'blocked' as const;
    const g=await scan(),tips=g.heads.get(note);
    check(g.manifest===manifest&&tips?.length===1);
    const replay=await db.get(prefix+'physical:'+tips[0].id);
    if(replay?.physical){await io.guard();return provider.receipt(tips[0].id)}
    const outcome=await physicalPlan(note,manifest);
    if(outcome.state==='blocked')return outcome.state;
    const plan=outcome.plan,key=prefix+'physical:'+plan.operation;
    const old=await db.get(key);
    if(old)return provider.receipt(plan.operation);
    await db.put(key,{scope:io.scope,key,physical:plan});
    await io.guard();
    // No blind retry after an unknown outcome. Re-read the authoritative receipt.
    try{return await provider.commit(plan)}catch{return await provider.receipt(plan.operation)}
  })}
  async function physicalReceipt(operation:string){
    check(validId(operation));const old=await db.get(prefix+'physical:'+operation);
    check(old?.physical&&io.physical?.proof==='atomic-manifest-roster-source-target-v1');await io.guard();
    return io.physical.receipt(operation);
  }
  async function archivePlan(ids:string[],manifest:string){
    const provider=io.archive;
    if(!provider||provider.proof!=='atomic-manifest-roster-archive-delete-v1')return {state:'blocked' as const,reason:'atomic-archive-backend-unavailable'};
    check(unique(ids)&&ids.length>0&&hex(manifest));
    const g=await scan();check(g.manifest===manifest);
    const roster=await provider.roster(io.scope);
    check(roster.complete&&roster.token&&unique(roster.devices)&&JSON.stringify([...roster.devices].sort())===JSON.stringify([...g.devices].sort()));
    const eligible=new Set(retention(g,Number.MAX_SAFE_INTEGER,0,0).reviewable),physical=await provider.physicalRecords();
    check(unique(physical)&&physical.every(id=>g.entries.has(id))&&ids.every(id=>eligible.has(id)&&physical.includes(id)));
    const raw=new Map<string,string>();
    for(const id of ids){const data=await io.get(id);check(data!==null);raw.set(id,data)}
    const archive=await packArchive(io.scope,raw);
    const operation=(await digest(JSON.stringify([io.scope,manifest,[...ids].sort(),roster.token]))).slice(0,32);
    const plan:ArchivePlan={v:1,scope:io.scope,operation,manifest,roster:roster.token,archive:operation,archiveHash:archive.archiveHash,items:archive.items,oldBytes:archive.oldBytes,newBytes:archive.newBytes};
    // Account for publication metadata too; do not write archives with no savings.
    check(archive.oldBytes>archive.newBytes+size(JSON.stringify(plan)));
    return {state:'ready' as const,plan,raw:archive.raw,savedPayload:archive.oldBytes-archive.newBytes-size(JSON.stringify(plan))};
  }
  async function archiveReceipt(operation:string){return lock(async()=>{
    check(validId(operation)&&io.archive?.proof==='atomic-manifest-roster-archive-delete-v1');
    const old=await db.get(prefix+'archive:'+operation);check(old?.archive&&old.archiveRaw);
    await io.guard();const state=await io.archive.archiveReceipt(operation);
    if(state==='verified'){
      check(await io.archive.readArchive(old.archive.archive)===old.archiveRaw);
      const g=await scan();
      for(const item of old.archive.items){const data=await io.get(item.id);check(g.entries.has(item.id)&&data!==null&&await digest(data)===item.hash)}
      const physical=await io.archive.physicalRecords();check(old.archive.items.every(i=>!physical.includes(i.id)));
    }
    return state;
  })}
  async function applyArchive(ids:string[],manifest:string){return lock(async()=>{
    const provider=io.archive;
    if(!provider||provider.proof!=='atomic-manifest-roster-archive-delete-v1')return {state:'blocked' as const};
    check(unique(ids)&&ids.length>0&&hex(manifest));
    const previous=(await db.all()).find(x=>x.scope===io.scope&&x.archive?.manifest===manifest&&JSON.stringify(x.archive.items.map(i=>i.id).sort())===JSON.stringify([...ids].sort()));
    if(previous?.archive){
      check(typeof previous.archiveRaw==='string');
      if(!previous.archiveIssued)return dispatchArchive(provider,previous.archive,previous.archiveRaw,previous.key);
      const result=await provider.archiveReceipt(previous.archive.operation);
      if(result==='verified'){
        check(await provider.readArchive(previous.archive.archive)===previous.archiveRaw);
        for(const item of previous.archive.items){const raw=await io.get(item.id);check(raw!==null&&await digest(raw)===item.hash)}
        const physical=await provider.physicalRecords();check(previous.archive.items.every(i=>!physical.includes(i.id)));
      }
      return {state:result,operation:previous.archive.operation};
    }
    const prepared=await archivePlan(ids,manifest);
    if(prepared.state==='blocked')return {state:prepared.state};
    const {plan,raw}=prepared,key=prefix+'archive:'+plan.operation;
    await db.put(key,{scope:io.scope,key,archive:plan,archiveRaw:raw,archiveIssued:false});
    return dispatchArchive(provider,plan,raw,key);
  })}
  async function dispatchArchive(provider:ArchiveBackend,plan:ArchivePlan,raw:string,key:string){
    await io.guard();
    // Archive creation may be resumed only as an immutable exact copy, never as a new destructive batch.
    const existing=await provider.readArchive(plan.archive);
    if(existing===null)try{await provider.createArchive(plan.archive,raw)}catch(e){if(!occupied(e))throw e}
    check(await provider.readArchive(plan.archive)===raw);
    await io.guard();
    await db.put(key,{scope:io.scope,key,archive:plan,archiveRaw:raw,archiveIssued:true});
    await io.guard();
    let state:'verified'|'rejected'|'unknown';
    try{state=await provider.commitArchive(plan)}catch{state=await provider.archiveReceipt(plan.operation)}
    if(state==='verified'){
      check(await provider.readArchive(plan.archive)===raw);
      for(const item of plan.items){const data=await io.get(item.id);check(data!==null&&await digest(data)===item.hash)}
      const physical=await provider.physicalRecords();check(plan.items.every(i=>!physical.includes(i.id)));
    }
    return {state,operation:plan.operation};
  }
  return {scan:()=>lock(scan),cached,pending,recoveryExport,resume,register,change,explicit,queueChange,resolve,acknowledge,physicalPlan:(note:string,manifest:string)=>lock(()=>physicalPlan(note,manifest)),applyPhysical,physicalReceipt,archivePlan:(ids:string[],manifest:string)=>lock(()=>archivePlan(ids,manifest)),applyArchive,archiveReceipt,close:()=>db.close(),device};
}
// Product adapter: only immutable auxiliary writes, never notes/ mutations or delete.
export async function ledgerTransport(sdk:Puter,signal:AbortSignal, purpose:'preview'|'live'='preview'):Promise<LedgerIO>{
  check(sdk.appID===APP&&sdk.auth.isSignedIn());
  const getOwner=async()=>{const u=await sdk.auth.getUser() as {uuid?:string};check(typeof u.uuid==='string'&&!!u.uuid);return u.uuid};
  const owner=await getOwner(), scope=await digest(JSON.stringify([APP,owner,'notes/',purpose==='live'?'intent-live-v1':'intent-v1'])), root='sync/v1/'+scope.slice(0,32)+'/intents';
  const fs=sdk.fs;
  async function guard(){signal.throwIfAborted();check(sdk.appID===APP&&sdk.fs===fs&&sdk.auth.isSignedIn()&&await getOwner()===owner);signal.throwIfAborted()}
  async function get(path:string){
    await guard();try{const raw=await fs.read(path);await guard();return typeof raw==='string'?raw:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await raw.arrayBuffer())}
    catch(e){await guard();if(absent(e))return null;throw e}
  }
  async function list(){
    const names:string[]=[],seen=new Set<string>(),cursors=new Set<string>();let cursor:string|null=null;
    do{
      await guard();let reply:any;
      try{reply=await fs.readdir({path:root,recursive:false,limit:100,cursor} as any)}
      catch(e){await guard();if(cursor===null&&absent(e))return [];throw e}
      await guard();
      const rows=Array.isArray(reply)?reply:reply?.items;check(Array.isArray(rows));
      for(const r of rows){check(!r.isDir&&!r.is_dir&&typeof r.name==='string'&&/^[a-f0-9]{32}\.json$/.test(r.name)&&!seen.has(r.name));seen.add(r.name);names.push(r.name.slice(0,-5))}
      check(names.length<=5000);
      cursor=reply.cursor??reply.next_cursor??reply.nextCursor??null;
      if(cursor!==null){check(typeof cursor==='string'&&!!cursor&&!cursors.has(cursor));cursors.add(cursor)}
      else check(!reply.has_more&&!reply.hasMore&&!(rows.length>=100&&!('cursor' in reply||'next_cursor' in reply||'nextCursor' in reply)));
    }while(cursor!==null);
    return names;
  }
  return {scope,guard,list,get:id=>{check(validId(id));return get(root+'/'+id+'.json')},
    async create(id,raw){
      check(validId(id));await decode(raw,id,scope);await guard();
      const path=root+'/'+id+'.json',opts={overwrite:false,dedupeName:false,createMissingParents:true};
      const r=await fs.write(path,raw,opts);await guard();check(r.path===path||r.path?.endsWith('/'+path));
    },
    original:path=>{check(pathOK(path));return get('notes/'+path)}};
}
