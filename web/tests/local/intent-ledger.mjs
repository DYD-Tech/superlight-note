import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createServer} from 'vite';
const {chromium}=await import(process.env.PW_CORE?pathToFileURL(process.env.PW_CORE):'playwright-core');
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;const objects=new Map([['notes/original.md','Original'],['notes/occupied.md','other']]);let writes=0;
try{
 await server.listen();const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
 async function session(url){
   const ctx=await browser.newContext({serviceWorkers:'block'});
   await ctx.route('**/*',async route=>{
     const u=new URL(route.request().url());
     if(u.origin!==origin)return route.abort();
     if(u.pathname!=='/__intent-fixture')return route.continue();
     const {op,path,raw,opts,lost,omit,broken}=route.request().postDataJSON();
     let value;
     if(op==='list'){
       value=[...objects.keys()].filter(p=>p.startsWith(path+'/')&&!p.slice(path.length+1).includes('/')).map(p=>({name:p.slice(path.length+1),path:p}));
       if(omit)value=value.filter(r=>!r.name.startsWith(omit));
       if(broken)value={items:value,hasMore:true};
     }else if(op==='read')value=objects.has(path)?objects.get(path):{error:'404'};
     else {
       assert.match(path,/^sync\/v1\/[a-f0-9]{32}\/intents\/[a-f0-9]{32}\.json$/);
       assert.equal(opts.overwrite,false);assert.equal(opts.dedupeName,false);
       if(objects.has(path))value={error:'409'};
       else{objects.set(path,raw);writes++;value=lost?{error:'offline'}:{path}}
     }
     await route.fulfill({json:value});
   });
   await ctx.addInitScript(()=>{
     window.signal={offline:false,lost:false,omit:'',broken:false};
     window.puter={appID:'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',
       auth:{isSignedIn:()=>true,getUser:async()=>{if(window.signal.offline)throw Error('offline');return {uuid:window.signal.owner??'fixture-owner',username:'fixture'}}},
       fs:{}};
     const request=async(op,path,raw,opts)=>{
       if(window.signal.offline)throw {code:'offline'};
       const res=await fetch('/__intent-fixture',{method:'POST',body:JSON.stringify({op,path,raw,opts,...window.signal}),headers:{'Content-Type':'application/json'}});
       const v=await res.json();if(v?.error)throw {code:v.error};return v;
     };
     Object.assign(window.puter.fs,{readdir:(p)=>request('list',typeof p==='string'?p:p.path),read:p=>request('read',p),write:(p,s,o)=>request('write',p,s,o)});
   });
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   page.on('dialog',d=>d.accept());
   await page.goto(origin+url);
   await page.getByRole('button',{name:'Cross-device sync operations (preview)',exact:true}).click();
   const panel=page.getByRole('dialog',{name:''}).filter({has:page.getByText('Cross-device sync operations (preview)',{exact:true}).last()});
   await panel.getByRole('button',{name:'Connect and read'}).click();
   await panel.getByText(/Immutable operation records verified/).waitFor();
   return {ctx,page,panel};
 }
 const a=await session('/sync/?lang=en'),b=await session('/preview/?lang=en'),c=await session('/preview/?lang=en');
 await a.panel.getByRole('textbox',{name:'Original Markdown relative path'}).fill('original.md');
 await a.panel.getByRole('button',{name:'Register verified original'}).click();
 await a.panel.getByText('Logical version: original.md').waitFor();
 await b.panel.getByRole('button',{name:'Refresh',exact:true}).click();
 await b.panel.getByText('Logical version: original.md').waitFor();
 await b.panel.getByRole('button',{name:'Acknowledge visible records'}).click();
 await b.panel.getByText(/Registered devices: 2/).waitFor();
 await c.panel.getByRole('button',{name:'Refresh',exact:true}).click();
 await c.panel.getByText('Logical version: original.md').waitFor();
 // Register third participant and capture immutable parent before disconnect.
 await c.panel.getByRole('button',{name:'Acknowledge visible records'}).click();
 await c.panel.getByText(/Registered devices: 3/).waitFor();
 await b.panel.getByRole('button',{name:'Refresh',exact:true}).click();
 await b.panel.getByText(/Registered devices: 3/).waitFor();
 await b.page.evaluate(()=>window.signal.offline=true);
 await b.panel.getByRole('button',{name:'Read offline cache'}).click();
 await b.panel.getByText(/Offline cache/).waitFor();
 await b.panel.getByRole('textbox',{name:'New relative path'}).fill('offline-name.md');
 await b.panel.getByRole('button',{name:'Record rename'}).click();
 await b.panel.getByText(/Pending: 1/).waitFor();
 const recoverFile=b.page.waitForEvent('download');
 await b.panel.getByRole('button',{name:'Export local recovery records'}).click();
 const recovery=JSON.parse(await readFile(await (await recoverFile).path(),'utf8'));
 assert.ok(recovery.rows.some(r=>r.pending&&r.valid&&JSON.parse(r.record).entry.kind==='rename'&&JSON.parse(r.record).entry.text==='Original'));
 const before=writes;
 await c.panel.getByRole('button',{name:'Record deletion'}).click();
 await c.panel.getByText(/delete ·/).waitFor();
 assert.equal(writes,before+1);
 await b.page.evaluate(()=>window.signal.offline=false);
 await b.panel.getByRole('button',{name:'Resume confirmed pending operations'}).click();
 await b.panel.getByText(/Branch conflict:/).waitFor();
 assert.equal(await b.panel.getByText(/Pending: 0/).count(),1);
 await a.panel.getByRole('button',{name:'Refresh',exact:true}).click();
 await a.panel.getByText(/Branch conflict:/).waitFor();
 const select=a.panel.getByRole('button',{name:'Select as reviewed branch result'}).last();
 await select.click();
 await a.panel.getByText(/resolve ·/).waitFor();
 await c.panel.getByRole('button',{name:'Refresh',exact:true}).click();
 await c.panel.getByText(/resolve ·/).waitFor();
 assert.equal(objects.get('notes/original.md'),'Original');assert.equal(objects.get('notes/occupied.md'),'other');assert.equal(objects.has('notes/offline-name.md'),false);
 assert.ok(await a.panel.getByText(/Physical reclamation enabled: 0 B/).count());
 // Simulate cloud write succeeds but reply is lost; the same record is verified without a duplicate.
 const res=await c.page.evaluate(async()=>{
   const {ledgerTransport,openLedger}=await import('/src/note-sync/intent-ledger.ts');
   const ledger=await openLedger(await ledgerTransport(window.puter,new AbortController().signal));
   const g=await ledger.scan();window.signal.lost=true;
   let error=false;try{await ledger.acknowledge(g.manifest)}catch{error=true}window.signal.lost=false;
   const waiting=await ledger.pending();await ledger.resume();
   const after=await ledger.pending(),seen=(await ledger.scan()).devices.size;
   ledger.close();return {error,waiting,after,seen};
 });
 assert.deepEqual(res,{error:true,waiting:1,after:0,seen:3});
 // Previously seen record omitted, incomplete pagination and changed account must fail closed.
 const gates=await c.page.evaluate(async()=>{
   const {ledgerTransport,openLedger}=await import('/src/note-sync/intent-ledger.ts');
   const l=await openLedger(await ledgerTransport(window.puter,new AbortController().signal));
   const g=await l.scan(),id=[...g.entries.keys()][0],errors=[];
   for(const [key,val] of [['omit',id],['broken',true],['owner','other']]){
     window.signal[key]=val;try{await l.scan();errors.push(false)}catch{errors.push(true)}delete window.signal[key];
   }l.close();return errors;
 });
 assert.deepEqual(gates,[true,true,true]);
 const physical=await a.page.evaluate(async()=>{
   const {openLedger,graph,retention}=await import('/src/note-sync/intent-ledger.ts');
   const {digest}=await import('/src/puter-sync/revisions.ts');
   const scope='f'.repeat(64),records=new Map(),files=new Map([['sample.md','original']]),receipts=new Map();
   let rosterComplete=false,dispatches=0,inject=false;
   const io={scope,guard:async()=>{},list:async()=>[...records.keys()],get:async id=>records.get(id)??null,create:async(id,r)=>{if(records.has(id))throw {code:'409'};records.set(id,r)},original:async p=>files.get(p)??null};
   const l=await openLedger(io,'sl-physical-fixture-'+crypto.randomUUID());let g=await l.scan();
   const hash=await digest('original');
   await l.register('sample.md',hash,g.manifest);g=await l.scan();const note=[...g.notes.keys()][0];
   // Preserve successive candidates, then an explicit logical deletion on original path.
   for(const text of ['one','two','three']){
     const tip=g.heads.get(note)[0];await l.change(note,tip.id,'edit','sample.md',text,g.manifest);g=await l.scan();
   }
   let tip=g.heads.get(note)[0];await l.change(note,tip.id,'delete','sample.md',null,g.manifest);g=await l.scan();
   const blocked=await l.applyPhysical(note,g.manifest);
   io.physical={proof:'atomic-manifest-roster-source-target-v1',
     async roster(){return {complete:rosterComplete,token:'roster-1',devices:[...g.devices]}},
     async commit(p){
       dispatches++;
       // In-memory fixture is the only backend here; this represents a single server-side atomic transaction.
       const manifest=(await graph(records,scope)).manifest,raw=files.get(p.source),observed=raw===undefined?null:await digest(raw);
       if(inject)files.set(p.source,'external writer');
       if(p.manifest!==manifest||p.roster!=='roster-1'||observed!==p.expected||files.get(p.source)!==raw||p.target!==null&&files.has(p.target)){receipts.set(p.operation,'rejected');return 'rejected'}
       if(p.target!==null)files.set(p.target,raw);files.delete(p.source);receipts.set(p.operation,'verified');
       throw Error('lost server receipt');
     },async receipt(id){return receipts.get(id)??'unknown'}};
   let badRoster=false;try{await l.applyPhysical(note,g.manifest)}catch{badRoster=true}
   rosterComplete=true;let noAck=false;try{await l.applyPhysical(note,g.manifest)}catch{noAck=true}
   await l.acknowledge(g.manifest);g=await l.scan();
   const plan=retention(g,1,0,0);
   inject=true;const rejected=await l.applyPhysical(note,g.manifest);const rejectedAgain=await l.applyPhysical(note,g.manifest);
   const survives=files.get('sample.md');
   files.set('second.md','original');await l.register('second.md',hash,g.manifest);g=await l.scan();
   const second=[...g.notes.keys()].find(id=>id!==note),secondTip=g.heads.get(second)[0];
   await l.change(second,secondTip.id,'rename','new.md','original',g.manifest);g=await l.scan();
   await l.acknowledge(g.manifest);g=await l.scan();inject=false;
   const verified=await l.applyPhysical(second,g.manifest);
   const verifiedAgain=await l.applyPhysical(second,g.manifest);
   const moved=files.get('new.md')==='original'&&!files.has('second.md');
   // Independently execute a physical deletion on its verified source.
   files.set('delete.md','original');await l.register('delete.md',hash,g.manifest);g=await l.scan();
   const deletion=[...g.notes.keys()].find(id=>id!==note&&id!==second),deleteTip=g.heads.get(deletion)[0];
   await l.change(deletion,deleteTip.id,'delete','delete.md',null,g.manifest);g=await l.scan();
   await l.acknowledge(g.manifest);g=await l.scan();
   const deleted=await l.applyPhysical(deletion,g.manifest);
   const absentAfterDelete=!files.has('delete.md');
   // A later unrelated file occupies the same original path. The completed
   // operation must only return its receipt and must not delete that new file.
   files.set('delete.md','unrelated replacement');
   const deletedAgain=await l.applyPhysical(deletion,g.manifest);
   const replacement=files.get('delete.md');
   l.close();
   return {blocked,badRoster,noAck,physicalReclaimed:plan.reclaimable,paused:plan.paused,rejected,rejectedAgain,survives,dispatches,verified,verifiedAgain,moved,deleted,absentAfterDelete,deletedAgain,replacement};
 });
 assert.deepEqual(physical,{blocked:'blocked',badRoster:true,noAck:true,physicalReclaimed:0,paused:true,rejected:'rejected',rejectedAgain:'rejected',survives:'external writer',dispatches:3,verified:'verified',verifiedAgain:'verified',moved:true,deleted:'verified',absentAfterDelete:true,deletedAgain:'verified',replacement:'unrelated replacement'});
 const archival=await b.page.evaluate(async()=>{
   const {openLedger,graph,retention}=await import('/src/note-sync/intent-ledger.ts');
   const {unpackArchive}=await import('/src/note-sync/intent-archive.ts');
   const {digest}=await import('/src/puter-sync/revisions.ts');
   const scope='a'.repeat(64),records=new Map(),archives=new Map(),index=new Map(),receipt=new Map();
   const original='\ufeffOriginal\r\n'+'Synthetic content. '.repeat(3500);
   let complete=false,interrupt=false,corrupt=false,stale=false,commits=0;
   async function get(id){if(records.has(id))return records.get(id);const found=index.get(id);if(!found)return null;return (await unpackArchive(archives.get(found.archive),scope,found.hash)).get(id)??null}
   async function all(){const out=new Map();for(const id of [...records.keys(),...index.keys()])out.set(id,await get(id));return out}
   const io={scope,guard:async()=>{},list:async()=>[...records.keys(),...index.keys()],get,create:async(id,s)=>{if(await get(id)!==null)throw {code:'409'};records.set(id,s)},original:async p=>p==='archive.md'?original:null};
   const l=await openLedger(io,'sl-archive-fixture-'+crypto.randomUUID());let g=await l.scan();
   await l.register('archive.md',await digest(original),g.manifest);g=await l.scan();const note=[...g.notes.keys()][0];
   for(let i=0;i<8;i++){await l.change(note,g.heads.get(note)[0].id,'edit','archive.md',original+'edit-'+i,g.manifest);g=await l.scan()}
   let blocked=(await l.applyArchive([g.notes.get(note)[1].id],g.manifest)).state;
   io.archive={proof:'atomic-manifest-roster-archive-delete-v1',
      async roster(){return {complete,token:'roster-archive-1',devices:[...g.devices]}},
      async createArchive(id,raw){if(interrupt){interrupt=false;throw Error('interrupted before archive write')}if(archives.has(id)){throw {code:'409'}};archives.set(id,raw)},
      async readArchive(id){const raw=archives.get(id)??null;return raw!==null&&corrupt?raw+'damaged':raw},
      async physicalRecords(){return [...records.keys()]},
      async archiveReceipt(id){return receipt.get(id)??'unknown'},
      async commitArchive(p){
        commits++;
        const logical=await all(),manifest=(await graph(logical,scope)).manifest;
        const raw=archives.get(p.archive),decoded=await unpackArchive(raw,scope,p.archiveHash);
        for(const item of p.items)if(!records.has(item.id)||await digest(records.get(item.id))!==item.hash||decoded.get(item.id)!==records.get(item.id)){receipt.set(p.operation,'rejected');return 'rejected'}
        if(stale||manifest!==p.manifest||!complete||p.roster!=='roster-archive-1'){receipt.set(p.operation,'rejected');return 'rejected'}
        // Fixture's one atomic transition: all source bytes remain recoverable from the archive index.
        for(const item of p.items){index.set(item.id,{archive:p.archive,hash:p.archiveHash});records.delete(item.id)}
        receipt.set(p.operation,'verified');throw Error('reply lost');
      }};
   let roster=false,ack=false;try{await l.archivePlan([g.notes.get(note)[1].id],g.manifest)}catch{roster=true}
   complete=true;try{await l.archivePlan([g.notes.get(note)[1].id],g.manifest)}catch{ack=true}
   await l.acknowledge(g.manifest);g=await l.scan();
   const candidates=retention(g,64*1024*1024,0,0).reviewable;
   if(candidates.length<4)throw Error('not enough candidates');
   const first=[candidates[0]],second=candidates.slice(1,4),third=[candidates[4]??candidates[3]];
   const originalManifest=g.manifest;
   stale=true;const rejected=await l.applyArchive(first,g.manifest);stale=false;
   if(!first.every(id=>records.has(id)))throw Error('stale discarded');
   const pre=await l.archivePlan(second,g.manifest);
   interrupt=true;let interrupted=false;try{await l.applyArchive(second,g.manifest)}catch{interrupted=true}
   const prior=await all();
   corrupt=true;let damaged=false;try{await l.applyArchive(second,g.manifest)}catch{damaged=true}
   corrupt=false;
   const success=await l.applyArchive(second,g.manifest),retry=await l.applyArchive(second,g.manifest);
   const after=await all(),same=[...prior].every(([id,raw])=>after.get(id)===raw)&&after.size===prior.size;
   // Fresh client proves backward-compatible graph reads through virtual IDs.
   const fresh=await openLedger(io,'sl-archive-other-'+crypto.randomUUID()),seen=await fresh.scan();
   const verified=await l.archiveReceipt(success.operation);
   fresh.close();l.close();
   return {blocked,roster,ack,interrupted,damaged,rejected:rejected.state,success:success.state,retry:retry.state,verified,same,logicalUnchanged:seen.manifest===originalManifest,physicallyRemoved:second.every(id=>!records.has(id)),saved:pre.savedPayload>0,commits};
 });
 assert.deepEqual(archival,{blocked:'blocked',roster:true,ack:true,interrupted:true,damaged:true,rejected:'rejected',success:'verified',retry:'verified',verified:'verified',same:true,logicalUnchanged:true,physicallyRemoved:true,saved:true,commits:2});
 console.log('PASS immutable cloud archive: full roster and device acknowledgments, stale atomic rejection, archive interruption and corruption before deletion, compressed byte saving, physical records removed only after independent archive, fresh session exact graph reconstruction, lost receipt and replay');
 console.log('PASS synthetic capability backend: physical action blocked without full roster/ack, atomic delete with concurrent replacement rejected, atomic rename and delete with lost reply read back, replay only checks receipt and preserves newly occupied path, physical cloud reclaim default off');
 console.log('PASS three independent browser sessions and actual /sync and /preview entries: offline rename, concurrent logical deletion, conflict selection, device confirmation, lost reply, incomplete inventory and identity rejection, no originals modified, physical reclamation gated');
}finally{await browser?.close();await server.close()}
