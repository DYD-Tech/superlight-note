// Real production LocalVault, device binding, background and live cloud Vault.
// Memory-only OPFS/IndexedDB/SDK fixture: no browser, profile, account or network.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const require=createRequire(new URL('../..'+'/package.json',import.meta.url))
const {buildSync}=require('esbuild')
const code=buildSync({stdin:{contents:"export {LocalVault} from './src/local-vault.ts';export {Vault} from './src/vault.ts';export {deviceBinding} from './src/note-sync/device-sync.ts';export {background} from './src/note-sync/background.ts';export {digest} from './src/puter-sync/revisions.ts';export {historyList,snapshot} from './src/note-sync/local-history.ts';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser'}).outputFiles[0].text
const local=new Map();globalThis.localStorage={getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)}
const window=globalThis.window=new EventTarget(),document=globalThis.document=new EventTarget();document.hidden=false;window.setTimeout=setTimeout;window.clearTimeout=clearTimeout;
const stores=new Map();globalThis.indexedDB={open(name){
 const req={};queueMicrotask(()=>{const fresh=!stores.has(name),db=stores.get(name)??new Map();stores.set(name,db);
 req.result={close(){},createObjectStore(k,opt){db.set(k,{rows:new Map(),seq:0,auto:opt?.autoIncrement})},transaction(){
 let pending=0,done=false;const tx={abort(){done=true;tx.onabort?.()},objectStore(k){const t=db.get(k);if(!t)throw Error('store '+k);
 const run=fn=>{const request={};pending++;queueMicrotask(()=>{if(done)return;try{request.result=structuredClone(fn());request.onsuccess?.();pending--;if(!pending)queueMicrotask(()=>{if(!pending&&!done){done=true;tx.oncomplete?.()}})}catch(e){done=true;tx.error=e;tx.onabort?.()}});return request};
 return {get:k=>run(()=>t.rows.get(k)),getAll:()=>run(()=>[...t.rows.values()]),getAllKeys:()=>run(()=>[...t.rows.keys()]),put:(v,k)=>run(()=>{t.rows.set(k,structuredClone(v));return k}),add:(v,k)=>run(()=>{const id=k??++t.seq;if(t.rows.has(id))throw Error('occupied');t.rows.set(id,structuredClone(v));return id}),delete:k=>run(()=>t.rows.delete(k))}
 }};return tx}};if(fresh)req.onupgradeneeded?.();req.onsuccess?.()
 });return req
}}
const missing=()=>new DOMException('missing','NotFoundError'),collision=()=>new DOMException('collision','InvalidModificationError'),type=()=>new DOMException('type','TypeMismatchError');
let stamp=0;
class Dir{
 constructor(name){this.name=name;this.kind='directory';this.entries=new Map()}
 async getDirectoryHandle(name,opts){let v=this.entries.get(name);if(v&&v.kind!=='directory')throw type();if(!v){if(!opts?.create)throw missing();v=new Dir(name);this.entries.set(name,v)}return v}
 async getFileHandle(name,opts){let v=this.entries.get(name);if(v&&v.kind!=='file')throw type();if(!v){if(!opts?.create)throw missing();v=new F(this,name);this.entries.set(name,v)}return v}
 async *values(){yield* this.entries.values()}
 async removeEntry(name){const v=this.entries.get(name);if(!v)throw missing();if(v.kind==='directory'&&v.entries.size)throw collision();this.entries.delete(name)}
}
class F{
 constructor(parent,name){this.parent=parent;this.name=name;this.kind='file';this.raw='';this.modified=++stamp}
 async getFile(){return new File([this.raw],this.name,{lastModified:this.modified})}
 async createWritable(){let pending;return {write:async v=>{pending=typeof v==='string'?v:await v.text()},close:async()=>{this.raw=pending;this.modified=++stamp},abort:async()=>{}}}
 async move(dest,name){if(typeof dest==='string'){name=dest;dest=this.parent}if(dest.entries.has(name))throw collision();this.parent.entries.delete(this.name);dest.entries.set(name,this);this.parent=dest;this.name=name}
}
const root=new Dir('root')
Object.defineProperty(globalThis,'navigator',{value:{onLine:true,storage:{getDirectory:async()=>root},locks:{request:async(_key,options,cb)=>(typeof options==='function'?options:cb)({})}},configurable:true})
runInNewContext(readFileSync('src/auto-sync.js','utf8'),{window,document,navigator,crypto,Event,AbortController,TextEncoder,localStorage,setTimeout,clearTimeout})
const {LocalVault,Vault,deviceBinding,background,digest,historyList,snapshot}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const objects=new Map(),writes=[];let physical=0,loseDelete=false,lostDelete=false;
const uuid='device-synthetic-test',APP='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba';
let actualOwner=uuid;
const sdk={appID:APP,authToken:'synthetic',auth:{isSignedIn:()=>true,getUser:async()=>({uuid:actualOwner,username:'fixture'})},fs:{
 async readdir(input){const path=typeof input==='string'?input:input.path,prefix=path+'/';const names=new Map();
 for(const key of objects.keys())if(key.startsWith(prefix)){const [name,...rest]=key.slice(prefix.length).split('/');names.set(name,{name,path:prefix+name,isDir:!!rest.length,modified:1,size:objects.get(prefix+name)?.length??0})}
 return [...names.values()]},
 async read(k){if(!objects.has(k))throw {code:'404'};return objects.get(k)},
 async stat(k){if(k==='notes')return {name:'notes',path:k,isDir:true};if(!objects.has(k))throw {code:'404'};return {name:k.split('/').at(-1),path:'/fixture/'+k,uid:k,size:objects.get(k).length,modified:1}},
 async write(k,raw,opts){assert.equal(opts.overwrite,false);assert.equal(opts.dedupeName,false);if(objects.has(k))throw {code:'409'};objects.set(k,typeof raw==='string'?raw:await raw.text());writes.push(k);if(loseDelete&&!lostDelete&&k.includes('/intents/')&&JSON.parse(objects.get(k)).entry.kind==='delete'){lostDelete=true;throw {code:'offline'}}return {path:k}},
 async delete(){physical++;throw Error('forbidden')},async rename(){physical++;throw Error('forbidden')}
}};
window.puter=sdk;globalThis.fetch=async()=>{throw Error('unexpected network')};
const binding=await deviceBinding(), signal=new AbortController().signal;
await binding.dispatch(sdk,uuid,0,[],[],signal);
const state=await binding.state();binding.close();
const auto=window.slNoteAuto,scope=[state.generation,state.account,state.vault].join('|');
const vault=await LocalVault.device(),online=new Vault(sdk);
const legacy=['legacy-online-delete.md','legacy-local-rename.md','legacy-online-rename.md','legacy-both-delete.md','legacy-lost.md','legacy-version-conflict.md','legacy-different-account.md'];
const matched=[];
for(const path of legacy){const text='old content '+path;await vault.create(path,text);objects.set('notes/'+path,text);const base=await digest((await vault.readEntry(path)).raw);assert.equal(base,await digest(objects.get('notes/'+path)));matched.push([path,base,base])}
// These notes exist before this opt-in; only an actual identical comparison establishes their parent.
auto.enable(scope,legacy,matched,true,true);
async function round(){
 const cfg=auto.read();let result;try{result=await background(cfg,signal,()=>true,()=>{})}catch(e){console.error("fixture diagnostic",JSON.stringify({writes,db:[...stores].map(([name,db])=>[name,[...db.values()].flatMap(t=>[...t.rows.values()]).map(r=>({state:r.state,pause:r.pause,phase:r.phase,key:r.key?.path}))])}));throw e}
 assert.ok(result);local.set('sl-new-notes-v1',JSON.stringify({...cfg,...result,seen:[...new Set([...cfg.seen,...result.paths.map(x=>x.toLowerCase())])],last:Date.now()}));return result
}
const countRecords=kind=>[...objects.values()].filter(raw=>{try{return JSON.parse(raw)?.entry?.kind===kind}catch{return false}}).length;
await online.delete('legacy-online-delete.md');assert.equal((await round()).review,false);await assert.rejects(vault.read('legacy-online-delete.md'));
assert.equal(objects.get('notes/legacy-online-delete.md'),'old content legacy-online-delete.md');
await vault.rename('legacy-local-rename.md','legacy-local-renamed.md');assert.equal((await round()).review,false);assert.equal(await online.read('legacy-local-renamed.md'),'old content legacy-local-rename.md');
await online.rename('legacy-online-rename.md','legacy-online-renamed.md');assert.equal((await round()).review,false);assert.equal(await vault.read('legacy-online-renamed.md'),'old content legacy-online-rename.md');
await online.delete('legacy-both-delete.md');await vault.delete('legacy-both-delete.md');
assert.equal((await round()).review,false);const bothCount=countRecords('delete');assert.equal((await round()).review,false);assert.equal(countRecords('delete'),bothCount);
loseDelete=true;const beforeLost=countRecords('delete');await assert.rejects(online.delete('legacy-lost.md'));assert.equal(lostDelete,true);loseDelete=false;
const reopened=new Vault(sdk);assert.ok(!(await reopened.list()).some(x=>x.rel==='legacy-lost.md'));assert.equal(countRecords('delete'),beforeLost+1);
assert.equal((await round()).review,false);await assert.rejects(vault.read('legacy-lost.md'));assert.equal(countRecords('delete'),beforeLost+1);
await vault.create('device.md','First');
assert.equal((await round()).review,false);assert.equal(objects.get('notes/device.md'),'First');
await vault.rename('device.md','renamed.md');
assert.equal((await round()).review,false);assert.equal(await online.read('renamed.md'),'First');
await online.write('renamed.md','Edited remotely','First');
assert.equal((await round()).review,false);assert.equal(await vault.read('renamed.md'),'Edited remotely');
await vault.delete('renamed.md');
assert.equal((await round()).review,false);
assert.ok(!(await online.list()).some(x=>x.rel==='renamed.md'||x.rel==='device.md'));
assert.equal(objects.get('notes/device.md'),'First');
await online.create('web.md','Other');
assert.equal((await round()).review,false);assert.equal(await vault.read('web.md'),'Other');
await online.rename('web.md','web-new.md');
assert.equal((await round()).review,false);assert.equal(await vault.read('web-new.md'),'Other');
await assert.rejects(vault.read('web.md'));
await online.delete('web-new.md');assert.equal((await round()).review,false);await assert.rejects(vault.read('web-new.md'));
const old=(await historyList()).find(x=>x.kind==='delete'&&x.path==='renamed.md');assert.ok(old);assert.equal((await snapshot(old.id)).text,'Edited remotely');
assert.equal(physical,0);assert.equal(objects.get('notes/web.md'),'Other');
objects.set('notes/legacy-version-conflict.md','external different version');
await assert.rejects(online.delete('legacy-version-conflict.md'));
await vault.delete('legacy-version-conflict.md');
assert.equal((await round()).review,true);assert.equal(objects.get('notes/legacy-version-conflict.md'),'external different version');
actualOwner='another-fixture-owner';const wrong=new Vault(sdk);const oldWrites=writes.length;await assert.rejects(wrong.delete('legacy-different-account.md'));assert.equal(writes.length,oldWrites);actualOwner=uuid;
console.log('PASS verified old device/online delete and rename, both deleted, lost cloud response/reopen exact ID, changed version and different account held');
console.log('PASS actual Web local device entry: create/send, rename, remote edit/pull, delete, online-origin create/rename/delete, existing history preimage, zero physical calls');
