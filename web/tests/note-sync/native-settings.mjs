import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Synthetic native bridge. Never launches a browser or touches a real library.
const window=new EventTarget(), document=new EventTarget(), storage=new Map(), sent=[]
const navigator={onLine:true,locks:{request:async(_,opts,f)=>f({})}}
let dialog, ticket, expire
const opened=[]
const node=()=>({focus(){document.activeElement=this},style:{},dataset:{},setAttribute(){},append(){},prepend(){},remove(){},removeAttribute(k){if(k==='open')this.open=false},showModal(){this.open=true},close(){this.open=false;this.onclose()},click(){if(!this.disabled)this.onclick()}})
document.createElement=tag=>{
  const el=node()
  if(tag==='dialog'){
    dialog=el
    el.firstChild={...node(),children:[node(),node(),node()]}
    el.buttons=[node(),node()]
    el.querySelectorAll=()=>el.buttons
  }
  return el
}
document.createTextNode=text=>text
document.body=node()
const context={window,document,navigator,crypto,Event,AbortController,TextEncoder,
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  setTimeout:(fn,ms)=>{if(ms===120000)expire=fn;return 1},clearTimeout(){}}
for(const file of ['auto-sync','sync-target'])runInNewContext(readFileSync(new URL('../../src/'+file+'.js',import.meta.url),'utf8'),context)
const target=window.noteTarget, auto=window.slNoteAuto
const send=m=>sent.push(m)
const h='a'.repeat(64), puter='puter-'+h,dav='dav-'+h, encode=value=>encodeURIComponent(JSON.stringify(value))
const note=encode([['sample.md',h,'']])
const cloud=encode(['sample',[['sample.md',h,'']],{v:1,operations:[]}])
target.background(send,()=>true)
async function start(mode,active=dav,username='sample'){
  sent.length=0
  opened.length=0
  await target.show(true,send,id=>opened.push(id),mode,username)
  const heading=dialog.firstChild.children[0]
  assert.equal(heading.tabIndex,-1)
  assert.equal(heading.autofocus,true)
  const tab=shiftKey=>dialog.onkeydown({key:'Tab',shiftKey,preventDefault(){}})
  heading.focus()
  tab(false)
  assert.equal(document.activeElement,dialog.buttons[0])
  tab(true)
  assert.equal(document.activeElement,dialog.buttons[0])
  const id=sent[0].split(':')[1]
  target.receive(id+':state|1|'+active+'|off|vault')
  assert.deepEqual(opened,[])
  if(mode==='dav')ticket=sent.at(-1).split(':')[1]
  else {
    assert.match(sent.at(-1),/^note-auto:compare-[a-f0-9-]{36}$/)
    ticket=sent.at(-1).slice('note-auto:compare-'.length)
  }
  return dialog.buttons
}
const bind=()=>sent.some(m=>m.startsWith('note-first-bind:'))
const preview=()=>target.receive(ticket+':ready|'+puter+'|'+note+'|'+cloud)
for(const mobile of [false,true]){
  if(mobile){window.NoteBatch={postMessage:send};window.SuperlightNotes={}}
  else window.chrome={webview:{}}
  for(const result of ['auth','error','timeout','close','ready']){
    const [back,go]=await start('puter')
    assert.equal(sent.includes('note-first-local:'+ticket),!mobile)
    const late=expire
    if(result==='close')back.click()
    else if(result==='timeout')expire()
    else if(result==='ready')preview()
    else target.receive(ticket+':'+result)
    assert.equal(sent.filter(m=>m==='note-auto:stop').length,1)
    target.receive(ticket+':auth')
    late()
    assert.equal(opened.length,result==='auth'?1:0)
    if(result==='auth'){
      assert.notEqual(opened[0],ticket)
      assert.equal(target.consent(ticket,true),false)
      assert.equal(target.consent(opened[0],true),true)
      assert.equal(dialog.open,false)
      assert.equal(target.consent(opened[0],false),true)
      assert.equal(dialog.open,true)
      target.receive(opened[0]+':cancelled')
    }else if(result!=='close'){
      if(result==='ready')assert.equal(go.textContent,'开启同步')
      else assert.equal(go.textContent,'重试')
      back.click()
    }
    assert.ok(!bind()&&!sent.some(m=>m.includes('grant:')))
  }
  delete window.NoteBatch;delete window.SuperlightNotes;delete window.chrome
}
for(const mode of ['cancel','error','wrong-account','stale','ok']){
  const [cancel,go]=await start('puter',dav,mode==='wrong-account'?'other':'sample')
  if(mode==='error')target.receive(ticket+':error')
  else preview()
  assert.ok(!bind())
  if(mode==='ok'){
    assert.equal(go.textContent,'开启同步')
    dialog.onkeydown({key:'Tab',shiftKey:true,preventDefault(){}})
    assert.equal(document.activeElement,go)
  }
  if(mode!=='cancel')go.click()
  if(mode==='stale'||mode==='ok'){
    assert.ok(bind())
    if(mode==='ok')assert.equal(document.activeElement,dialog.firstChild.children[0])
    assert.equal(auto.read(),null)
    target.receive(ticket+(mode==='ok'?':state|2|'+puter+'|'+dav+'|vault':':error'))
  }else assert.ok(!bind())
  if(mode!=='ok'){cancel.click();assert.equal(auto.read(),null)}
}
assert.equal(auto.read().scope,'2|'+puter+'|vault')
assert.equal(auto.read().twoWay,true)
assert.equal(auto.read().bases[0][0],'sample.md')
const saved=auto.read()
auto.recordTransfers(saved,[{path:'received.md',expected:h}])
assert.equal(auto.read().bases.length,2)
auto.recordTransfers(saved,[{path:'stale.md',expected:h}])
assert.equal(auto.read().bases.length,2)
const [cancel,go]=await start('dav',puter)
target.receive(ticket+':ready|'+dav+'|'+note+'|')
go.click();go.click()
assert.ok(bind())
assert.ok(auto.read())
target.receive(ticket+':state|2|'+dav+'|'+puter+'|vault')
assert.equal(auto.read(),null)
for (const reason of ['conflict','collision','cancelled','root','desktop','android']){
  const mobile=reason==='android'
  if(mobile) window.NoteBatch={postMessage:send}
  const [back,yes]=await start('puter')
  if(reason==='cancelled'){
    target.receive(ticket+':cancelled')
    assert.ok(!bind())
    continue
  }
  const other=reason==='conflict'?'sample.md':reason==='collision'?'Sample.md':'cloud.md'
  const remote=encode(['sample',[[other,'b'.repeat(64),'']],{v:1,operations:[]}])
  target.receive(ticket+':ready|'+puter+'|'+note+'|'+remote)
  assert.ok(!bind())
  if(reason==='conflict'||reason==='collision'){
    assert.equal(yes.textContent,'重新比较')
    back.click()
    continue
  }
  yes.click();yes.click()
  assert.equal(sent.filter(m=>m.startsWith('note-first-bind:')).length,1)
  assert.ok(!sent.some(m=>m.includes('grant:')))
  target.receive(ticket+':state|2|'+puter+'|'+dav+'|'+(reason==='root'?'changed':'vault'))
  const grant=sent.find(m=>m.includes('note-first-grant:'))
  if(reason==='root'){assert.ok(!grant);back.click();continue}
  assert.equal(grant.startsWith('auto-'),mobile)
  const job=grant.split(':')[1].split('|')[0]
  const plan=JSON.parse(grant.slice(grant.indexOf('|')+1))
  assert.equal(plan.root,'vault')
  assert.deepEqual(plan.items.map(r=>[r.path,r.direction]),[['sample.md','send'],['cloud.md','receive']])
  target.receive(job+':granted')
  assert.equal(sent.at(-1),'note-auto:batch-'+job)
  target.receive(job+':done|2')
  assert.equal(auto.read().bases.length,2)
  assert.ok(sent.includes('note-tree'))
  auto.disable()
}
{
 const [back,go]=await start('puter');
 target.receive(ticket+':ready|'+puter+'|'+note+'|'+encode(['sample',[['sample.md',h,'']]]));
 assert.ok(!bind()&&!sent.some(m=>m.includes('grant:')));
 back.click();
}
console.log('PASS native settings preview, cancel, compare failure, account mismatch, stale binding, two-way opt-in and DAV switch')
