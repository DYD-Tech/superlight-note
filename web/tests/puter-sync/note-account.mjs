// Run after npm run build: the actual /account/ module and dependencies, in memory.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {setImmediate as tick} from 'node:timers/promises'
import {createContext,SourceTextModule} from 'node:vm'

const dist=new URL('../../dist/',import.meta.url)
const html=readFileSync(new URL('account/index.html',dist),'utf8')
assert.ok(html.includes('name="sl-note-account-entry" content="1"'))
const entry=new URL(html.match(/<script type="module"[^>]*src="(\/assets\/index-[\w-]+\.js)"/)[1].slice(1),dist)
const app='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'
const key=who=>createHash('sha256').update(app+'\n'+who+'\nnotes/').digest('hex')
const ticket='11111111-1111-4111-8111-111111111111'
async function until(predicate){for(let i=0;i<1000&&!predicate();i++)await tick();assert.ok(predicate(),'async action did not settle')}
async function verify(mode){
  let script,loginResolve, signed=['valid','wrong','wrong-then-correct','expired','other-unbound','wrong-app'].includes(mode)
  let who=['wrong','wrong-then-correct','wrong-after-login','other-unbound'].includes(mode)?'other':'note-user'
  const calls=[], events=[]
  const els=new Map()
  const get=k=>{if(!els.has(k))els.set(k,{style:{},dataset:{},textContent:'',addEventListener(){},showModal(){},focus(){},remove(){}});return els.get(k)}
  const document={documentElement:get('html'),body:get('body'),querySelector:get,createElement:tag=>tag==='link'?{relList:{supports:()=>true}}:get('sdk'),
    head:{appendChild(el){assert.equal(el.src,'https://js.puter.com/v2/');script=el}}}
  const window=new EventTarget();window.top=window
  if(mode!=='public')window.NoteDigest={postMessage:m=>events.push(m)}
  const sdk={get appID(){return mode==='wrong-app'?'wrong':mode==='app-after-login'&&!signed?undefined:app},auth:{isSignedIn:()=>signed,
    signIn:async()=>{calls.push('login');await new Promise(ok=>loginResolve=ok);signed=true},
    signOut:async()=>{calls.push('logout');signed=false},
    getUser:async()=>{calls.push('identity');if(mode==='expired')throw Error('invalid_token');return {uuid:who,username:'synthetic note'}}}}
  // None of the scenarios can touch directories, upload, download or inspect app data.
  Object.defineProperty(sdk,'fs',{get(){throw Error('account-only route must not access filesystem')}})
  const scope=mode==='other-unbound'?'':'!'+key('note-user')
  const ctx=createContext({window,document,crypto,TextEncoder,AbortController,Event,URLSearchParams,localStorage:{getItem:()=>null},
    navigator:{language:'en',userAgent:'Android'},location:{search:'?host=browser&surface=inline&lang=en',hash:'#'+ticket+scope}})
  const modules=new Map()
  function load(url){
    assert.ok(url.href.startsWith(new URL('assets/',dist).href))
    if(!modules.has(url.href))modules.set(url.href,new SourceTextModule(readFileSync(url,'utf8'),{context:ctx,identifier:url.href}))
    return modules.get(url.href)
  }
  const host=load(entry);await host.link((spec,ref)=>load(new URL(spec,ref.identifier)));await host.evaluate()
  if(mode==='public'){assert.equal(script,undefined);assert.deepEqual(events,[]);return}
  assert.ok(script);assert.deepEqual(events,[])
  if(mode==='abandon')window.dispatchEvent(new Event('pagehide'))
  if(mode==='offline')script.onerror();else {window.puter=sdk;script.onload()}
  if(mode==='abandon'){await tick();assert.deepEqual(events,[]);assert.deepEqual(calls,[]);return}
  await until(()=>events.length)
  const success='note-account:'+ticket+':'+key(who)+':synthetic%20note'
  if(mode==='valid'||mode==='other-unbound'){assert.deepEqual(events,[success]);assert.deepEqual(calls,['identity']);return}
  assert.equal(events[0],'note-consent-ready:'+ticket)
  assert.equal(get('#connect').hidden,false)
  assert.equal(get('#status').dataset.kind,['wrong-app','offline'].includes(mode)?'error':'normal')
  if(mode==='missing')assert.equal(get('#connect').textContent,'Connect')
  if(mode==='wrong'){assert.match(get('#status').textContent,/original note account/);assert.deepEqual(calls,['identity'])}
  if(mode==='expired')assert.match(get('#status').textContent,/expired/)
  if(mode==='wrong-app'||mode==='offline')assert.match(get('#status').textContent,/Could not connect/)
  if(mode==='wrong-then-correct'){
    assert.match(get('#status').textContent,/original note account/)
    get('#connect').onclick();await until(()=>!!loginResolve);who='note-user';loginResolve()
    await until(()=>events.length===2)
    assert.equal(events[1],'note-account:'+ticket+':'+key('note-user')+':synthetic%20note')
    assert.deepEqual(calls,['identity','logout','login','identity']);return
  }
  if(mode==='wrong-after-login'){
    get('#connect').onclick();await until(()=>!!loginResolve);loginResolve();await until(()=>calls.includes('logout')&&get('#connect').hidden===false)
    assert.deepEqual(events,[events[0]]);assert.match(get('#status').textContent,/original note account/);assert.equal(signed,false)
    get('#cancel').onclick();assert.equal(events[1],'note-cancel:'+ticket);return
  }
  if(mode==='authorize'||mode==='app-after-login'||mode==='late'){
    get('#connect').onclick();await until(()=>!!loginResolve)
    assert.equal(get('#connect').hidden,true)
    if(mode==='late')get('#cancel').onclick()
    loginResolve();await tick()
    if(mode!=='late'){await until(()=>events.length===2);assert.deepEqual(events,[events[0],success]);assert.deepEqual(calls,['login','identity']);return}
    assert.deepEqual(events,[events[0],'note-cancel:'+ticket]);assert.deepEqual(calls,['login']);return
  }
  get('#cancel').onclick()
  assert.deepEqual(events,[events[0],'note-cancel:'+ticket])
}
for(const mode of ['public','missing','valid','wrong','wrong-then-correct','wrong-after-login','other-unbound','expired','wrong-app','offline','abandon','late','authorize','app-after-login']){
  await verify(mode);console.log('PASS note-account',mode)
}
