import { strict as assert } from 'node:assert'
import { buildSync } from 'esbuild'
import { runInNewContext } from 'node:vm'
const bundle = (entry) => buildSync({entryPoints:['src/'+entry+'.ts'],bundle:true,write:false,format:'iife',globalName:'lib'}).outputFiles[0].text
const js=bundle('puter-session')
const marker='sl-puter-disconnect', key='puter.auth.token.v2'
const map=new Map()
const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
function page(account){
  const window=new EventTarget(), writes=[]
  const context={window,localStorage:storage,sessionStorage:{removeItem(){}},Event}
  runInNewContext(js,context)
  let resolve, notifications=0
  window.addEventListener('sl-puter-disconnected',()=>notifications++)
  const sdk={authToken:account,auth:{
    signIn:()=>new Promise(r=>resolve=r),
    isSignedIn:()=>!!sdk.authToken,
    signOut(){sdk.authToken='';map.delete(key)}
  },fs:{write(){writes.push(sdk.authToken)}}}
  return {sdk,session:context.lib.pageSession(sdk),writes,notify(){window.dispatchEvent(new Event('pageshow'));return notifications},late(){resolve()}}
}
map.set(key,'A')
const a=page('A'), sleeping=page('A'),pending=page('')
const write=a.session.fs.write
write()
a.sdk.fs.read = async () => 'old data'
const reading = a.session.fs.read()
const login=pending.session.auth.signIn()
map.delete(key)
map.set(marker,'generation-1')
await assert.rejects(reading,/identity/)
assert.throws(write,/identity/)
assert.equal(a.sdk.authToken,'')
assert.equal(a.notify(),1)
assert.equal(a.session.auth.isSignedIn(),false)
assert.deepEqual(a.writes,['A'])
map.set(key,'B')
const b=page('B')
pending.late()
await assert.rejects(login,/identity/)
assert.equal(sleeping.notify(),1)
assert.equal(map.get(key),'B')
assert.throws(()=>sleeping.session.fs.write(),/identity/)
const previous = b.session.fs
b.sdk.fs = {...b.sdk.fs}
assert.notEqual(previous,b.session.fs)
assert.equal(b.session.fs,b.session.fs)
b.session.fs.write()
assert.deepEqual(b.writes,['B'])
const ctx={window:{clearTimeout(){}},document:{documentElement:{lang:'en'}},navigator:{language:'en'},localStorage:storage}
runInNewContext(bundle('notes-session'),ctx)
const notes=new ctx.lib.NotesSession({})
notes.editor={getDoc:()=>'unsaved',setDoc:()=>assert.fail('must retain the draft')}
notes.current={rel:'test.md'}
notes.dirty=true
notes.disconnectCloud()
assert.equal(notes.currentMarkdown.text,'unsaved')
assert.equal(notes.currentMarkdown.dirty,true)
assert.equal(await notes.saveNow(),false)
const local={local:true}
const offline=new ctx.lib.NotesSession(local)
offline.disconnectCloud()
assert.equal(offline.vault,local)
console.log('PASS retained methods, revoked session, late grant, suspended tab, new account, draft preservation, local vault')
