import assert from 'node:assert/strict'
import {publisher} from '../../src/note-sync/publish.ts'
import {digest} from '../../src/puter-sync/revisions.ts'

const original='\ufeff# old\r\n',text='# next\n',base=await digest(original),expected=await digest(text)
const edit={operation:'1'.repeat(32),path:'a.md',text,base,expected}
const savedFetch=globalThis.fetch
async function fixture(mode){
 let current=original,etag='"one"',puts=0,unlocks=0,checks=0,first=true
 const records=new Map()
 const version=await digest(JSON.stringify([edit.path,'fixture',etag,base]))
 const intentName='sync/managed-v1/'+version+'.intent'
 const markerName='sync/managed-v1/'+version+'.dispatch'
 if(mode==='legacy-intent')records.set(intentName,JSON.stringify([1,edit.path,'fixture',etag,base,expected,edit.operation]))
 if(mode==='different-intent')records.set(intentName,JSON.stringify([2,edit.path,'fixture',etag,base,expected,'2'.repeat(32)]))
 const ctrl=new AbortController()
 const sdk={authToken:'synthetic',fs:{
  async stat(n){assert.equal(n,'notes/a.md');return {path:'/fixture/'+n,uid:'fixture'}},
  async write(n,v,o){
    assert.ok(n.startsWith('sync/managed-v1/'))
    assert.equal(o.overwrite,false)
    assert.equal(o.dedupeName,false)
    if(records.has(n))throw {code:'conflict'}
    if(first&&mode==='before-dispatch'&&n===markerName)throw Error('offline before dispatch reservation')
    records.set(n,v)
    if(first&&mode==='intent-lost-ack'&&n===intentName)throw Error('intent acknowledgement lost')
    if(first&&mode==='dispatch-lost-ack'&&n===markerName)throw Error('dispatch acknowledgement lost')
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
  assert.equal(records.get(intentName),JSON.stringify([2,edit.path,'fixture',etag,base,expected,edit.operation]))
  assert.equal(records.get(markerName),records.get(intentName))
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
 if(['before-dispatch','intent-lost-ack'].includes(mode)){
  assert.equal(puts,0)
  assert.ok(records.has(intentName))
  assert.ok(!records.has(markerName))
  first=false
  // New publisher invocation, same durable operation and exact base.
  await send()
 }else if(['timeout','dispatch-lost-ack'].includes(mode)){
  assert.ok(records.has(markerName))
  first=false
  await assert.rejects(send())
 }
 assert.equal(puts,['ok','lost-ack','timeout','lost-race','before-dispatch','intent-lost-ack'].includes(mode)?1:0,mode)
 assert.equal(unlocks,['busy','weak'].includes(mode)?0:['timeout','before-dispatch','intent-lost-ack','dispatch-lost-ack'].includes(mode)?2:1,mode)
 assert.equal(current,mode==='foreign'?'different':mode==='lost-race'?'other':puts&&mode!=='timeout'?text:original)
}
try{
 for(const m of ['ok','busy','weak','foreign','replaced','bad-backup','late-edit','lost-ack','timeout','lost-race','cancel','before-dispatch','intent-lost-ack','dispatch-lost-ack','legacy-intent','different-intent'])await fixture(m)
 console.log('PASS 16 conditional publish cases, including proven pre-dispatch recovery and no replay after uncertain dispatch or legacy intent')
}finally{globalThis.fetch=savedFetch}
