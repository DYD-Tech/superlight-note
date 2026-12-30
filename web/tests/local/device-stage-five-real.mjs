import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';
const {chromium}=await import(process.env.PW_CORE?pathToFileURL(process.env.PW_CORE):'playwright-core');
if(process.argv[2]!=='--confirm-isolated-test-profile'||!(/^[a-f0-9]{64}$/.test(process.env.STAGE4_TEST_ACCOUNT??'')))throw Error('Isolated test profile confirmation required');
const root='sl-lab-'+randomUUID().replaceAll('-',''),account=process.env.STAGE4_TEST_ACCOUNT;
const b=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:'tests/local/device-stage-five-real-entry.ts',name:'Stage5DeviceReal',formats:['iife'],fileName:'stage5-device-real'}}});
const code=[b].flat()[0].output[0].code,browser=await chromium.connectOverCDP('http://127.0.0.1:19874');
try{
 const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>p.url()==='https://note.dydlab.com/preview/');assert.equal(pages.length,1);
 const page=pages[0];await page.evaluate(async({code,root,account})=>{(0,eval)(code);window.stage5=await window.Stage5DeviceReal.isolatedDevice(root,account)}, {code,root,account});
 console.log('Test root',root);
 await page.evaluate(()=>window.stage5.initialize());
 const preview=await page.evaluate(()=>window.stage5.openPanel());assert.equal(preview.writes,0);
 page.on('dialog',d=>d.accept());
 const panel=page.getByRole('dialog').filter({hasText:'Stage 5 isolated confirmed transfers'});
 await panel.getByText('Upload: web-send.md',{exact:true}).click();
 await panel.getByText('Download: web-receive.md',{exact:true}).click();
 await panel.getByRole('button',{name:'Confirm binding and selected transfers'}).click();
 await panel.getByText(/Verified 2 \/ 2/).waitFor({timeout:180000});
 const result=await page.evaluate(()=>window.stage5.result());
 assert.deepEqual(result,{cloudSend:true,cloudConflict:true,localReceive:true,localConflict:true,service:'puter',writes:3});
 console.log('PASS real Puter and actual new device confirmation panel: independent OPFS, read-only comparison, two selected transfers, original conflicts intact',JSON.stringify(result));
 await panel.evaluate(el=>{el.close();el.remove()});
 const cleaned=await page.evaluate(()=>window.stage5.cleanup());assert.equal(cleaned.rootGone,true);
 console.log('Isolated cloud and OPFS cleaned',JSON.stringify(cleaned));
 await page.evaluate(()=>{delete window.stage5;delete window.Stage5DeviceReal});
}catch(e){console.error('STOP. Only named isolated test root may need verified cleanup',root,e?.message??e);throw e}
finally{await browser.close()}
