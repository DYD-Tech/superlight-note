// Opt-in: uses the previously authorized, separately configured Edge test profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';
const {chromium}=await import(process.env.PW_CORE?pathToFileURL(process.env.PW_CORE):'playwright-core');
if(process.argv[2]!=='--confirm-isolated-test-profile'||!/^\w{64}$/.test(process.env.STAGE4_TEST_ACCOUNT??''))throw Error('Explicit isolated account fingerprint required');
const account=process.env.STAGE4_TEST_ACCOUNT,root='sl-lab-'+randomUUID().replaceAll('-','');
const result=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:'tests/local/intent-real-entry.ts',name:'Stage4Real',formats:['iife'],fileName:'stage4-real'}}});
const bundled=[result].flat()[0].output[0].code, browser=await chromium.connectOverCDP('http://127.0.0.1:19874');
let extra,old;
try{
 const matches=browser.contexts().flatMap(c=>c.pages()).filter(p=>p.url()==='https://note.dydlab.com/preview/');
 assert.equal(matches.length,1,'known test preview page only');
 old=matches[0];
 async function attach(page){
   await page.waitForFunction(()=>window.puter?.appID==='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'&&window.puter.auth.isSignedIn(),{},{timeout:30000});
   await page.evaluate(({code,root,account})=>{(0,eval)(code);return window.Stage4Real.isolated(root,account).then(s=>{window.stage4=s})},{code:bundled,root,account});
 }
 await attach(old);
 console.log('test root',root);
 await old.evaluate(()=>window.stage4.initialize());
 console.log('exclusive isolated root initialized');
 const exclusive=await old.evaluate(()=>window.stage4.probe());assert.equal(exclusive.sequentialExclusive,true);
 extra=await old.context().newPage();await extra.goto('https://note.dydlab.com/preview/');await attach(extra);
 const race=await Promise.all([old.evaluate(()=>window.stage4.race('A')),extra.evaluate(()=>window.stage4.race('B'))]);
 const actual=await old.evaluate(()=>window.stage4.raceRead());assert.equal(actual,await extra.evaluate(()=>window.stage4.raceRead()));
 console.log('REAL Puter exclusive sequential and concurrent test',JSON.stringify({race,actual}));
 if(race.filter(x=>x==='accepted').length!==1)throw Error('exclusive creation NOT established, abort logical mutations');
 let note=await old.evaluate(async()=>{
   const {ledger,io}=await window.stage4.client('a');window.stage4a=ledger;window.stage4io=io;
   let g=await ledger.scan();const seed=window.stage4.seed;
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(seed))),x=>x.toString(16).padStart(2,'0')).join('');
   await ledger.register('seed.md',hash,g.manifest);g=await ledger.scan();return [...g.notes.keys()][0]
 });
 console.log('registered original with stable identity');
 // Four successive edits allow a non-protected historical version after acknowledgements.
 for(let i=0;i<4;i++){
   await old.evaluate(async({note,i})=>{
     const l=window.stage4a,g=await l.scan(),v=g.heads.get(note)[0];
     await l.change(note,v.id,'edit','seed.md',window.stage4.seed+'Synthetic repeating payload. '.repeat(500)+'edit-'+i,g.manifest);
   },{note,i});console.log('appended candidate',i+1);
 }
 await extra.evaluate(async note=>{
   const {ledger,io}=await window.stage4.client('b');window.stage4b=ledger;window.stage4io=io;
   let g=await ledger.scan();await ledger.acknowledge(g.manifest);g=await ledger.scan();
   const head=g.heads.get(note)[0];await ledger.queueChange(note,head.id,'rename','rename-a.md',g.manifest);
   if(await ledger.pending()!==1)throw Error('offline queue');
 },note);
 await old.evaluate(async note=>{
   const l=window.stage4a,g=await l.scan(),head=g.heads.get(note)[0];await l.change(note,head.id,'delete','seed.md',null,g.manifest);
 },note);
 await extra.evaluate(async note=>{
   const l=window.stage4b,g=await l.resume(),tips=g.heads.get(note);
   if(tips.length!==2||!tips.some(x=>x.kind==='delete')||!tips.some(x=>x.kind==='rename')||await l.pending()!==0)throw Error('logical conflict');
 },note);
 console.log('REAL Puter offline-origin rename + deletion branches both visible');
 // The actual shared panel rendered in authenticated test preview, using only isolated transport.
 await extra.evaluate(()=>window.stage4.panel('b'));
 extra.on('dialog',d=>d.accept());
 const panel=extra.locator('dialog').filter({hasText:'Cross-device sync operations (preview)'});
 await panel.getByRole('button',{name:'Connect and read'}).click();
 await panel.getByText(/Branch conflict:/).waitFor({timeout:180000});
 const chosen=panel.locator('section').filter({hasText:'Branch conflict:'}).locator('div').filter({hasText:'rename ·'}).filter({has:extra.getByRole('button',{name:'Select as reviewed branch result'})}).last();
 await chosen.getByRole('button',{name:'Select as reviewed branch result'}).click();
 await panel.getByText(/resolve ·/).waitFor({timeout:180000});
 await panel.getByRole('button',{name:'Close',exact:true}).click();
 const visible=await old.evaluate(async note=>{
   const g=await window.stage4a.scan();
   return {tips:g.heads.get(note).length,kind:g.heads.get(note)[0].kind,original:(await window.stage4io.original('seed.md'))===window.stage4.seed};
 },note);
 assert.deepEqual(visible,{tips:1,kind:'resolve',original:true});
 console.log('REAL Puter shared conflict panel selected branch; both original and all records retained');
 // A lost acknowledgement writes only once, then exact immutable read-back recovers.
 const lost=await extra.evaluate(async()=>{
   window.stage4b.close();
   const {ledger,writes}=await window.stage4.client('b',true);let failed=false;
   const g=await ledger.scan();try{await ledger.acknowledge(g.manifest)}catch{failed=true}
   const pending=await ledger.pending(),writes1=writes();ledger.close();
   const again=await window.stage4.client('b');window.stage4b=again.ledger;await again.ledger.resume();
   return {failed,pending,writes1,writes2:again.writes(),remaining:await again.ledger.pending()}
 });
 assert.deepEqual(lost,{failed:true,pending:1,writes1:1,writes2:0,remaining:0});
 await old.evaluate(async()=>{const l=window.stage4a,g=await l.scan();await l.acknowledge(g.manifest)});
 const archive=await old.evaluate(async()=>{
   const l=window.stage4a,g=await l.scan();
   const candidates=[...g.versions.values()].filter(v=>v.kind==='edit').slice(0,2).map(v=>v.id);
   if(candidates.length!==2)throw Error('archive fixture');
   return window.stage4.archive(candidates);
 });
 assert.ok(archive.savedPayload>0&&archive.copies===2&&archive.ledgerUnchanged);
 console.log('REAL Puter archive bytes verified and two disposable duplicate copies removed',JSON.stringify(archive));
 await old.evaluate(()=>window.stage4.externalChange());
 const external=await old.evaluate(async note=>{
   const l=window.stage4a,g=await l.scan(),tip=g.heads.get(note)[0];let blocked=false;
   try{await l.change(note,tip.id,'edit',tip.path,'unsafe update',g.manifest)}catch{blocked=true}
   return {blocked,original:(await window.stage4io.original('seed.md')).endsWith('external version'),physical:await l.applyPhysical(note,g.manifest)};
 },note);
 assert.deepEqual(external,{blocked:true,original:true,physical:'blocked'});
 console.log('REAL Puter external original change blocked; production physical capability remains blocked');
 const physical=await old.evaluate(()=>window.stage4.physical());
 assert.deepEqual(physical,{rename:true,delete:true,unconditionalDeleteAfterExternalEdit:true});
 console.log('REAL Puter disposable native SDK rename and unconditional delete after known test race',JSON.stringify(physical));
 const expected=await old.evaluate(async()=>{
   const l=window.stage4a,g=await l.scan();
   return {intents:[...g.entries.keys()].map(id=>id+'.json'),probe:['exclusive.json','race.json','external-copy.md','history-archive.json'],notes:['seed.md','occupied.md','physical-renamed.md']};
 });
 await extra.evaluate(()=>window.stage4b.close());await old.evaluate(()=>window.stage4a.close());
 const removed=await old.evaluate(expected=>window.stage4.cleanup(expected),expected);
 console.log('REAL Puter test cleanup',JSON.stringify(removed));
 assert.equal(removed.rootGone,true);
 // Only these three explicit test database names, never account/global storage.
 await old.evaluate(async root=>{
   for(const d of ['a','b','c'])await new Promise((ok,no)=>{const req=indexedDB.deleteDatabase('sl-real-intents-'+root+'-'+d);req.onsuccess=()=>ok();req.onerror=()=>no(req.error);req.onblocked=()=>no(Error('isolated db still open'))});
   delete window.stage4;delete window.stage4a;delete window.stage4io;delete window.Stage4Real;
 },root);
 console.log('PASS real Puter isolated adapter and shared preview; no physical product actions enabled');
}catch(e){console.error('STOP; only the named test root may need verified cleanup',root,e?.message??e);throw e}
finally{await extra?.close();await browser.close()}
