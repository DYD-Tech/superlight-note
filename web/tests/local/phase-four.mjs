import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {unzipSync} from 'fflate';
const {chromium}=await import(process.env.PW_CORE?pathToFileURL(process.env.PW_CORE):'playwright-core');
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
  await server.listen();
  const origin=new URL(server.resolvedUrls.local[0]).origin;
  browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await ctx.addInitScript(()=>{
    window.fixtureCloud=new Map([['pair.md','\ufeffCloud\r\n']]);
    window.puter={appID:'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',auth:{isSignedIn:()=>true,getUser:async()=>({uuid:'fixture-owner',username:'fixture'})},fs:{
      readdir:async({path})=>{if(path!=='notes')throw Error('scope');return [...window.fixtureCloud.keys()].map(name=>({name}))},
      read:async(path)=>{if(!path.startsWith('notes/'))throw Error('scope');return new Blob([window.fixtureCloud.get(path.slice(6))])}
    }};
  });
  const page=await ctx.newPage();page.setDefaultTimeout(8000);
  await page.goto(origin+'/app/?local=1&lang=en');
  await page.locator('#app:not([hidden])').waitFor();
  await page.evaluate(async()=>{
    const {LocalVault}=await import('/src/local-vault.ts'); const v=await LocalVault.device();
    await v.create('pair.md','Local\n');
    await v.create('before.md','0');let prev='0';
    for(const t of ['1','2','3','4']){await v.write('before.md',t,prev);prev=t}
    // Abort the history write: a failed preimage cannot authorize deleting or renaming a file.
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(...args){if(this.name==='info')throw new DOMException('Synthetic quota','QuotaExceededError');return add.apply(this,args)};
    try {
      for(const op of [()=>v.delete('before.md'),()=>v.rename('before.md','after.md'),()=>v.write('before.md','new','4')]){
        let blocked=false;try{await op()}catch(e){blocked=e.name==='QuotaExceededError'}
        if(!blocked||await v.read('before.md')!=='4')throw Error('quota protection');
      }
    } finally {IDBObjectStore.prototype.add=add}
    await v.rename('before.md','after.md');await v.delete('after.md');
    try{await v.write('before.md','delayed','4');throw Error('resurrected')}catch(e){if(e.name!=='LocalConflict')throw e}
    if((await v.list()).some(i=>i.rel==='before.md'||i.rel==='after.md'))throw Error('unexpected resurrection');
  });
  async function history(){
    await page.locator('#sidebar .who').click();
    await page.locator('.local-menu').getByText('Local history and recovery',{exact:true}).click();
    return page.getByRole('dialog').filter({has:page.getByText('Local history and recovery',{exact:true})});
  }
  const dialog=await history();
  const snap=dialog.getByRole('combobox');
  await snap.selectOption({index:0});
  assert.match(await snap.locator('option:checked').textContent(),/Conflict draft/);
  await dialog.getByRole('button',{name:'Restore as local copy'}).click();
  await dialog.getByText(/^Copy: Recovered-history-/).waitFor();
  const copy=(await dialog.getByText(/^Copy: /).textContent()).slice(6);
  await page.evaluate(async name=>{
    const {LocalVault}=await import('/src/local-vault.ts'),v=await LocalVault.device();
    await v.rename(name,'my-copy.md');await v.write('my-copy.md','my edits','delayed');
  },copy);
  await dialog.getByRole('button',{name:'Restore as local copy'}).click();
  await dialog.getByText(/Not confirmed/).waitFor();
  const dl=page.waitForEvent('download');await dialog.getByRole('button',{name:'Export snapshot'}).click();
  assert.equal((await readFile(await (await dl).path())).toString(),'delayed');
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  const check=await page.evaluate(async()=>{
    const {LocalVault}=await import('/src/local-vault.ts'),v=await LocalVault.device();
    const h=await import('/src/note-sync/local-history.ts');
    let rows=await h.historyList(),plan=h.cleanupPlan(rows);
    const original=rows.filter(x=>x.path==='before.md');if(!plan.candidates.length||!original.some(x=>x.kind==='rename'))throw Error('fixture');
    await h.remember('late.md','conflict','pinned');let stale=false;
    try{await h.clean(plan)}catch{stale=true}
    if(!stale||!(await v.list()).some(i=>i.rel==='my-copy.md'))throw Error('stale');
    rows=await h.historyList();plan=h.cleanupPlan(rows);
    const result=await Promise.allSettled([h.clean(plan),h.clean(plan)]);
    const kept=await h.historyList();
    if(kept.filter(m=>m.kind==='previous'&&m.path==='before.md').length!==2||kept.filter(m=>m.kind!=='previous').length!==rows.filter(m=>m.kind!=='previous').length)throw Error('retention');
    for(const m of kept)await h.snapshot(m.id);
    const fail=(k)=>new Promise((ok,no)=>{const r=indexedDB.open('sl-local-history-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction('text','readwrite');tx.objectStore('text').put('bad',k);tx.oncomplete=()=>{db.close();ok()};tx.onerror=()=>no(tx.error)}});
    await fail(kept[0].id);let corrupt=false;try{await h.clean(h.cleanupPlan(kept))}catch{corrupt=true}
    return {writers:result.filter(x=>x.status==='fulfilled').length,corrupt,unchanged:(await h.historyList()).length===kept.length,copy:await v.read('my-copy.md'),noReplay:!(await v.list()).some(i=>i.rel.startsWith('Recovered-history-'))};
  });
  assert.deepEqual(check,{writers:1,corrupt:true,unchanged:true,copy:'my edits',noReplay:true});
  await page.goto(origin+'/sync/?local=device&lang=en');await page.locator('select').filter({has:page.locator('option[value=puter]')}).selectOption('puter');
  await page.locator('#scan').getByText('Preview',{exact:true}).waitFor();await page.locator('#scan').click();
  await page.getByText(/^Conflicts ·/).click();
  const exportBoth=page.getByRole('button',{name:'Export both: pair.md'});
  const both=page.waitForEvent('download');await exportBoth.click();const zip=unzipSync(await readFile(await (await both).path()));
  assert.deepEqual(Buffer.from(zip['local/pair.md']),Buffer.from('Local\n'));assert.deepEqual(Buffer.from(zip['cloud/pair.md']),Buffer.from('\ufeffCloud\r\n'));
  await page.evaluate(()=>window.fixtureCloud.set('pair.md','Changed again'));
  await exportBoth.click();await page.getByText('Could not verify both versions. Preview again.').waitFor();
  await page.evaluate(()=>{window.puter.fs.readdir=async()=>({items:[{name:'pair.md'}],hasMore:true})});
  await page.locator('#scan').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.toLowerCase().includes('incomplete'));
  assert.equal(await exportBoth.count(),0);
  console.log('PASS quota before original changes and incomplete pagination');
  console.log('PASS local edit, offline rename/delete, stale conflict, manual restore/export, replay after user edit, stale/concurrent cleanup, protected records, corruption, verified two-copy export and changed-cloud rejection');
}finally{await browser?.close();await server.close()}
