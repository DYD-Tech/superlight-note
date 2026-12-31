import {strict as assert} from 'node:assert'
import {buildSync} from 'esbuild'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const js=buildSync({entryPoints:['src/preview-page.ts'],bundle:true,write:false,format:'iife',loader:{'.css':'empty'}}).outputFiles[0].text
const appID='app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba'
const owner=createHash('sha256').update([appID,'selected','notes/'].join('\n')).digest('hex')
const id='11111111-1111-4111-8111-111111111111'
for(const auto of [false,true]){
  const nodes={},calls=[],messages=[]
  const node=()=>({hasAttribute:()=>true,replaceChildren(){},append(){},after(){},setAttribute(){},removeAttribute(){},addEventListener(){}})
  const document={documentElement:{},querySelector:q=>nodes[q]??=node(),createElement:node,getElementById:q=>q==='preview'?node():null}
  let uuid='old'
  const sdk={appID,auth:{isSignedIn:()=>!!uuid,async getUser(){return {uuid,username:'same-display-name'}},
    async signOut(){uuid='';calls.push('out')},async signIn(){uuid='selected';calls.push('in')}},
    fs:{async readdir(){calls.push('read');return []}}}
  const window={puter:sdk,addEventListener(){},NoteDigest:{postMessage:m=>messages.push(m)}}
  window.parent=window.top=window
  const location={search:'?host=browser&lang=en'+(auto?'&auto=1':''),hash:'#'+id+(auto?'.':'!')+owner}
  runInNewContext(js,{document,window,parent:window,navigator:{language:'en'},location,URLSearchParams,crypto,AbortController,TextEncoder,TextDecoder,setTimeout,clearTimeout,Option:class{}})
  const until=async f=>{for(let i=0;i<100&&!f();i++)await wait(10);assert.ok(f(),nodes['#status'].textContent)}
  await until(()=>nodes['#connect'].textContent==='Switch account')
  assert.deepEqual(calls,[])
  if(auto){assert.deepEqual(messages,['note-auto-abort:'+id]);continue}
  nodes['#connect'].onclick()
  await until(()=>nodes['#connect'].textContent==='Refresh')
  nodes['#scan'].onclick()
  await until(()=>messages.length>0)
  assert.ok(messages[0].startsWith('note-digest:'+id+':'+owner+':'))
  assert.deepEqual(calls,['out','in','read'])
}
console.log('verified host owner + wrong-account manual and automatic guards')
