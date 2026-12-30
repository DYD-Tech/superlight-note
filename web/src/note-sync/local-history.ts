// Local history only. Nothing here reads or writes a cloud account.
export type Kind = 'previous' | 'rename' | 'delete' | 'conflict';
type Info = { path: string; kind: Kind; next: string; hash: string; bytes: number; time: number; proof: string; restoring?: true };
export type Saved = Info & { id: number };
const kinds = new Set<Kind>(['previous','rename','delete','conflict']);
const utf8 = new TextEncoder();
const sum = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(s))), x=>x.toString(16).padStart(2,'0')).join('');
const good = (m: Info) => !!m && typeof m.path==='string' && !!m.path && kinds.has(m.kind) && typeof m.next==='string' && /^[a-f0-9]{64}$/.test(m.hash) && Number.isSafeInteger(m.bytes) && m.bytes>=0 && /^[a-f0-9]{64}$/.test(m.proof) && Number.isSafeInteger(m.time) && (m.restoring===undefined || m.restoring===true);
const proof = (m:Info) => sum(JSON.stringify([1,m.path,m.kind,m.next,m.hash,m.bytes,m.time]));
const fail = () => { throw Error('Invalid local history; no changes made'); };
let open: Promise<IDBDatabase> | undefined;
function database() {
  if (!open) open = new Promise<IDBDatabase>((ok,no)=>{
    const req=indexedDB.open('sl-local-history-v1',1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('info',{autoIncrement:true});req.result.createObjectStore('text')};
    req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();open=undefined};ok(db)};
    req.onerror=()=>{open=undefined;no(req.error)};
  });
  return open;
}
function end(tx:IDBTransaction) {
  return new Promise<void>((ok,no)=>{tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error??Error('History transaction cancelled'))});
}
function result<T>(req:IDBRequest<T>){return new Promise<T>((ok,no)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)})}
export async function remember(path:string,kind:Kind,text:string,next='') {
  const meta:Info={path,kind,next,hash:await sum(text),bytes:utf8.encode(text).length,time:Date.now(),proof:''};
  meta.proof=await proof(meta);
  if(!good(meta))fail();
  const db=await database(), tx=db.transaction(['info','text'],'readwrite',{durability:'strict'});
  const done=end(tx), write=tx.objectStore('info').add(meta);
  write.onsuccess=()=>{tx.objectStore('text').add(text,write.result)};
  await done;
  return Number(write.result);
}
export async function historyList():Promise<Saved[]> {
  const db=await database(), tx=db.transaction(['info','text'],'readonly'), info=tx.objectStore('info');
  const [keys,rows,bodies]=await Promise.all([result(info.getAllKeys()),result(info.getAll()),result(tx.objectStore('text').getAllKeys())]);
  if(keys.length!==bodies.length)fail();
  return rows.map((m,i)=>{if(!good(m)||!Number.isSafeInteger(keys[i])||keys[i]!==bodies[i])fail();return {...m,id:Number(keys[i])}}).reverse();
}
export async function snapshot(id:number) {
  const db=await database(), tx=db.transaction(['info','text'],'readonly');
  const [m,t]=await Promise.all([result(tx.objectStore('info').get(id)),result(tx.objectStore('text').get(id))]);
  if(!good(m)||(await proof(m))!==m.proof||typeof t!=='string'||m.bytes!==utf8.encode(t).length||m.hash!==await sum(t))fail();
  return {info:m as Info,text:t as string};
}
// Mark the attempt before creating a local file. A replay can verify, never recreate it.
export async function claimRestore(id:number,hash:string) {
  const db=await database(),tx=db.transaction('info','readwrite',{durability:'strict'});
  const done=end(tx),info=tx.objectStore('info'),req=info.get(id);
  let owner=false;
  req.onsuccess=()=>{
    const m=req.result;
    if(!good(m)||m.hash!==hash){tx.abort();return}
    if(!m.restoring){info.put({...m,restoring:true},id);owner=true}
  };
  await done;
  return owner;
}
// Only previous local contents are eligible. All intent/conflict records stay protected.
export function cleanupPlan(rows:Saved[]) {
  const count=new Map<string,number>();
  const candidates=rows.filter(m=>{
    if(m.kind!=='previous'||m.restoring)return false;
    const n=count.get(m.path)??0; count.set(m.path,n+1);return n>=2;
  });
  return {stamp:JSON.stringify(rows), candidates, bytes:candidates.reduce((n,m)=>n+m.bytes,0)};
}
export async function clean(plan:ReturnType<typeof cleanupPlan>) {
  const rows=await historyList(), checked=cleanupPlan(rows);
  if(checked.stamp!==plan.stamp)fail();
  // A corrupt history, even a retained one, must not authorize reclamation.
  for(const m of rows)await snapshot(m.id);
  const db=await database(),tx=db.transaction(['info','text'],'readwrite',{durability:'strict'});
  const done=end(tx), info=tx.objectStore('info'), body=tx.objectStore('text');
  const keys=info.getAllKeys(), metas=info.getAll(), ids=body.getAllKeys();
  ids.onsuccess=()=>{
    const now=metas.result.map((m,i)=>({...m,id:Number(keys.result[i])})).reverse();
    if(JSON.stringify(now)!==checked.stamp||JSON.stringify(keys.result)!==JSON.stringify(ids.result)){tx.abort();return}
    for(const item of checked.candidates){info.delete(item.id);body.delete(item.id)}
  };
  await done;
}
