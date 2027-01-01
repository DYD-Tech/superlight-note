import {durable} from './durable';
import {identity,reconcileStaged,validate,type Target} from './puter-lab';
import {openBoundTransfers,type LocalReplica,type Approval} from './transfers';
import {compareFirst} from './first-preview';
import {APP,type Row} from '../puter-sync/preview';
import {check,digest} from '../puter-sync/revisions';
import type {Puter} from '../puter';
import {LocalVault} from '../local-vault';
import {liveCloud} from './live-cloud';
import {webMutations,acknowledgeWebMutation} from './web-mutations';
import type {LogicalPlan} from '../auto-sync.js';
import {pathKey} from './intent-projection';
type Binding={v:1;generation:number;edit:number;service:'off'|'puter';account?:string;vault?:string;previous?:{account:string;vault:string}};
const empty:Binding={v:1,generation:0,edit:0,service:'off'};
const hex=(s:unknown,n:number)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(s);
function valid(b:Binding){
 check(b.v===1&&Number.isSafeInteger(b.generation)&&b.generation>=0&&Number.isSafeInteger(b.edit)&&b.edit>=0&&['off','puter'].includes(b.service));
 check(b.service==='off'?b.account===undefined&&b.vault===undefined:hex(b.account,64)&&hex(b.vault,32));
 if(b.previous)check(hex(b.previous.account,64)&&hex(b.previous.vault,32));
 return b;
}
async function accountOf(sdk:Puter){
 check(sdk.appID===APP&&sdk.auth.isSignedIn());
 const owner=(await sdk.auth.getUser() as {uuid?:string}).uuid;check(owner);
 return {owner,account:await digest([APP,owner,'notes/'].join('\n'))};
}
export async function deviceBinding(isolated?:{state:string;inbox:string;outbox:string}){
 const db=await durable<Binding>(isolated?.state??'sl-note-device-sync-v1');
 const locked=<T>(f:()=>Promise<T>)=>navigator.locks.request('sl-device-sync-binding',f);
 const state=async()=>valid(await db.get('device')??empty);
 async function switchState(account:string|null,observed:number){
   const b=await state();check(b.generation===observed&&b.generation<Number.MAX_SAFE_INTEGER);
   if(account===null){
     if(b.service==='off')return b;
     const next:Binding={v:1,generation:b.generation+1,edit:0,service:'off',previous:{account:b.account!,vault:b.vault!}};
     await db.put('device',next);return next;
   }
   check(hex(account,64));
   if(b.service==='puter'&&b.account===account)return b;
   const vault=b.previous?.account===account?b.previous.vault:crypto.randomUUID().replaceAll('-','');
   const next:Binding={v:1,generation:b.generation+1,edit:0,service:'puter',account,vault,previous:b.service==='puter'?{account:b.account!,vault:b.vault!}:b.previous};
   await db.put('device',next);return next;
 }
 async function off(observed:number){return locked(()=>switchState(null,observed))}
 async function recovery(){
   // Explicit local export only; records may contain untransmitted Markdown. No SDK access.
   const out=await durable<any>(isolated?.outbox??'sl-note-outbox-v1'),inc=await durable<any>(isolated?.inbox??'sl-note-inbox-v1');
   try{
     const matches=(binding:string)=>{try{
       const [scope]=JSON.parse(binding),[account,app,vault]=JSON.parse(scope);
       return app===APP&&hex(account,64)&&hex(vault,32);
     }catch{return false}};
     // Queue databases also serve host bridges on native origins. Filter to this origin's device vault history.
     const b=await state(),vaults=new Set([b.vault,b.previous?.vault].filter(Boolean));
     const known=await db.get('vault-history') as any;
     for(const id of known?.vaults??[])if(hex(id,32))vaults.add(id);
     const deviceOnly=(binding:string)=>{try{if(!matches(binding))return false;const [scope]=JSON.parse(binding);return vaults.has(JSON.parse(scope)[2])}catch{return false}};
     return JSON.stringify({v:1,device:b,outgoing:(await out.all()).filter(x=>x?.key?.binding&&deviceOnly(x.key.binding)),incoming:(await inc.all()).filter(x=>x?.binding&&deviceOnly(x.binding))},null,2);
   }finally{out.close();inc.close()}
 }
 async function dispatch(sdk:Puter,ownerAtScan:string,observed:number,rows:Row[],approved:Approval[],signal:AbortSignal,replica?:LocalReplica,allowAccountChange=false){
   return locked(async()=>{
     signal.throwIfAborted();
     const {owner,account}=await accountOf(sdk);check(owner===ownerAtScan);
     const prior=await state(),last=prior.account??prior.previous?.account;
     check(!last||last===account||allowAccountChange);
     const report=compareFirst(rows,true);check(!report.review.length);
     const b=await switchState(account,observed);
     check(b.edit<Number.MAX_SAFE_INTEGER);
     const next:Binding={...b,edit:b.edit+1};
     const known=await db.get('vault-history') as any;
     const vaults=new Set<string>(Array.isArray(known?.vaults)?known.vaults.filter((id:unknown)=>hex(id,32)):[]);
     vaults.add(next.vault!);
     await db.put('vault-history',{vaults:[...vaults]} as any);
     await db.put('device',next);
     const target:Target={account,vault:next.vault!,app:APP,generation:next.generation};
     const fs=sdk.fs;
     const current=()=>{signal.throwIfAborted();check(sdk.appID===APP&&sdk.fs===fs&&sdk.auth.isSignedIn());return target};
     const verify=async()=>{
       current();const active=await state();
       check(active.service==='puter'&&active.generation===target.generation&&active.account===account&&active.vault===target.vault);
       check((await accountOf(sdk)).owner===owner);current();
     };
     if(!approved.length)return {sent:[],received:[],stale:[],conflicts:report.conflict};
     const vault=replica??await (async()=>{
       const local=await LocalVault.device();
       return {async read(path:string){validate(path);try{return (await local.readEntry(path)).raw}catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')return null;throw e}},
         async createExclusive(path:string,text:string,binding:string){check(binding===identity(target));validate(path);await local.createNested(path,text)}};
     })();
     const cloud=isolated?null:await liveCloud(sdk,signal,verify);
     const q=await openBoundTransfers(target,{current,async read(path){await verify();return cloud?cloud.read(path):fs.read(path)},async write(path,text,options){await verify();return cloud?cloud.write(path,text,options):fs.write(path,text,options)}},current,{
       async read(path){await verify();return vault.read(path)},
       async createExclusive(path,text,binding){await verify();await vault.createExclusive(path,text,binding)}
     },isolated);
     const publish=approved.some(a=>a.direction==='push')&&cloud?cloud.publish:undefined;
     try{return await q.dispatch({target,complete:true,rows,approved,edit:next.edit,approval:crypto.randomUUID(),publish},signal)}
     finally{q.close();cloud?.close()}
   });
 }
 async function pull(sdk:Puter,observed:number,path:string,base:string,expected:string,active:()=>boolean,fixture?:LocalVault,matchOnly=false){
   return locked(async()=>{
     validate(path);
     check(hex(base,64)&&hex(expected,64)&&base!==expected&&active());
     const b=await state(),{account}=await accountOf(sdk);
     check(b.generation===observed&&b.service==='puter'&&b.account===account);
     check(isolated?fixture&&!fixture.external:!fixture);
     const local=fixture??await LocalVault.device();
     const original=(await local.readEntry(path)).raw;
     check(await digest(original)===(matchOnly?expected:base)&&active());
     const cloud=isolated?null:await liveCloud(sdk,new AbortController().signal,async()=>{check(active()&&(await state()).generation===observed&&(await accountOf(sdk)).account===account)});
     let data:string|Blob;try{data=cloud?await cloud.read('notes/'+path):await sdk.fs.read('notes/'+path)}finally{cloud?.close()}
     check(typeof data==='string'||data.size<=20*1024*1024);
     const raw=typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await data.arrayBuffer());
     check(await digest(raw)===expected&&(await accountOf(sdk)).account===account&&active());
     if(matchOnly)check((await local.readEntry(path)).raw===raw&&active());
     else await local.applyRemote(path,original,raw,active);
   });
 }
 async function acknowledge(observed:number,matches:{path:string;base:string;expected:string}[],active:()=>boolean){
   return locked(async()=>{
     const b=await state();
     check(b.generation===observed&&b.service==='puter'&&active());
     await reconcileStaged({generation:observed,account:b.account!,vault:b.vault!,app:APP},matches,active,isolated?.outbox);
   });
 }
 async function applyOperations(sdk:Puter,observed:number,ops:LogicalPlan,signal:AbortSignal,active:()=>boolean){
   return locked(async()=>{
     const bound=await state(),{account}=await accountOf(sdk);
     check(!isolated&&bound.service==='puter'&&bound.generation===observed&&bound.account===account&&bound.vault&&active());
     const scope={generation:observed,account,vault:bound.vault};
     const verify=async()=>{const now=await state();check(active()&&now.service==='puter'&&now.generation===scope.generation&&now.account===scope.account&&now.vault===scope.vault&&(await accountOf(sdk)).account===account)};
     const cloud=await liveCloud(sdk,signal,verify);
     try{
       if(await cloud.ledger.pending())await cloud.ledger.resume();
       const saved=await webMutations(scope);
       for(const e of ops.intents){
         check(saved.some(old=>old.id===e.id&&old.path===e.path&&old.target===e.target&&old.kind===e.kind&&old.expected===e.expected)&&e.base===e.expected&&e.account===account&&e.generation===scope.generation&&e.vault===scope.vault);
         await cloud.ledger.explicit(e,e.register);const {g,p}=await cloud.view();
         check(g.versions.has(e.id)&&!p.blocked.has(pathKey(e.path))&&(!e.target||!p.blocked.has(pathKey(e.target))));
         await verify();await acknowledgeWebMutation(scope,e.id);
       }
       const vault=await LocalVault.device();
       for(const op of ops.logical){
         const {p}=await cloud.view(),v=p.operations.find(x=>x.record===op.record);
         check(v&&v.hash===op.expected&&v.history.some(([path,h])=>path===op.path&&h===op.base)&&(op.target===null?v.hash===null:v.path===op.target&&v.hash!==null));
         await verify();await vault.applyLogical(op,active);
       }
     }finally{cloud.close()}
   })
 }
 return {state,off,recovery,dispatch,pull,acknowledge,applyOperations,close:()=>db.close()};
}
