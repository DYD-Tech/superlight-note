// Exercise the real dialog, keyboard and CSS with a previously provisioned test browser.
// No real account, note, new profile or browser-visible window.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { join, resolve, sep, extname } from 'node:path';
import { build } from 'esbuild';

const [, , browser, profileArg, captureDir] = process.argv;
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
  const path = new URL(req.url, 'http://fixture').pathname;
  res.setHeader('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data: blob:; worker-src 'self' blob:");
  if (path === '/fixture/') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(page);
  }
  const file = resolve(dist, '.'+(path.endsWith('/') ? path+'index.html' : path));
  if (!file.startsWith(resolve(dist)+sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.statusCode=404; return res.end();
  }
  const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp'};
  res.setHeader('Content-Type',mime[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
let child, ws, call;
try {
  const started = Date.now();
  child = spawn(browser, ['--user-data-dir='+profile,'--profile-directory=Default','--headless=new',
    '--remote-debugging-port=0','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-extensions','--edge-skip-compat-layer-relaunch','about:blank'], {windowsHide:true,stdio:'ignore'});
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
    const vk={Tab:9,Escape:27,Enter:13,' ':32}[key];
    for(const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code:key===' '?'Space':key,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:shift?8:0});
  };
  const focus=()=>evaluate('(()=>{let e=document.activeElement,c=getComputedStyle(e),p=getComputedStyle(e,"::after"),r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {id:e.id,tag:e.tagName,visible:e.matches(":focus-visible"),outline:c.outlineColor,style:c.outlineStyle,outlineWidth:c.outlineWidth,pseudo:p.content,pseudoStyle:p.borderTopStyle,pseudoColor:p.borderTopColor,pseudoWidth:p.borderTopWidth,pseudoRadius:p.borderTopLeftRadius,pseudoTop:p.top,pseudoPointer:p.pointerEvents,inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,uncovered:e===hit||e.contains(hit)}})()');
  const hasIndicator=f=>f.style==='solid' && parseFloat(f.outlineWidth)>0 || !['none','normal'].includes(f.pseudo) && f.pseudoStyle==='solid' && parseFloat(f.pseudoWidth)>0;
  const expectCardFocus=(f,expected,scheme,forced)=>{
    const ink=scheme==='light'?'rgb(100, 107, 117)':'rgb(181, 188, 198)';
    assert(f.id===expected&&f.visible&&f.inside&&f.uncovered&&hasIndicator(f),JSON.stringify(f));
    assert.equal(f.pseudoStyle,'solid',JSON.stringify(f));
    assert.equal(f.pseudoPointer,'none');
    assert(parseFloat(f.pseudoRadius)>=6&&parseFloat(f.pseudoRadius)<=8,JSON.stringify(f));
    assert(parseFloat(f.pseudoTop)>=3&&parseFloat(f.pseudoTop)<=4,JSON.stringify(f));
    if(!forced) {assert.equal(f.pseudoWidth,'1px');assert.equal(f.pseudoColor,ink);}
    else {assert(parseFloat(f.pseudoWidth)>=1,JSON.stringify(f));assert.notEqual(f.pseudoColor,ink);}
  };
  const nav=async route=>{
    const url=origin+route;
    await call('Page.navigate',{url});
    await wait('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"');
  };
  const openAutomatic=()=>wait('document.querySelector("#sign-in-dialog")?.open && !document.querySelector("#sign-in-confirm")?.disabled');
  const noAutoButton=async()=>{
    const f=await focus();
    assert(await evaluate('window.puter?.auth?.isSignedIn?.()===false && !document.querySelector("#sign-in-status").textContent'),JSON.stringify(await evaluate('({puter:!!window.puter,status:document.querySelector("#sign-in-status").textContent})')));
    assert.equal(f.id,'sign-in-title',JSON.stringify(f));
    assert(!hasIndicator(f),JSON.stringify(f));
    assert(await evaluate('Array.from(document.querySelectorAll("#sign-in-dialog button")).every(e=>{const c=getComputedStyle(e),p=getComputedStyle(e,"::after");return c.outlineStyle==="none"&&(p.content==="none"||p.content==="normal"||p.borderTopStyle==="none")})'));
  };
  const capture=async name=>{
    if(!captureDir)return;
    const rect=await evaluate('(()=>{let r=document.querySelector("#sign-in-dialog").getBoundingClientRect();return {x:Math.max(0,r.x-40),y:Math.max(0,r.y-44),width:Math.min(innerWidth,r.width+80),height:Math.min(innerHeight,r.height+88),scale:1}})()');
    const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip:rect});
    const file=join(captureDir,name);
    assert(!existsSync(file),'Refusing to overwrite an existing screenshot');
    writeFileSync(file,Buffer.from(shot.data,'base64'));
  };
  // The actual built site's auth module is untouched: inject only an unsigned test SDK.
  // CSP prevents any outgoing SDK/data calls; no live account or note is opened.
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.puter={auth:{isSignedIn(){return false},signIn(){throw Error('offline test: no real auth')}},fs:new Proxy({},{get(){return()=>{throw Error('offline fixture forbids data')}}})};"});
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'},{name:'forced-colors',value:'none'}]});
  await call('Emulation.setDeviceMetricsOverride',{width:1100,height:880,deviceScaleFactor:1,mobile:false});
  // First real navigation, no click, no key event in this renderer.
  await nav('/app/?signin=1&lang=zh');
  await openAutomatic(); await noAutoButton();
  await capture('focus-v2-automatic.png');
  await key('Tab'); expectCardFocus(await focus(),'sign-in-cancel','light',false);
  await capture('focus-v2-keyboard.png');
  await key('Tab'); expectCardFocus(await focus(),'sign-in-confirm','light',false);
  await key('Tab'); expectCardFocus(await focus(),'sign-in-cancel','light',false);
  await key('Tab',true); expectCardFocus(await focus(),'sign-in-confirm','light',false);
  await key('Escape'); await wait('!document.querySelector("#sign-in-dialog").open');
  console.log('PASS real fresh /app/?signin=1, title then Tab wraps, Escape');
  // Repeat via the actual public sign-in link, explicitly keyboard initiated navigation.
  await nav('/');
  for(let i=0;i<25;i++){
    await key('Tab');
    if(await evaluate(`document.activeElement.matches('a[href*="signin=1"]')`)) break;
  }
  assert(await evaluate(`document.activeElement.matches('a[href*="signin=1"]')`),'public sign-in link not keyboard reachable');
  await key('Enter'); await wait('location.pathname==="/app/"&&new URLSearchParams(location.search).get("signin")==="1"');
  await openAutomatic(); await noAutoButton();
  await key('Tab',true);expectCardFocus(await focus(),'sign-in-confirm','light',false);
  await key('Tab');expectCardFocus(await focus(),'sign-in-cancel','light',false);
  await key('Escape');await wait('!document.querySelector("#sign-in-dialog").open');
  console.log('PASS real keyboard-triggered public navigation, automatic title focus, Shift+Tab');
  // Unadorned /app/ is a welcome preview; sync/preview must not auto-open a login card.
  for(const route of ['/app/','/preview/','/sync/']){
    await nav(route);
    if(route==='/app/') await wait('document.querySelector("#boot").hidden && !document.querySelector("#app").hidden');
    assert(await evaluate('!document.querySelector("dialog[open]")'),'unexpected auto-open: '+route);
  }
  console.log('PASS actual ordinary /app/, /preview/ and /sync/ initial navigation');

  const id=async expected=>assert.equal((await focus()).id,expected);
  for(const [scheme,width,height,forced] of [
    ['light',1100,880,false],['dark',1100,880,false],['light',360,300,false],['light',360,300,true],
  ]){
    await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme},{name:'forced-colors',value:forced?'active':'none'}]});
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<800});
    const url=origin+'/fixture/?'+scheme+width+height+forced;
    await call('Page.navigate',{url});
    await wait('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"');
    await mouse('#open-login');
    await wait('document.querySelector("#sign-in-dialog").open && !document.querySelector("#sign-in-confirm").disabled');
    const init=await focus();
    assert(init.id==='sign-in-cancel'&&!init.visible&&!hasIndicator(init),JSON.stringify(init));
    await key('Tab');
    expectCardFocus(await focus(),'sign-in-confirm',scheme,forced);
    await key('Tab');await id('sign-in-cancel');
    await key('Tab',true);await id('sign-in-confirm');
    await key('Escape');await id('open-login');
    await key(' ');await wait('document.querySelector("#sign-in-dialog").open');
    expectCardFocus(await focus(),'sign-in-cancel',scheme,forced);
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
