import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const script=file=>readFileSync(new URL('../../src/'+file+'.js',import.meta.url),'utf8')
const h='a'.repeat(64), edit='b'.repeat(64), cloud='c'.repeat(64), root='d'.repeat(64)
const encode=x=>encodeURIComponent(JSON.stringify(x))
for(const android of [true,false]){
 const window=new EventTarget(),document=new EventTarget(),storage=new Map(),grants=[],status=[]
 const navigator={onLine:true,locks:{request:async(_,opts,f)=>f({})}}
 let scheduled
 const context={window,document,navigator,crypto,Event,AbortController,
   localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
   setTimeout:(fn)=>{scheduled=fn;return 1},clearTimeout(){}}
 let job,local=h,remote=h
 function reply(value){queueMicrotask(()=>window.noteTarget.receive(job+':'+value))}
 function post(message){
   const [op,data]=message.split(':')
   if(op==='note-first-state'){job=data;reply('state|1|puter-'+h+'|off|'+root)}
   if(op==='note-auto'&&data.startsWith(job+'.')){
      reply('ready|puter-'+h+'|'+encode([['note.md',local,'']])+'|'+encode(['sample',[['note.md',remote,'']],{v:1,operations:[]}]))
   }
   if(op==='note-first-intents')reply('intents|'+encode([]))
   if(op==='note-first-grant'||op==='auto-note-first-grant'){
     assert.equal(op,android?'auto-note-first-grant':'note-first-grant')
     const grant=JSON.parse(message.slice(message.indexOf('|')+1))
     assert.equal(grant.generation,1)
     assert.equal(grant.account,h)
     assert.equal(grant.items.length,1)
     grants.push(grant.items[0].direction)
     reply('granted')
   }
   if(op==='note-first-status')reply('done|1')
   if(op==='note-puter-status')status.push(data)
 }
 if(android){window.SuperlightNotes={};window.NoteBatch={postMessage:post}}
 for(const file of ['auto-sync','sync-target'])runInNewContext(script(file),context)
 const auto=window.slNoteAuto
 auto.enable('1|puter-'+h+'|'+root,['note.md'],[['note.md',h,h]],true,true)
 window.noteTarget.background(post,()=>true)
 const sync=()=>window.noteTarget.show(true,post,()=>assert.fail('unexpected login'),'manual')
 local=edit
 await Promise.all([sync(),sync()])
 assert.deepEqual(grants,['push'])
 remote=cloud
 window.noteTarget.edit()
 const background=scheduled()
 await Promise.all([background,sync()])
 assert.deepEqual(grants,['push','pull'])
 assert.deepEqual(status,['running','done','done','running','done','done'])
 assert.equal(auto.read().bases[0][1],cloud)
 console.log('PASS '+(android?'Android':'Rust')+' simulated host messages, coalesced manual request, existing push/pull and status')
}
