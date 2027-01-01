import {durable} from './durable';
import {check,digest,validId} from '../puter-sync/revisions';
type Scope={generation:number;account:string;vault:string};
export type WebIntent=Scope&{id:string;kind:'delete'|'rename';path:string;target:string|null;expected:string;history:number;state:'prepared'|'committed'|'acked'};
const hex=(x:unknown,n:number)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
const database=()=>durable<any>('sl-note-device-sync-v1');
const key=(e:WebIntent)=>['mutation',e.generation,e.account,e.vault,e.id].join(':');
function same(a:Scope,b:Scope){return a.generation===b.generation&&a.account===b.account&&a.vault===b.vault}
function valid(e:WebIntent){
 check(validId(e.id)&&hex(e.account,64)&&hex(e.vault,32)&&hex(e.expected,64)&&Number.isSafeInteger(e.generation)&&Number.isSafeInteger(e.history));
 check(typeof e.path==='string'&&/\.md$/i.test(e.path)&&['delete','rename'].includes(e.kind)&&
  (e.kind==='delete'?e.target===null:typeof e.target==='string'&&/\.md$/i.test(e.target)&&e.target!==e.path));
 check(['prepared','committed','acked'].includes(e.state));
}
export async function prepareWebMutation(kind:WebIntent['kind'],path:string,target:string|null,raw:string,history:number){
 const db=await database();try{
  const state=await db.get('device');if(state?.service!=='puter')return null;
  const event:WebIntent={id:crypto.randomUUID().replaceAll('-',''),kind,path,target,expected:await digest(raw),history,state:'prepared',account:state.account,generation:state.generation,vault:state.vault};
  valid(event);check((await db.all()).filter(x=>x?.kind&&same(x,event)).length<5000);
  await db.put(key(event),event);return event;
 }finally{db.close()}
}
export async function commitWebMutation(event:WebIntent|null){
 if(!event)return;
 const db=await database();try{const old=await db.get(key(event));valid(old);check(old.state==='prepared'&&JSON.stringify(old)===JSON.stringify(event));await db.put(key(event),{...event,state:'committed'})}finally{db.close()}
}
export async function webMutations(scope:Scope){
 const db=await database();try{
  const all=(await db.all()).filter(x=>x?.kind&&same(x,scope)) as WebIntent[];
  for(const e of all){valid(e);check(e.state!=='prepared')}
  return all.sort((a,b)=>a.history-b.history).map(({state:_s,history:_h,...event})=>event);
 }finally{db.close()}
}
export async function acknowledgeWebMutation(scope:Scope,id:string){
 const db=await database();try{
  const rows=(await db.all()).filter(x=>x?.id===id&&same(x,scope));check(rows.length===1);
  const e=rows[0] as WebIntent;valid(e);check(e.state!=='prepared');
  if(e.state!=='acked')await db.put(key(e),{...e,state:'acked'});
 }finally{db.close()}
}
