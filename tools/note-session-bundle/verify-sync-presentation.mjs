// Verify real computed text/button colors on the built account/sync routes and bundled Android setup.
// Existing isolated test profile only; all files served on a temporary loopback port, fake SDK, no real notes.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync,realpathSync,statSync} from 'node:fs'
import {join,resolve,sep,extname,relative,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import http from 'node:http'

const [, ,browser,profileArg,baselineRef,published]=process.argv
assert.ok(browser&&profileArg,'Use the existing dedicated test profile')
const profile=realpathSync(profileArg)
const fixtureRoot=realpathSync(new URL('../../agent-workspace/',import.meta.url))
const rel=relative(fixtureRoot,profile)
assert.ok(rel&&!isAbsolute(rel)&&!rel.startsWith('..')&&existsSync(join(profile,'Default','Preferences')))
const portFile=join(profile,'DevToolsActivePort')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const json=async(port,route)=>(await fetch('http://127.0.0.1:'+port+route,{signal:AbortSignal.timeout(1000)})).json()
if(existsSync(portFile)){
  let running=false;try{running=!!(await json(readFileSync(portFile,'utf8').split(/\r?\n/)[0],'/json/version')).Browser}catch{}
  assert.equal(running,false,'Do not interfere with a running browser')
}
const root=fileURLToPath(new URL('../../web/dist/',import.meta.url))
const android=fileURLToPath(new URL('../../../superlight-browser-android/app/src/main/assets/',import.meta.url))
const publishedBytes=new Map()
if(published==='--published'){
  const host='https://note.dydlab.com'
  const digest=b=>createHash('sha256').update(b).digest('hex')
  for(const route of ['/account/','/sync/',...readdirSync(join(root,'assets')).map(n=>'/assets/'+n)]){
    const reply=await fetch(host+route,{cache:'no-store',redirect:'error',headers:{'Cache-Control':'no-cache'}})
    assert.equal(reply.status,200,route)
    const value=Buffer.from(await reply.arrayBuffer()),leaf=route.slice(1)+(route.endsWith('/')?'index.html':'')
    const local=readFileSync(join(root,leaf))
    const normalized=b=>route.endsWith('/')?b.toString('utf8').replaceAll('\r',''):b
    assert.equal(digest(normalized(value)),digest(normalized(local)),route)
    publishedBytes.set(leaf,value)
  }
  console.log('Verified and mapped actual published bytes',publishedBytes.size,'HTML/assets')
}
const previous=baselineRef?execFileSync('git',['show',baselineRef+':web/src/note-overlays.css'],{encoding:'utf8'}):null
const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://fixture').pathname
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:; base-uri 'none'")
  if(name==='/old-color/'&&previous){
    const page='<!doctype html><style>'+previous+'</style><dialog class="note-panel note-dialog" open><p id="status" class="note-dialog-copy" role="status">Checking connection</p></dialog>'
    res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(page)
  }
  const base=name.startsWith('/native/')?android:root
  const leaf=name.startsWith('/native/')?name.slice(8):name.slice(1)
  const f=resolve(base,leaf.endsWith('/')?leaf+'index.html':leaf)
  if(relative(base,f).startsWith('..')||!existsSync(f)||!statSync(f).isFile()){res.statusCode=404;return res.end()}
  res.setHeader('Content-Type',{'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}[extname(f)]||'application/octet-stream')
  if(published==='--published'&&base===root){
    const bytes=publishedBytes.get(relative(root,f).split(sep).join('/'))
    if(!bytes){res.statusCode=404;return res.end()}
    return res.end(bytes)
  }
  res.end(readFileSync(f))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port, ticket='11111111-1111-4111-8111-111111111111',app='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'
const owner=createHash('sha256').update(app+'\nfixture\nnotes/').digest('hex')
let child, ws, call
try{
  const began=Date.now()
  child=spawn(browser,['--user-data-dir='+profile,'--profile-directory=Default','--headless=new','--remote-debugging-port=0','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--edge-skip-compat-layer-relaunch','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],{windowsHide:true,stdio:'ignore'})
  let target
  for(let i=0;i<100&&!target;i++){await sleep(100);try{if(statSync(portFile).mtimeMs<began-25)continue;target=(await json(readFileSync(portFile,'utf8').split(/\r?\n/)[0],'/json/list')).find(x=>x.type==='page'&&x.url==='about:blank')}catch{}}
  assert.ok(target,'No owned blank test target')
  ws=new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
  let seq=0;const pending=new Map()
  ws.onmessage=e=>{const x=JSON.parse(e.data);if(pending.has(x.id)){pending.get(x.id)(x);pending.delete(x.id)}}
  call=(method,params={})=>new Promise((r,j)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);j(Error('CDP timeout '+method))},6000);pending.set(id,x=>{clearTimeout(timer);x.error?j(Error(JSON.stringify(x.error))):r(x.result)});ws.send(JSON.stringify({id,method,params}))})
  async function evaluate(expression){const x=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description??x.exceptionDetails.text);return x.result.value}
  await call('Page.enable')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:840,deviceScaleFactor:1,mobile:false})
  // Force all page network through the loopback fixture, regardless of profile cookies.
  await call('Network.enable')
  await call('Network.setBlockedURLs',{urls:['https://*','http://puter.com/*']})
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(origin)}){
    const route=new URLSearchParams(location.search),mode=route.get('scenario'),kind=location.pathname.includes('/account/');
    window.fixtureMessages=[];window.NoteDigest={postMessage:m=>fixtureMessages.push(m)};window.NoteBatch={postMessage:m=>fixtureMessages.push(m)};window.Setup={postMessage:m=>fixtureMessages.push(m)};
    let signed=['valid','mismatch','offline','expired','checking'].includes(mode);
    const fake={appID:${JSON.stringify(app)},auth:{isSignedIn:()=>signed,signIn:()=>mode==='popup-cancel'?Promise.reject({error:'auth_window_closed'}):new Promise(resolve=>window.finishLogin=()=>{signed=true;resolve()}),signOut:async()=>{signed=false},getUser:async()=>{if(mode==='checking')return new Promise(()=>{});if(mode==='offline')throw Error('network');if(mode==='expired')throw Error('invalid_token');return {uuid:mode==='mismatch'?'different':'fixture',username:'fixture'}}}};
    if(kind)Object.defineProperty(fake,'fs',{get(){throw Error('must not inspect notes')}});else fake.fs={readdir:async()=>[]};
    window.puter=fake;
  }`})
  const tone=theme=>theme==='dark'?'rgb(181, 188, 198)':'rgb(100, 107, 117)'
  const danger=theme=>theme==='dark'?'rgb(255, 137, 131)':'rgb(199, 48, 50)'
  const primary='rgb(7, 101, 215)'
  async function until(fn){for(let i=0;i<100;i++){const result=await fn();if(result)return result;await sleep(30)}throw Error('Status did not settle '+JSON.stringify(await evaluate("document.body.innerText")))}
  const status=()=>evaluate(`(()=>{const el=document.querySelector('dialog[open] [role=status]'),b=document.querySelector('dialog[open] .note-primary');const cancel=document.querySelector('dialog[open] button');return el&&{text:el.textContent,color:getComputedStyle(el).color,kind:el.dataset.kind||'',action:b?.textContent,actionColor:b&&getComputedStyle(b).color,hidden:b?.hidden,cancelColor:cancel&&getComputedStyle(cancel).color}})()`)
  const check=async(pattern,color,action)=>{const s=await until(async()=>{const x=await status();return x&&pattern.test(x.text)&&x});assert.equal(s.color,color,s.text);if(action){assert.equal(s.action,action);assert.equal(s.actionColor,primary);assert.equal(s.hidden,false)}return s}
  if(previous){await call('Page.navigate',{url:origin+'/old-color/'});await until(()=>evaluate("!!document.querySelector('#status')"));const old=await evaluate("getComputedStyle(document.querySelector('#status')).color");assert.equal(old,danger('light'));console.log('BASELINE role=status rendered red',old)}
  for(const theme of ['light','dark'])for(const type of ['account','sync']){
    async function open(mode,lang='zh-CN'){
      await call('Page.navigate',{url:origin+'/'+type+'/?host=browser&surface=inline&theme='+theme+'&lang='+lang+'&scenario='+mode+'#'+ticket+'!'+owner})
      await until(()=>evaluate("!!document.querySelector('dialog[open] [role=status]')&&location.search.includes('scenario="+mode+"')"))
    }
    const neutral=tone(theme),red=danger(theme)
    await open('checking');await check(/正在检查连接/,neutral)
    await open('missing');const offer=await check(type==='account'?/连接 Puter 账号后/:/请连接 Puter/,neutral,'连接');assert.equal(offer.cancelColor,neutral)
    await evaluate("document.querySelector('#connect').click()");await check(/正在连接 Puter/,neutral)
    await evaluate("document.querySelector('#"+(type==='account'?'cancel':'scan')+"').click()")
    await check(/已取消/,neutral)
    await evaluate("window.finishLogin?.()")
    await sleep(100)
    assert.ok(!(await evaluate("fixtureMessages")).some(m=>m.startsWith('note-account:')||m.startsWith('note-digest:')))
    await open('popup-cancel');await check(type==='account'?/连接 Puter 账号后/:/请连接 Puter/,neutral,'连接')
    await evaluate("document.querySelector('#connect').click()");await check(/已取消连接/,neutral,'连接')
    await open('mismatch');await check(/原.*笔记账号|原来的笔记账号/,neutral,'重新连接')
    await open('expired');await check(/连接已失效/,neutral,'重新连接')
    await open('offline');await check(/失败|未能完整读取/,red,'重试')
    await open('valid');await check(type==='account'?/已提交连接结果/:/已读取云端笔记/,neutral)
    await open('missing','en');await check(/Connect your Puter account/,neutral,'Connect')
    console.log('PASS real built',type,theme,'check/missing/connect/cancel/popup-cancel/mismatch/expired/failure/valid/en')
  }
  for(const theme of ['light','dark']){
    await call('Page.navigate',{url:origin+'/native/note-setup.html?theme='+theme})
    await until(()=>evaluate("typeof Setup.onmessage==='function'"))
    await evaluate("Setup.onmessage({data:'account|"+theme+"|zh-CN'})")
    await check(/正在检查连接/,tone(theme))
    await evaluate("cancelSetup()")
    await evaluate("Setup.onmessage({data:'puter|"+theme+"|zh-CN'})")
    const state=await evaluate("fixtureMessages.findLast(m=>m.startsWith('note-first-state:')).split(':')[1]")
    await evaluate("noteTarget.receive('"+state+":state|1|legacy|off|vault')")
    await check(/正在比较本机和云端笔记/,tone(theme))
    const id=await evaluate("fixtureMessages.findLast(m=>m.startsWith('note-auto:compare-')).slice('note-auto:compare-'.length)")
    await evaluate("noteTarget.receive('"+id+":error')")
    await check(/操作未完成/,danger(theme),'重试')
    await evaluate("document.querySelector('dialog[open] .note-primary').click()")
    await check(/正在比较本机和云端笔记/,tone(theme))
    console.log('PASS real Android bundled setup',theme,'account/check, compare/error/retry')
  }
}finally{
  if(call){try{await call('Browser.close')}catch{}}
  ws?.close()
  if(child&&!child.killed&&child.exitCode===null){for(let i=0;i<20&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill()}
  await new Promise(r=>server.close(r))
}
