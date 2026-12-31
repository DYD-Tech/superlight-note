import assert from 'node:assert/strict'
import {publisher} from '../../src/note-sync/publish.ts'
import {digest} from '../../src/puter-sync/revisions.ts'

const original='\ufeff# old\r\n',text='# next\n',base=await digest(original),expected=await digest(text)
const edit={operation:'1'.repeat(32),path:'a.md',text,base,expected}
const savedFetch=globalThis.fetch
async function fixture(mode){
 let current=original,etag='"one"',puts=0,unlocks=0,checks=0
 const records=new Map()
 const ctrl=new AbortController()
 const sdk={authToken:'synthetic',fs:{
  async stat(n){assert.equal(n,'notes/a.md');return {path:'/fixture/'+n,uid:'fixture'}},
  async write(n,v,o){
    assert.ok(n.startsWith('sync/managed-v1/'))
    assert.equal(o.overwrite,false)
    assert.equal(o.dedupeName,false)
    if(records.has(n))throw {code:'conflict'}
    records.set(n,v)
    return {path:n}
  },
  async read(n){return mode==='bad-backup'&&n.endsWith('.md')?'broken':records.get(n)}
 }}
 globalThis.fetch=async(url,{method,headers,body,redirect})=>{
  assert.equal(url,'https://dav.puter.com/fixture/notes/a.md')
  assert.equal(redirect,'error')
  if(method==='GET')return new Response(current,{headers:{ETag:mode==='weak'?'W/"old"':etag}})
  if(method==='LOCK'){
   if(mode==='busy')return new Response(null,{status:423})
   if(mode==='foreign')current='different'
   if(mode==='replaced')etag='"two"'
   return new Response(null,{headers:{'Lock-Token':'<fixture>'}})
  }
  if(method==='UNLOCK'){unlocks++;return new Response(null)}
  assert.equal(method,'PUT')
  assert.equal(headers.If,'(<fixture>)')
  assert.equal(body,text)
  assert.equal(records.get('sync/managed-v1/'+edit.operation+'.md'),original)
  assert.ok([...records.keys()].some(n=>n.endsWith('.intent')))
  puts++
  if(mode==='timeout')throw Error('offline')
  current=mode==='lost-race'?'other':body
  if(mode==='lost-ack')throw Error('lost response')
  return new Response(null,{status:204})
 }
 const send=()=>publisher(sdk,async()=>{},ctrl.signal)(edit,async()=>{
  checks++
  if(mode==='cancel'&&checks===2)ctrl.abort()
  return mode!=='late-edit'||checks===1
 })
 if(['ok','lost-ack'].includes(mode))await send()
 else await assert.rejects(send())
 if(mode==='timeout')await assert.rejects(send())
 assert.equal(puts,['ok','lost-ack','timeout','lost-race'].includes(mode)?1:0,mode)
 assert.equal(unlocks,['busy','weak'].includes(mode)?0:mode==='timeout'?2:1,mode)
 assert.equal(current,mode==='foreign'?'different':mode==='lost-race'?'other':puts&&mode!=='timeout'?text:original)
}
try{
 for(const m of ['ok','busy','weak','foreign','replaced','bad-backup','late-edit','lost-ack','timeout','lost-race','cancel'])await fixture(m)
 console.log('PASS 11 conditional publish cases, including no replay after an uncertain PUT')
}finally{globalThis.fetch=savedFetch}
