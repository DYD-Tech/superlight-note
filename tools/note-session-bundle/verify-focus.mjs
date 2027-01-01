// Exercise the real dialog, keyboard and CSS with a previously provisioned test browser.
// No real account, note, new profile or browser-visible window.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';

const [, , browser, profileArg] = process.argv;
assert(browser && profileArg, 'Pass the browser executable and existing dedicated test profile directory');
const profile = realpathSync(profileArg);
assert(existsSync(join(profile, 'Default', 'Preferences')), 'Use an existing dedicated test profile');
const portFile = join(profile, 'DevToolsActivePort');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = async (port, route) =>
  (await fetch('http://127.0.0.1:'+port+route, {signal: AbortSignal.timeout(1200)})).json();
if (existsSync(portFile)) {
  let running = false;
  try { running = Boolean((await json(readFileSync(portFile, 'utf8').split(/\r?\n/)[0], '/json/version')).Browser); } catch {}
  assert(!running, 'Test profile is already active; do not interfere');
}
const web = fileURLToPath(new URL('../../web/', import.meta.url));
const dist = join(web, 'dist');
const css = readdirSync(join(dist, 'assets')).filter(f => /^index-.*\.css$/.test(f));
assert.equal(css.length, 1, 'Build the web application first');
const dialogs = readFileSync(join(web, 'app/index.html'), 'utf8').match(/<dialog\b[\s\S]*?<\/dialog>/g).join('');
const { outputFiles } = await build({
  stdin: {contents: "export {mountDialogs} from './dialogs'; export {mountWebAuth} from './web-auth';", resolveDir: join(web, 'src')},
  bundle: true, globalName:'fixture', write:false,
  loader:{'.html':'text'},
  plugins:[{name:'offline', setup(b) {
    b.onLoad({filter:/puter\.ts$/}, () => ({contents:"export async function loadPuter(){throw Error('offline')}"}));
  }}],
});
const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
  +readFileSync(join(dist, 'assets', css[0]), 'utf8')+'</style><body><button id="open-login">Login</button><button id="open-rename">Rename</button>'
  +dialogs+'<div id="app"></div><script>'+outputFiles[0].text
  +'\nconst q=x=>document.querySelector(x);q("#app").className=innerWidth<800?"shell-mobile":"shell-desktop";'
  +'const auth=fixture.mountWebAuth(async()=>{});const d=fixture.mountDialogs({saveNow:async()=>false,snapshot:()=>({statusText:"failed"})});'
  +'q("#open-login").onclick=()=>auth.show();q("#open-rename").onclick=()=>d.rename("test","note",async()=>({ok:false,message:"duplicate"}));</script>';
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:");
  res.end(page);
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
let child, ws, call;
try {
  const started = Date.now();
  child = spawn(browser, ['--user-data-dir='+profile,'--profile-directory=Default','--headless=new',
    '--remote-debugging-port=0','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-extensions','about:blank'], {windowsHide:true,stdio:'ignore'});
  let target;
  for (let i=0; i<100 && !target; i++) {
    await delay(120);
    try {
      if (statSync(portFile).mtimeMs < started-25) continue;
      const targets = await json(readFileSync(portFile,'utf8').split(/\r?\n/)[0], '/json/list');
      target = targets.find(t=>t.type==='page' && t.url==='about:blank');
    } catch {}
  }
  assert(target,'No owned blank test browser target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let seq=0; const pending=new Map();
  ws.onmessage=e=>{
    const value=JSON.parse(e.data);
    if(pending.has(value.id)){pending.get(value.id)(value);pending.delete(value.id);}
  };
  call = (method,params={}) => new Promise((resolve,reject)=>{
    const id=++seq;
    const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},5000);
    pending.set(id,v=>{clearTimeout(timeout);if(v.error) reject(Error(JSON.stringify(v.error)));else resolve(v.result);});
    ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const v=await call('Runtime.evaluate',{expression,returnByValue:true});
    assert(!v.exceptionDetails,JSON.stringify(v.exceptionDetails));
    return v.result.value;
  };
  const wait=async expression=>{
    for(let i=0;i<60;i++){if(await evaluate(expression))return;await delay(50);}
    throw Error('Timed out: '+expression);
  };
  const mouse=async selector=>{
    const coord=await evaluate('(()=>{let r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    for(const type of ['mousePressed','mouseReleased']) await call('Input.dispatchMouseEvent',{...coord,type,button:'left',clickCount:1});
  };
  const key=async (key,shift=false)=>{
    const vk={Tab:9,Escape:27,' ':32}[key];
    for(const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code:key===' '?'Space':key,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:shift?8:0});
  };
  const focus=()=>evaluate('(()=>{let e=document.activeElement,c=getComputedStyle(e),r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {id:e.id,visible:e.matches(":focus-visible"),outline:c.outlineColor,style:c.outlineStyle,inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,uncovered:e===hit||e.contains(hit)}})()');
  const id=async expected=>assert.equal((await focus()).id,expected);
  for(const [scheme,width,height,forced] of [
    ['light',1100,880,false],['dark',1100,880,false],['light',360,300,false],['light',360,300,true],
  ]){
    await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme},{name:'forced-colors',value:forced?'active':'none'}]});
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<800});
    const url=origin+'/?'+scheme+width+height+forced;
    await call('Page.navigate',{url});
    await wait('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"');
    await mouse('#open-login');
    await wait('document.querySelector("#sign-in-dialog").open && !document.querySelector("#sign-in-confirm").disabled');
    const init=await focus();
    assert(init.id==='sign-in-cancel'&&!init.visible&&init.style==='none',JSON.stringify(init));
    await key('Tab');
    const keyboard=await focus();
    const ink=scheme==='light'?'rgb(32, 35, 40)':'rgb(241, 242, 244)';
    assert(keyboard.id==='sign-in-confirm'&&keyboard.visible&&keyboard.style==='solid'&&keyboard.inside&&keyboard.uncovered,JSON.stringify(keyboard));
    if(!forced)assert.equal(keyboard.outline,ink);
    await key('Tab');await id('sign-in-cancel');
    await key('Tab',true);await id('sign-in-confirm');
    await key('Escape');await id('open-login');
    await key(' ');await wait('document.querySelector("#sign-in-dialog").open');
    const opened=await focus();assert(opened.id==='sign-in-cancel'&&opened.visible,JSON.stringify(opened));
    if(!forced)assert.equal(opened.outline,ink);
    await key('Escape');await id('open-login');
    await mouse('#open-rename');await wait('document.querySelector("#rename-dialog").open');
    const input=await focus();assert.equal(input.id,'rename-name');
    if(!forced)assert.equal(input.outline,'rgb(7, 101, 215)');
    await key('Escape');await id('open-rename');
    console.log('PASS actual input focus',scheme,width,height,'forced colors',forced);
  }
} finally {
  if(ws?.readyState===1&&call){
    await call('Storage.clearDataForOrigin',{origin,storageTypes:'all'}).catch(()=>{});
    try { ws.send(JSON.stringify({id:999999,method:'Browser.close'})); } catch {}
    ws.close();
  }
  if(child){
    for(let i=0;i<30&&child.exitCode===null;i++) await delay(100);
    if(child.exitCode===null) child.kill();
  }
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
