import {deviceBinding} from '../../src/note-sync/device-sync';
import {offerDeviceTransfers} from '../../src/note-sync/device-panel';
import {LocalVault} from '../../src/local-vault';
import {inspection,APP} from '../../src/puter-sync/preview';
import {check,digest} from '../../src/puter-sync/revisions';
import type {Puter} from '../../src/puter';
const missing=(e:any)=>['404','not_found','subject_does_not_exist'].includes(String(e?.code??e?.error??e?.status));
export async function isolatedDevice(root:string,expectedAccount:string){
 check(/^sl-lab-[a-f0-9]{32}$/.test(root)&&/^[a-f0-9]{64}$/.test(expectedAccount)&&location.origin==='https://note.dydlab.com'&&location.pathname==='/preview/'&&window.top===window&&!(window as any).SuperlightNotes);
 const p=window.puter;check(p&&p.appID===APP&&p.auth.isSignedIn());const fs=p.fs;
 async function guard(){check(window.puter===p&&p!.fs===fs&&p!.appID===APP&&p!.auth.isSignedIn());const u=await p!.auth.getUser() as {uuid?:string};check(typeof u.uuid==='string'&&await digest('stage4-isolated-test:'+u.uuid)===expectedAccount)}
 await guard();
 const prefix=root+'/',mark=JSON.stringify({test:'stage5-web-device',root}),send='# Stage five web send '+root+'\n',receive='\ufeff# Stage five cloud receive '+root+'\r\n',localConflict='Local '+root,remoteConflict='Cloud '+root;
 const names=new Set(['web-send.md','web-receive.md','web-conflict.md']);
 const validAux=/^[a-f0-9]{32}-[a-f0-9]{32}\.(md|json)$/;
 async function read(path:string){check(path.startsWith(prefix));await guard();try{const data=await fs.read(path);await guard();return typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await data.arrayBuffer())}catch(e){if(missing(e))return null;throw e}}
 async function list(path:string){
   check(path===root||path===prefix+'notes'||path===prefix+'sync');await guard();
   const data:any=await fs.readdir({path,recursive:false,limit:100,cursor:null} as any);await guard();
   const items=Array.isArray(data)?data:data?.items;check(Array.isArray(items)&&items.length<100&&!data.hasMore&&!data.has_more&&!data.cursor&&!data.nextCursor&&!data.next_cursor);
   check(new Set(items.map((i:any)=>i.name)).size===items.length);return items as {name:string;isDir?:boolean;is_dir?:boolean}[];
 }
 async function exactCreate(path:string,text:string){
   check(path.startsWith(prefix));await guard();const f=await fs.write(path,text,{overwrite:false,dedupeName:false,createMissingParents:false} as any);await guard();check(f.path===path||f.path?.endsWith('/'+path));check(await read(path)===text);
 }
 async function own(){check(await read(prefix+'fixture.json')===mark)}
 const localRoot=await navigator.storage.getDirectory(),localName=root+'-opfs';
 const dbNames={state:root+'-binding',inbox:root+'-inbox',outbox:root+'-outbox'};
 let local:LocalVault;
 async function initialize(){
   const folder=await (fs.mkdir as any)(root,{overwrite:false,dedupeName:false});check(folder.name===root&&(await list(root)).length===0);
   await exactCreate(prefix+'fixture.json',mark);
   for(const n of ['notes','sync']){const f=await (fs.mkdir as any)(prefix+n,{overwrite:false,dedupeName:false});check(f.name===n&&(await list(prefix+n)).length===0)}
   await exactCreate(prefix+'notes/web-receive.md',receive);await exactCreate(prefix+'notes/web-conflict.md',remoteConflict);
   let absent=false;try{await localRoot.getDirectoryHandle(localName)}catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')absent=true;else throw e}
   check(absent);local=new LocalVault(await localRoot.getDirectoryHandle(localName,{create:true}),false);await local.create('web-send.md',send);await local.create('web-conflict.md',localConflict);
 }
 const owner=await digest('stage5-isolated:'+expectedAccount+':'+root);
 function path(p:string){
   if(p.startsWith('notes/')){check(names.has(p.slice(6)));return prefix+p}
   const m=/^sync\/v1\/([a-f0-9]{32})\/([a-f0-9]{32})\.(md|json)$/.exec(p);check(m);return prefix+'sync/'+m[1]+'-'+m[2]+'.'+m[3]
 }
 let writes=0;
 const sdk={appID:APP,auth:{isSignedIn:()=>p!.auth.isSignedIn(),getUser:async()=>{await guard();return {uuid:owner,username:'isolated fixture'}}},fs:{
   async readdir(options:any){check(options.path==='notes'&&!options.cursor);await own();return list(prefix+'notes')},
   async read(p:string){await own();const raw=await read(path(p));if(raw===null)throw {code:'subject_does_not_exist'};return raw},
   async write(p:string,s:string,options:any){check((!p.startsWith('notes/')||p==='notes/web-send.md')&&options.overwrite===false&&options.dedupeName===false);await own();await exactCreate(path(p),s);writes++;return {path:p}}
 }} as unknown as Puter;
 const binding=()=>deviceBinding(dbNames);
 async function openPanel(){
   await own();check(local);
   const control=new AbortController(),api=inspection(sdk,control.signal,()=>{}),files:File[]=[];
   for(const item of await local.list())if(!item.isDir)files.push(new File([(await local.readEntry(item.rel)).raw],item.rel));
   const rows=await api.firstPreview(files);
   const box=document.createElement('dialog'),title=document.createElement('h2');
   title.textContent='Stage 5 isolated confirmed transfers';box.append(title);document.body.append(box);box.showModal();
   const replica={async read(p:string){try{return (await local.readEntry(p)).raw}catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')return null;throw e}},async createExclusive(p:string,s:string){check(p==='web-receive.md');await local.createNested(p,s)}};
   await offerDeviceTransfers(box,sdk,owner,rows,control.signal,(_,en)=>en,{binding,replica});
   return {writes};
 }
 async function result(){
   await own();const b=await binding();try{
     return {cloudSend:await read(prefix+'notes/web-send.md')===send,cloudConflict:await read(prefix+'notes/web-conflict.md')===remoteConflict,localReceive:(await local.readEntry('web-receive.md')).raw===receive,localConflict:(await local.readEntry('web-conflict.md')).raw===localConflict,service:(await b.state()).service,writes};
   }finally{b.close()}
 }
 async function cleanup(){
   await own();
   const remote=await list(prefix+'notes');check(JSON.stringify(remote.map(x=>x.name).sort())===JSON.stringify([...names].sort()));
   const aux=await list(prefix+'sync');check(aux.length===2&&aux.every(i=>validAux.test(i.name)));
   for(const n of remote){const path=prefix+'notes/'+n.name,raw=await read(path);check(raw===(n.name==='web-send.md'?send:n.name==='web-receive.md'?receive:remoteConflict));await guard();await fs.delete(path,{recursive:false});check(await read(path)===null)}
   for(const n of aux){const path=prefix+'sync/'+n.name,raw=await read(path);check(raw!==null);if(n.name.endsWith('.md'))check(raw===send);else{const meta=JSON.parse(raw);check(meta.path==='web-send.md'&&await digest(send)===meta.expected)}await guard();await fs.delete(path,{recursive:false});check(await read(path)===null)}
   await own();await fs.delete(prefix+'fixture.json',{recursive:false});for(const dir of ['notes','sync']){check((await list(prefix+dir)).length===0);await guard();await fs.delete(prefix+dir,{recursive:false})}
   check((await list(root)).length===0);await guard();await fs.delete(root,{recursive:false});try{await list(root);throw Error('root remains')}catch(e){if(!missing(e))throw e}
   // Only known synthetic local files in this fresh OPFS directory.
   for(const [name,text] of [['web-send.md',send],['web-receive.md',receive],['web-conflict.md',localConflict]]){check((await local.readEntry(name)).raw===text);await local.delete(name)}
   check((await local.list()).length===0);await localRoot.removeEntry(localName,{recursive:false});
   for(const name of Object.values(dbNames))await new Promise<void>((ok,no)=>{const r=indexedDB.deleteDatabase(name);r.onsuccess=()=>ok();r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('isolated db open'))});
   return {rootGone:true,removed:remote.length+aux.length+1};
 }
 return {initialize,openPanel,result,cleanup};
}
