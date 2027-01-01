// From web/: npm run build && node --experimental-vm-modules tests/puter-sync/inline-consent.mjs
// Executes the built /sync/ entry and its real static imports. DOM, SDK, directory, and bridge are synthetic.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import { createContext, SourceTextModule } from 'node:vm'

const dist=new URL('../../dist/',import.meta.url)
const html=readFileSync(new URL('sync/index.html',dist),'utf8')
const asset=html.match(/src="(\/assets\/preview-page-[\w-]+\.js)"/)?.[1]
assert.ok(asset,'build the /sync/ entry before running this test')
const entryUrl=new URL(asset.slice(1),dist)
const app='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'
const owner = createHash('sha256').update(app+'\nuser\nnotes/').digest('hex')
const id = '11111111-1111-4111-8111-111111111111'
function gate() {
  let resolve, reject
  const promise = new Promise((ok,fail)=>{resolve=ok;reject=fail})
  return {promise,resolve,reject}
}
async function scenario(mode) {
  const login=gate(), calls=[], events=[]
  let sdkScript
  const element=()=>({style:{},dataset:{},textContent:'',setAttribute(){},append(){},replaceChildren(){},
    hasAttribute:()=>true,showModal(){},focus(){},addEventListener(){},remove(){}})
  const els=new Map()
  const get=k=>{if(!els.has(k))els.set(k,element());return els.get(k)}
  const document={documentElement:element(),body:element(),querySelector:get,getElementById:id=>get('#'+id),createElement:element,
    head:{appendChild(script){assert.equal(script.src,'https://js.puter.com/v2/');sdkScript=script}}}
  const window=new EventTarget()
  Object.assign(window,{parent:window,top:window,NoteDigest:{postMessage:m=>{
    events.push([m,get('#status').textContent,get('#connect').hidden])
  }}})
  let signed=mode==='valid'||mode==='expired'||mode==='mismatch'
  const sdk={appID:app,auth:{isSignedIn:()=>signed,
    signIn:async()=>{calls.push('signIn');await login.promise;signed=true},
    getUser:async()=>{calls.push('who');if(mode==='expired')throw Error('invalid_token');
      return {username:'synthetic',uuid:mode==='mismatch'?'other':'user'}}},
    fs:{readdir:async()=>{calls.push('list');return []}}}
  const ctx=createContext({window,parent:window,document,crypto,TextEncoder,TextDecoder,AbortController,Event,URLSearchParams,
    localStorage:{getItem:()=>null}, navigator:{language:'zh',userAgent:'Android'},
    location:{search:'?host=browser&surface=inline',hash:'#'+id+'!'+owner}})
  const cache=new Map()
  function load(url){
    assert.ok(url.href.startsWith(new URL('assets/',dist).href),'local build assets only')
    if(!cache.has(url.href))cache.set(url.href,new SourceTextModule(readFileSync(url,'utf8'),{context:ctx,identifier:url.href}))
    return cache.get(url.href)
  }
  const entry=load(entryUrl)
  await entry.link((specifier,ref)=>load(new URL(specifier,ref.identifier)))
  await entry.evaluate()
  assert.ok(sdkScript)
  // The native host is still showing the local checking card; handoff must not be announced yet.
  assert.deepEqual(events,[],'consent announced while SDK check is still pending')
  if(mode==='abandon')window.dispatchEvent(new Event('pagehide'))
  if(mode==='offline')sdkScript.onerror();else {window.puter=sdk;sdkScript.onload()}
  const until=async(p)=>{for(let i=0;i<1000&&!p();i++)await tick();assert.ok(p(),'async route did not settle')}
  if(mode==='abandon'){await tick();assert.deepEqual(events,[]);return}
  await until(()=>events.length)
  if(mode==='valid'){
    assert.ok(events[0][0].startsWith('note-digest:'+id+':'+owner+':'))
    assert.ok(calls.includes('who') && calls.includes('list') && !calls.includes('signIn'))
  } else {
    const expected=mode==='offline'?/未能完整读取/:mode==='expired'?/授权已过期/:mode==='mismatch'?/账号不同/:/请授权/
    assert.equal(events[0][0],'note-consent-ready:'+id)
    assert.match(events[0][1],expected)
    assert.equal(events[0][2],false)
    assert.ok(!calls.includes('list'))
    if(mode==='authorize'){
      get('#connect').onclick()
      assert.equal(get('#connect').hidden,true)
      login.resolve();await until(()=>events.length===2)
      assert.ok(events[1][0].startsWith('note-digest:'+id+':'+owner+':'))
      assert.equal(events.filter(e=>e[0]==='note-consent-ready:'+id).length,1)
      assert.equal(calls.filter(c=>c==='signIn').length,1)
      assert.ok(calls.includes('list'))
      return
    }
    if(mode==='late-login'){
      get('#connect').onclick()
      assert.equal(get('#connect').hidden,true)
      assert.deepEqual(calls,['signIn'])
      get('#scan').onclick()
      login.resolve();await tick()
      assert.deepEqual(events.map(e=>e[0]),['note-consent-ready:'+id,'note-cancel:'+id])
      assert.deepEqual(calls,['signIn'])
      return
    }
  }
  assert.equal(events.length,1)
}
for(const mode of ['missing','valid','expired','mismatch','offline','abandon','late-login','authorize']){
  await scenario(mode)
  console.log('PASS inline',mode)
}
