// Explicit opt-in real Puter verifier. No production root or general filesystem access.
import {ledgerTransport,openLedger} from '../../src/note-sync/intent-ledger';
import {showIntentPanel} from '../../src/note-sync/intent-panel';
import {packArchive,unpackArchive} from '../../src/note-sync/intent-archive';
import {check,digest} from '../../src/puter-sync/revisions';
import type {Puter} from '../../src/puter';
const APP='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba';
const allowedNotes=new Set(['seed.md','rename-a.md','occupied.md','physical-rename.md','physical-renamed.md','physical-delete.md']);
const missing=(e:any)=>['404','not_found','subject_does_not_exist'].includes(String(e?.code??e?.error??e?.status));
const collision=(e:any)=>['409','conflict','item_with_same_name_exists'].includes(String(e?.code??e?.error??e?.status));
const sleep=(ms:number)=>new Promise(ok=>setTimeout(ok,ms));
export async function isolated(root:string,account:string){
 check(/^sl-lab-[a-f0-9]{32}$/.test(root)&&/^[a-f0-9]{64}$/.test(account)&&location.origin==='https://note.dydlab.com'&&location.pathname==='/preview/'&&window.top===window&&!(window as any).SuperlightNotes);
 const p=window.puter;check(p&&p.appID===APP&&p.auth.isSignedIn());const real=p.fs;
 async function guard(){
   check(window.puter===p&&p!.fs===real&&p!.appID===APP&&p!.auth.isSignedIn());
   const user=await p!.auth.getUser() as {uuid?:string};check(typeof user.uuid==='string'&&await digest('stage4-isolated-test:'+user.uuid)===account);
 }
 await guard();
 const marker=JSON.stringify({test:'stage-four-intents-v1',root}),seed='# Synthetic '+root+'\nOriginal\r\n';
 const base=root+'/';
 async function optional(path:string){
   check(path.startsWith(base));await guard();
   for(let i=0;;i++)try{
     const value=await real.read(path);await guard();
     return typeof value==='string'?value:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await value.arrayBuffer());
   }catch(e:any){if(missing(e))return null;if(String(e?.code??e?.error??e?.status)!=='too_many_requests'&&String(e?.status)!=='429'||i>=4)throw e;await sleep(Math.max(1500*2**i,e.retryAfterMs??0));await guard()}
 }
 async function create(path:string,text:string,overwrite=false){
   check(path.startsWith(base));await guard();
   const r=await real.write(path,text,{overwrite,dedupeName:false,createMissingParents:false} as any);
   await guard();check(r.path===path||r.path?.endsWith('/'+path));check(await optional(path)===text);
 }
 async function list(path:string){
   check(path===root||path===base+'notes'||path===base+'intents'||path===base+'probe');
   await guard();
   for(let i=0;;i++)try{
     const r:any=await real.readdir({path,recursive:false,limit:100,cursor:null} as any);
     await guard();const rows=Array.isArray(r)?r:r?.items;
     check(Array.isArray(rows)&&rows.length<100&&!r.hasMore&&!r.has_more&&!r.next_cursor&&!r.nextCursor&&!r.cursor);
     for(const x of rows)check(typeof x.name==='string'&&x.name&&!/[\\/]/.test(x.name)&&x.name!=='.'&&x.name!=='..');
     check(new Set(rows.map((r:any)=>r.name)).size===rows.length);return r;
   }catch(e:any){if(String(e?.code??e?.error??e?.status)!=='too_many_requests'&&String(e?.status)!=='429'||i>=4)throw e;await sleep(Math.max(1500*2**i,e.retryAfterMs??0));await guard()}
 }
 async function names(path:string){const r:any=await list(path);return (Array.isArray(r)?r:r.items).map((x:any)=>x.name).sort() as string[]}
 async function own(){check(await optional(base+'fixture.json')===marker)}
 async function initialize(){
   await guard();
   // mkdir exclusively; no access to existing tree unless this exact new marker is confirmed.
   const created=await (real.mkdir as any)(root,{overwrite:false,dedupeName:false});check(created.name===root&&await names(root).then(x=>x.length===0));
   await create(base+'fixture.json',marker);
   for(const n of ['notes','intents','probe']){const d=await (real.mkdir as any)(base+n,{overwrite:false,dedupeName:false});check(d.name===n&&await names(base+n).then(x=>x.length===0))}
   await create(base+'notes/seed.md',seed);
   await create(base+'notes/occupied.md',seed+'occupied');
   return true;
 }
 async function proxy(signal:AbortSignal,lost=false){
   await own();
   const fakeOwner=await digest('isolated:'+account+':'+root),scope=await digest(JSON.stringify([APP,fakeOwner,'notes/','intent-v1']));
   const prefix='sync/v1/'+scope.slice(0,32)+'/intents';
   let writes=0;
   function path(p:string){check(typeof p==='string');if(p.startsWith('notes/')){check(allowedNotes.has(p.slice(6)));return base+p}
     check(p===prefix||p.startsWith(prefix+'/')&&/^[a-f0-9]{32}\.json$/.test(p.slice(prefix.length+1)));return base+'intents'+p.slice(prefix.length)}
   const fs={
     async read(p:string){const q=path(p),raw=await optional(q);if(raw===null)throw {code:'subject_does_not_exist'};return raw},
     async readdir(options:any){check(options&&options.path===prefix&&options.cursor===null);return list(path(options.path))},
     async write(p:string,s:string,opts:any){
       check(p.startsWith(prefix+'/')&&opts.overwrite===false&&opts.dedupeName===false);
       await guard();const q=path(p);
       const result=await real.write(q,s,{overwrite:false,dedupeName:false,createMissingParents:false} as any);
       await guard();check(result.path===q||result.path?.endsWith('/'+q));writes++;
       if(lost&&writes===1)throw {code:'offline'};
       // Return the virtual path expected by the unchanged product transport.
       return {...result,path:p};
     }
   };
   const sdk={appID:APP,auth:{isSignedIn:()=>p!.auth.isSignedIn(),getUser:async()=>{await guard();return {uuid:fakeOwner}}},fs} as unknown as Puter;
   const io=await ledgerTransport(sdk,signal);
   return {io,writes:()=>writes};
 }
 const db=(device:string)=>{check(/^[abc]$/.test(device));return 'sl-real-intents-'+root+'-'+device};
 async function client(device:string,lost=false){
   const {io,writes}=await proxy(new AbortController().signal,lost);
   return {ledger:await openLedger(io,db(device)),io,writes};
 }
 async function panel(device:string){
   await own();
   return showIntentPanel((_,en)=>en,{database:db(device),transport:async(_sdk,signal)=>(await proxy(signal)).io});
 }
 async function probe(){
   await own();
   const x=base+'probe/exclusive.json',a=marker+' A',b=marker+' B';
   await create(x,a);
   let rejected=false;
   try{await create(x,b)}catch(e){if(collision(e))rejected=true;else throw e}
   const first=await optional(x);return {sequentialExclusive:rejected&&first===a};
 }
 async function race(which:'A'|'B'){
   await own();check(which==='A'||which==='B');
   const path=base+'probe/race.json';await guard();
   try{const result=await real.write(path,marker+' race '+which,{overwrite:false,dedupeName:false,createMissingParents:false} as any);await guard();check(result.path===path||result.path?.endsWith('/'+path));return 'accepted'}
   catch(e){if(collision(e))return 'rejected';throw e}
 }
 async function raceRead(){await own();const text=await optional(base+'probe/race.json');check(text===marker+' race A'||text===marker+' race B');return text.endsWith('A')?'A':'B'}
 async function externalChange(){await own();check(await optional(base+'notes/seed.md')===seed);await create(base+'notes/seed.md',seed+'external version',true);return true}
 async function physical(){
   await own();
   // Only newly-created disposable fixture files, never actual ledger records.
   const rename=base+'notes/physical-rename.md',renamed=base+'notes/physical-renamed.md',del=base+'notes/physical-delete.md';
   await create(rename,seed+'rename');
   await guard();const result=await real.rename(rename,'physical-renamed.md');check(result.name==='physical-renamed.md');
   check(await optional(rename)===null&&await optional(renamed)===seed+'rename');
   await create(del,seed+'delete');
   // Known test fixture: previous read is stale after another test writer updates it.
   const old=await optional(del);await create(del,seed+'new external',true);check(old!==await optional(del));
   // Existing SDK delete is unconditional. Archive the exact synthetic replacement first.
   await create(base+'probe/external-copy.md',seed+'new external');
   await guard();await real.delete(del,{recursive:false});check(await optional(del)===null&&await optional(base+'probe/external-copy.md')===seed+'new external');
   return {rename:true,delete:true,unconditionalDeleteAfterExternalEdit:true};
 }
 async function archive(ids:string[],device='a'){
   await own();const {ledger,io}=await client(device);try{
     const g=await ledger.scan(),raw=new Map<string,string>();
     for(const id of ids){check(g.versions.has(id));const s=await io.get(id);check(s!==null);raw.set(id,s)}
     const pack=await packArchive(io.scope,raw),path=base+'probe/history-archive.json';
     await create(path,pack.raw);
     // Disposable duplicate copies only: current graph objects are never physically deleted.
     for(const [id,text] of raw){const p=base+'probe/'+id+'.copy';await create(p,text)}
     const stored=await optional(path);check(stored!==null);
     const unpacked=await unpackArchive(stored,io.scope,pack.archiveHash);
     for(const [id,text] of raw){const p=base+'probe/'+id+'.copy';check(unpacked.get(id)===text&&await optional(p)===text);await guard();await real.delete(p,{recursive:false});check(await optional(p)===null)}
     const after=await ledger.scan();check(g.manifest===after.manifest);
     return {savedPayload:pack.oldBytes-pack.newBytes,copies:raw.size,ledgerUnchanged:true};
   }finally{ledger.close()}
 }
 async function cleanup(expected:{intents:string[];probe:string[];notes:string[]}){
   await own();check(JSON.stringify(await names(base+'intents'))===JSON.stringify([...expected.intents].sort()));
   check(JSON.stringify(await names(base+'probe'))===JSON.stringify([...expected.probe].sort()));
   check(JSON.stringify(await names(base+'notes'))===JSON.stringify([...expected.notes].sort()));
   check(JSON.stringify(await names(root))===JSON.stringify(['fixture.json','intents','notes','probe']));
   // Verify all remaining bytes first against the exact caller-known manifest and checksummed ledger.
   const snapshot=new Map<string,string>();
   for(const dir of ['intents','probe','notes'] as const)for(const n of expected[dir]){
     check(dir==='intents'?/^[a-f0-9]{32}\.json$/.test(n):dir==='notes'?allowedNotes.has(n):['exclusive.json','race.json','external-copy.md','history-archive.json'].includes(n));
     const path=base+dir+'/'+n,raw=await optional(path);check(raw!==null);
     if(dir==='intents'){const v=JSON.parse(raw);check(v.entry.id===n.slice(0,-5)&&await digest(JSON.stringify(v.entry))===v.checksum)}
     else if(dir==='notes')check([seed,seed+'occupied',seed+'rename',seed+'external version'].includes(raw));
     else if(n==='exclusive.json')check(raw===marker+' A');
     else if(n==='race.json')check(raw===marker+' race A'||raw===marker+' race B');
     else if(n==='external-copy.md')check(raw===seed+'new external');
     else if(n==='history-archive.json'){const env=JSON.parse(raw);check(env.v===1&&Array.isArray(env.items));await unpackArchive(raw,env.scope,await digest(raw))}
     snapshot.set(path,raw);
   }
   for(const [path,raw] of snapshot){check(await optional(path)===raw);await guard();await real.delete(path,{recursive:false});check(await optional(path)===null)}
   check(await optional(base+'fixture.json')===marker);await real.delete(base+'fixture.json',{recursive:false});
   for(const dir of ['notes','intents','probe']){check((await names(base+dir)).length===0);await guard();await real.delete(base+dir,{recursive:false})}
   check((await names(root)).length===0);await guard();await real.delete(root,{recursive:false});
   try{await names(root);throw Error('root still present')}catch(e){if(!missing(e))throw e}
   return {removed:snapshot.size+1,rootGone:true};
 }
 return {initialize,client,panel,probe,race,raceRead,externalChange,physical,archive,cleanup,seed};
}
