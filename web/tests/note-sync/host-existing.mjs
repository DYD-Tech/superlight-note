import assert from 'node:assert/strict'
import {applyExisting} from '../../src/note-sync/host.ts'
import {digest} from '../../src/puter-sync/revisions.ts'

const raw='\ufeff# 记录\r\n正文'
const pull={path:'demo.md',direction:'pull',base:await digest('old'),expected:await digest(raw)}
const match={...pull,direction:'match'}
let writes=0,local='old'
const apply=(item,body=raw,read=async()=>local)=>applyExisting(item,async()=>new Blob([body]),
  async text=>{writes++;local=text},read)
await assert.rejects(apply(match))
await assert.rejects(apply(pull,'late'))
await assert.rejects(apply({...pull,path:'../outside.md'}))
await assert.rejects(apply({...pull,direction:'stage'}))
assert.equal(writes,0)
await assert.rejects(apply(pull,raw,async()=>{throw Error('lost receipt')}))
assert.equal(local,raw)
await apply(match)
assert.equal(writes,1)
await assert.rejects(apply(match,'late'))
assert.equal(writes,1)
console.log('PASS exact Markdown, stale approval, invalid path and read-only receipt recovery')
