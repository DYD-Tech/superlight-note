import {strict as assert} from 'node:assert'
import {buildSync} from 'esbuild'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const js=buildSync({entryPoints:['src/preview-page.ts'],bundle:true,write:false,format:'iife',loader:{'.css':'empty'}}).outputFiles[0].text
const appID='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'
const owner=createHash('sha256').update([appID,'selected','notes/'].join('\n')).digest('hex')
const id='11111111-1111-4111-8111-111111111111'
for(const scenario of ['old','auto','ready','login','cancel','desktop','quiet','missing','wrong','network','expired','reconnect','denied','wrongChoice']){
  const comparing=['quiet','missing','wrong','network','expired','denied'].includes(scenario)
  const auto=comparing||scenario==='auto'
  const nodes={},calls=[],messages=[],ledgerReads=[];const stores=new Map()
  const indexedDB={open(name){const req={};queueMicrotask(()=>{const fresh=!stores.has(name),store=stores.get(name)??new Map();stores.set(name,store);req.result={close(){},createObjectStore(){},transaction(){const tx={objectStore(){return {get:k=>op(()=>store.get(k)),put:(v,k)=>op(()=>store.set(k,v)),getAll:()=>op(()=>[...store.values()]),delete:k=>op(()=>store.delete(k))}}};function op(fn){const result={};queueMicrotask(()=>{result.result=fn();tx.oncomplete?.()});return result}return tx}};if(fresh)req.onupgradeneeded?.();req.onsuccess?.()});return req}}
  const node=()=>({
    dataset:{},
    showModal(){
      assert.equal(nodes['sync-heading']?.autofocus,true)
      assert.equal(nodes['sync-heading']?.tabIndex,-1)
    },
    set id(value){nodes[value]=this},
    hasAttribute:()=>true,replaceChildren(){},append(){},after(){},setAttribute(){},removeAttribute(){},addEventListener(){}
  })
  const document={body:node(),documentElement:node(),querySelector:q=>nodes[q]??=node(),createElement:node,getElementById:q=>q==='preview'?node():nodes[q]}
  let uuid=['desktop','ready','quiet','network','expired','reconnect','denied'].includes(scenario)?'selected':['login','cancel','missing','wrongChoice'].includes(scenario)?'':'old'
  const sdk={appID,auth:{isSignedIn:()=>!!uuid,async getUser(){if(scenario==='network')throw Error('offline');if(scenario==='expired'||(scenario==='reconnect'&&!calls.length))throw {code:'invalid_token'};return {uuid,username:'same-display-name'}},
    async signOut(){uuid='';calls.push('out')},async signIn(){uuid=scenario==='wrongChoice'?'other':'selected';calls.push('in')}},
    fs:{async readdir(input){const path=typeof input==='string'?input:input.path;if(path?.startsWith('sync/v1/')){ledgerReads.push(path);return []}calls.push('read');if(scenario==='denied')throw {code:'unauthorized'};return []}}}
  const window={puter:sdk,addEventListener(){},NoteDigest:{postMessage:m=>messages.push(m)}}
  if(scenario==='desktop'){window.chrome={webview:window.NoteDigest};delete window.NoteDigest}
  window.parent=window.top=window
  const location={search:'?host=browser&lang=en'+(comparing?'&auto=1&compare=1':auto?'&auto=1':''),hash:'#'+id+(auto?'.':'!')+owner}
  runInNewContext(js,{document,window,parent:window,navigator:{language:'en',locks:{request:async(_,cb)=>cb()}},indexedDB,location,URLSearchParams,crypto,AbortController,TextEncoder,TextDecoder,setTimeout,clearTimeout,Option:class{}})
  const until=async f=>{for(let i=0;i<100&&!f();i++)await wait(10);assert.ok(f(),nodes['#status'].textContent)}
  if(scenario==='wrongChoice'){
    await until(()=>!nodes['#connect'].disabled)
    nodes['#connect'].onclick()
    await until(()=>nodes['#connect'].textContent==='Reconnect')
    assert.deepEqual(calls,['in','out'])
    assert.equal(uuid,'')
    assert.deepEqual(messages,[])
    continue
  }
  if(scenario==='reconnect'){
    await until(()=>!nodes['#connect'].disabled)
    assert.deepEqual(calls,[])
    nodes['#connect'].onclick()
    await until(()=>messages.length>0)
    assert.deepEqual(calls,['out','in','read'])
    continue
  }
  if(comparing){
    await until(()=>messages.length>0)
    assert.deepEqual(calls,['quiet','denied'].includes(scenario)?['read']:[])
    if(scenario==='quiet'){assert.ok(messages[0].startsWith('note-compare-digest:'+id+':'+owner+':'));assert.ok(ledgerReads.length>0)}
    else assert.deepEqual(messages,[(['network','denied'].includes(scenario)?'note-auto-abort:':'note-auth-needed:')+id])
    continue
  }
  if(['ready','desktop'].includes(scenario)){
    await until(()=>messages.length>0)
    assert.deepEqual(calls,['read'])
    assert.ok(messages[0].startsWith('note-digest:'+id+':'+owner+':'))
    continue
  }
  if(['login','cancel'].includes(scenario)){
    await until(()=>!nodes['#connect'].disabled)
    assert.deepEqual(calls,[])
    if(scenario==='cancel'){
      nodes['#scan'].onclick()
      assert.deepEqual(messages,['note-cancel:'+id])
      assert.deepEqual(calls,[])
    }else{
      nodes['#connect'].onclick()
      await until(()=>messages.length>0)
      assert.deepEqual(calls,['in','read'])
    }
    continue
  }
  await until(()=>nodes['#connect'].textContent==='Reconnect')
  assert.deepEqual(calls,[])
  if(auto){assert.deepEqual(messages,['note-auto-abort:'+id]);continue}
  nodes['#connect'].onclick()
  assert.equal(nodes['#preview'].hidden,true)
  assert.equal(nodes['#scan'].textContent,'Cancel')
  await until(()=>messages.length>0)
  assert.ok(messages[0].startsWith('note-digest:'+id+':'+owner+':'))
  assert.deepEqual(calls,['out','in','read'])
}
console.log('verified host owner + wrong-account manual and automatic guards')
