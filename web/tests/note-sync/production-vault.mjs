// Pure Node synthetic fixture. Actual production Vault, live ledger and projector;
// no browser profile, no credentials, no real account, no network.
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const code=buildSync({entryPoints:['src/vault.ts'],bundle:true,write:false,format:'esm',platform:'browser'}).outputFiles[0].text;
const {Vault}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const databases=new Map();
Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null},configurable:true});
globalThis.indexedDB={open(name){
  const request={};queueMicrotask(()=>{
    const first=!databases.has(name),store=databases.get(name)??new Map();databases.set(name,store);
    request.result={createObjectStore(){},close(){},transaction(){
      const tx={objectStore(){return {
        get(key){return operation(()=>structuredClone(store.get(key)))},
        put(value,key){return operation(()=>store.set(key,structuredClone(value)))},
        getAll(){return operation(()=>structuredClone([...store.values()]))},
        delete(key){return operation(()=>store.delete(key))}
      }}};
      function operation(fn){const op={};queueMicrotask(()=>{try{op.result=fn();tx.oncomplete?.()}catch(e){tx.error=e;tx.onabort?.()}});return op}
      return tx;
    }};
    if(first)request.onupgradeneeded?.();request.onsuccess?.();
  });return request;
}};
Object.defineProperty(globalThis,'navigator',{value:{onLine:true,locks:{request:async(_name,fn)=>fn()}},configurable:true});
const objects=new Map([['notes/legacy.md','Legacy'],['notes/unrelated.md','Other']]);
let account='synthetic-fixture',physical=0,writes=0;
const dirs=new Set(['notes']);
const stat=path=>{if(!objects.has(path)&&!dirs.has(path))throw {code:'404'};return {path,name:path.split('/').at(-1),isDir:dirs.has(path),size:objects.get(path)?.length??0,uid:'id-'+path,modified:1}};
const sdk={appID:'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',auth:{isSignedIn:()=>true,getUser:async()=>({uuid:account})},fs:{
  stat:async p=>stat(p),read:async p=>{if(!objects.has(p))throw {code:'404'};return objects.get(p)},
  readdir:async ({path,recursive})=>{
    if(path!=='notes'&&!new RegExp('^sync/v1/[a-f0-9]{32}/intents$').test(path))throw Error('unexpected listing');
    const rows=[...objects.keys()].filter(k=>k.startsWith(path+'/')&&(recursive||!k.slice(path.length+1).includes('/')));
    return rows.map(stat)
  },
  write:async(path,text,opts)=>{
    assert.ok(path.startsWith('notes/')||/^sync\/v1\/[a-f0-9]{32}\/intents\/[a-f0-9]{32}\.json$/.test(path));
    assert.equal(opts.overwrite,false);assert.equal(opts.dedupeName,false);
    if(objects.has(path))throw {code:'409'};objects.set(path,text);writes++;return stat(path);
  },
  mkdir:async p=>{dirs.add(p);return stat(p)},
  delete:async()=>{physical++;throw Error('physical delete forbidden')},
  rename:async()=>{physical++;throw Error('physical rename forbidden')}
}};
const a=new Vault(sdk);
await a.ensure();
assert.deepEqual((await a.list()).map(x=>x.rel).sort(),['legacy.md','unrelated.md']);
assert.equal(await a.read('legacy.md'),'Legacy');await assert.rejects(a.delete('legacy.md'));await assert.rejects(a.rename('legacy.md','legacy-new.md'));
assert.equal(objects.get('notes/legacy.md'),'Legacy');
await a.create('new.md','Original');
const old=(await a.readEntry('new.md')).raw;
assert.equal(old,'Original');
await a.write('new.md','Edited',old);
assert.equal(objects.get('notes/new.md'),'Original');
await assert.rejects(a.write('new.md','Lost stale data',old));
const renamed=await a.rename('new.md','renamed.md');
assert.equal(renamed.rel,'renamed.md');
assert.ok(!(await a.list()).some(x=>x.rel==='new.md'));
assert.equal(await a.read('renamed.md'),'Edited');
const b=new Vault(sdk);
assert.equal(await b.read('renamed.md'),'Edited');
await b.delete('renamed.md');
assert.ok(!(await a.list()).some(x=>x.rel==='renamed.md'||x.rel==='new.md'));
assert.equal(objects.get('notes/new.md'),'Original');
assert.equal(physical,0);
await a.create('other.md','Available');
objects.set('notes/other.md','External edit'); // out-of-protocol provider edit
assert.ok((await a.list()).some(x=>x.rel==='other.md'));
assert.equal(await a.read('other.md'),'External edit');
await assert.rejects(a.write('other.md','Do not overwrite','External edit'));
await a.create('healthy.md','Healthy');
assert.equal(await a.read('healthy.md'),'Healthy');
assert.equal(physical,0);
assert.equal([...objects.keys()].filter(x=>x.startsWith('notes/')).length,5);
assert.ok(writes>5);
a.close();b.close();
console.log('PASS actual live Vault entry: fresh create/edit/rename/delete, reopen projection, stale write, legacy hold, external conflict, unrelated healthy create; physical calls=0');
