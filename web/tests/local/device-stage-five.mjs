import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const {chromium}=await import(process.env.PW_CORE?pathToFileURL(process.env.PW_CORE):'playwright-core');
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
 await server.listen();const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
 const ctx=await browser.newContext({serviceWorkers:'block'});
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await ctx.addInitScript(()=>{
   window.fixtureCloud=new Map([['notes/receive.md','\ufeffRemote\r\n'],['notes/tree/child.md','Child'],['notes/both.md','Cloud version']]);
   window.fixtureUser='stage5-fixture';window.writes=0;
   // Intercept only the browser's window opening in this isolated fixture; verify the target URL, then navigate.
   window.open=url=>{window.requestedSyncUrl=String(url);return null};
   window.puter={appID:'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',auth:{isSignedIn:()=>true,getUser:async()=>({uuid:window.fixtureUser,username:'fixture'})},fs:{
     readdir:async({path})=>{
       if(path!=='notes'&&path!=='notes/tree')throw Error('scope');
       const start=path+'/';const names=new Map();
       for(const k of window.fixtureCloud.keys())if(k.startsWith(start)){const [name,...rest]=k.slice(start.length).split('/');names.set(name,{name,isDir:rest.length>0})}
       return [...names.values()];
     },
     read:async p=>{if(!window.fixtureCloud.has(p))throw {code:'404'};return new Blob([window.fixtureCloud.get(p)])},
     write:async(p,text,opts)=>{
       if(!/^sync\/v1\/[a-f0-9]{32}\/[a-f0-9]{32}\.(md|json)$/.test(p)&&p!=='notes/send.md')throw Error('write scope');
       if(opts.overwrite!==false||opts.dedupeName!==false||window.fixtureCloud.has(p))throw {code:'409'};
       window.writes++;window.fixtureCloud.set(p,text);return {path:p};
     }
   }};
 });
 let page=await ctx.newPage();page.on('dialog',d=>d.accept());
 await page.goto(origin+'/app/?local=1&lang=en');
 await page.locator('#app:not([hidden])').waitFor();
 await page.evaluate(async()=>{const {LocalVault}=await import('/src/local-vault.ts');const v=await LocalVault.device();await v.create('send.md','Local');await v.create('both.md','Local version')});
 await page.locator('#sync-tree').click();
 await page.waitForFunction(()=>window.requestedSyncUrl==='/sync/?lang=en&local=device');
 await page.goto(origin+await page.evaluate(()=>window.requestedSyncUrl));
 await page.locator('select').filter({has:page.locator('option[value=puter]')}).selectOption('puter');
 await page.getByRole('button',{name:'Preview',exact:true}).waitFor();
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 await page.getByRole('button',{name:'Confirm binding and selected transfers'}).waitFor();
 assert.equal(await page.evaluate(()=>window.writes),0);
 for(const text of ['Upload: send.md','Download: receive.md','Download: tree/child.md'])await page.getByText(text,{exact:true}).click();
 await page.getByRole('button',{name:'Confirm binding and selected transfers'}).click();
 await page.getByText(/Verified 3 \/ 3/).waitFor({timeout:20000});
 const result=await page.evaluate(async()=>{
   const {LocalVault}=await import('/src/local-vault.ts');const v=await LocalVault.device();
   return {send:window.fixtureCloud.get('notes/send.md'),bothCloud:window.fixtureCloud.get('notes/both.md'),bothLocal:(await v.readEntry('both.md')).raw,receive:(await v.readEntry('receive.md')).raw,nested:(await v.readEntry('tree/child.md')).raw,writes:window.writes}
 });
 assert.deepEqual(result,{send:'Local',bothCloud:'Cloud version',bothLocal:'Local version',receive:'\ufeffRemote\r\n',nested:'Child',writes:3});
 const exportFile=page.waitForEvent('download');await page.getByRole('button',{name:'Export device pending records'}).click();
 const backup=JSON.parse(await readFile(await (await exportFile).path(),'utf8'));
 assert.equal(backup.outgoing.length,1);assert.equal(backup.incoming.length,2);assert.equal(backup.outgoing[0].text,'Local');
 // Disable, preserve in/out queue, no automatic operation or file change.
 await page.getByRole('button',{name:'Turn off device sync'}).click();await page.getByText('Device sync is off.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.writes),3);
 // Account changed after the read-only preview: no new binding or write.
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 await page.getByRole('button',{name:'Confirm binding and selected transfers'}).waitFor();
 await page.evaluate(()=>{window.fixtureUser='other-fixture'});
 await page.getByRole('button',{name:'Confirm binding and selected transfers'}).click();
 await page.getByText('Incomplete. Preview again; unconfirmed records remain.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.writes),3);
 // A fresh comparison of the switched account still requires an explicit local-library acknowledgement.
 await page.locator('#connect').click();
 if(!(await page.getByRole('button',{name:'Preview',exact:true}).isVisible()))await page.locator('#connect').click();
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 const confirmNew=page.getByRole('button',{name:'Confirm binding and selected transfers'});
 await confirmNew.waitFor();
 await confirmNew.click();
 await page.getByText('Confirm use of this same local library with the different account first.',{exact:true}).waitFor();
 await page.getByLabel(/Bind this same local library to a different account/).check();
 await confirmNew.click();
 await page.getByText(/Verified 0 \/ 0/).waitFor();
 assert.equal(await page.evaluate(()=>window.writes),3);
 console.log('PASS website formal device binding, read-only preview, confirmed send/receive/nested BOM, conflict preservation, queue export, turn off and account switch rejection');
}finally{await browser?.close();await server.close()}
