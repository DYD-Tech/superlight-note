import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
const src=readFileSync(new URL('../../src/auto-sync.js',import.meta.url),'utf8')
const window=new EventTarget(),document=new EventTarget(),storage=new Map(),timers=new Map()
let now=100000,seq=0,runs=0,ready=true
const navigator={onLine:true,locks:{request:async(_,opts,f)=>{assert.ok(opts.ifAvailable);await f({})}}}
runInNewContext(src,{window,document,navigator,crypto,Event,AbortController,Date:{now:()=>now},
 localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
 setTimeout(f,ms){timers.set(++seq,{f,ms});return seq},clearTimeout:k=>timers.delete(k)})
const a=window.slNoteAuto,h='a'.repeat(64)
let task=async()=>({paths:['saved.md']})
const worker=a.start(()=>ready,async(_,signal)=>{runs++;return task(signal)})
async function next(ms){
 assert.equal(timers.size,1)
 const [[k,t]]=timers
 assert.equal(t.ms,ms)
 timers.delete(k);now+=ms;await t.f()
}
worker.edit();assert.equal(timers.size,0)
a.enable('first',['old.md'])
assert.equal(a.plan(a.read(),[['OLD.md','',h],['x.md',h,h],['new.md',h,'']]).items.length,1)
assert.throws(()=>a.plan(a.read(),[['a.md',h,''],['A.md','',h]]))
assert.throws(()=>a.plan(a.read(),[['a/x.md',h,''],['A/y.md','',h]]))
const cfg={seen:['existing.md'],bases:[['existing.md',h]]}
const l='b'.repeat(64),r='c'.repeat(64)
const row=(left,right)=>[['existing.md',left,right]]
const edit=a.plan(cfg,row(l,h))
assert.equal(edit.items[0].direction,'stage')
const push=a.plan({...cfg,twoWay:true},row(l,h),true)
assert.equal(push.items[0].direction,'push')
assert.equal(push.review,false)
const group=['one.md','two.md','three.md']
const split=a.plan({twoWay:true,seen:group,bases:group.map(p=>[p,h])},group.map(p=>[p,l,h]),true)
assert.equal(split.items.length,2)
assert.equal(split.more,true)
assert.equal(a.complete(cfg,push).bases[0][1],l)
assert.equal(a.plan({...cfg,twoWay:true},row(r,l),true).items.length,0)
assert.equal(a.plan({...cfg,twoWay:true},row(h,r),true).items[0].direction,'pull')
assert.ok(edit.review)
const staged={...cfg,...a.complete(cfg,edit)}
for(const pair of [row(l,h),row(r,h),row(h,h),row(h,r),row(r,r)]){
 const pending=a.plan(staged,pair,true)
 assert.equal(pending.items.length,0)
 assert.ok(a.complete(staged,pending).review)
}
const matching=a.plan(staged,row(l,l),true)
assert.equal(matching.items[0].direction,'match')
assert.equal(staged.staged.length,1)
const reconciled={...staged,...a.complete(staged,matching)}
assert.equal(reconciled.staged.length,0)
assert.equal(reconciled.review,false)
assert.equal(a.plan(reconciled,row(l,r),true).items[0].direction,'pull')
assert.equal(a.plan(reconciled,row(r,l),true).items[0].direction,'stage')
for(const pair of [row(l,r),row('',h),row(h,''),[]]){
 const result=a.plan(cfg,pair,true)
 assert.ok(result.review)
 assert.equal(result.items.length,0)
}
assert.equal(a.plan({seen:cfg.seen},row(l,h)).items.length,0)
assert.equal(a.plan(cfg,row(h,r)).items.length,0)
assert.equal(a.plan(cfg,row(r,r)).items.length,0)
assert.equal(a.plan(cfg,row(r,r),true).items[0].direction,'match')
const pull=a.plan(cfg,row(h,r),true)
assert.equal(pull.items[0].direction,'pull')
assert.equal(a.complete(cfg,pull).bases[0][1],r)
const many=a.plan(a.read(),Array.from({length:10000},(_,i)=>[i+'.md',h,'']))
assert.equal(many.items.length,32);assert.ok(many.more)
for(let i=0;i<100;i++)worker.edit()
await next(2500);assert.equal(runs,1)
assert.ok(a.read().seen.includes('saved.md'))
ready=false;worker.wake();await next(30000);assert.equal(runs,1)
ready=true;navigator.onLine=false;worker.edit();assert.equal(timers.size,0)
navigator.onLine=true;window.dispatchEvent(new Event('online'));await next(2500)
document.hidden=true;document.dispatchEvent(new Event('visibilitychange'))
worker.edit();assert.equal(timers.size,0)
document.hidden=false;document.dispatchEvent(new Event('visibilitychange'))
task=async()=>{throw Error('network')}
await next(2500);assert.ok(a.read().retryAt>=now+60000)
a.disable();assert.equal(timers.size,0)
task=async signal=>{a.disable();assert.ok(signal.aborted);return {paths:['stale.md']}}
a.enable('second',[]);worker.edit();await next(2500)
assert.equal(a.read(),null);assert.equal(timers.size,0)
console.log('PASS opt-in, 100 saves coalesced, dirty, offline, resume, backoff, revoke, path collisions and 10k names')

{
 const w=new EventTarget(),d=new EventTarget(),map=new Map(),pending=new Map()
 d.hidden=true;let lock=true,calls=0,serial=0
 const net={onLine:true,locks:{request:async(_,opts,f)=>f(lock?{}:null)}}
 runInNewContext(src,{window:w,document:d,navigator:net,crypto,Event,AbortController,Date:{now:()=>now},
 localStorage:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},
 setTimeout(f,ms){pending.set(++serial,{f,ms});return serial},clearTimeout:k=>pending.delete(k)})
 const auto=w.slNoteAuto,account='puter-'+h,root='d'.repeat(64),old='1|'+account+'|'
 auto.enable(old,['missing.md','same.md'],[['missing.md',h,h],['same.md',h,h]],true,true)
 const previous=auto.read();auto.reconfirm('1|'+account+'|'+root,[['same.md',h,h]],previous)
 assert.equal(auto.read().bases.length,1)
 assert.ok(auto.read().seen.includes('missing.md'));assert.equal(auto.read().priorScope.scope,old)
 assert.throws(()=>auto.reconfirm('1|'+account+'|'+root,[['same.md',h,h]],previous))
 let body=async()=>({paths:[],more:false,review:false})
 const once=auto.start(()=>true,async(_,signal)=>{calls++;return body(signal)},{once:true,allowHidden:true})
 assert.equal(pending.size,0)
 const first=once.run();assert.equal(first,once.run());await first
 assert.equal(calls,1);assert.equal(pending.size,0)
 lock=false;await once.run();assert.equal(calls,1);assert.equal(pending.size,0)
 lock=true;net.onLine=false;await once.run();assert.equal(calls,1)
 net.onLine=true;body=async()=>{throw Error('offline')};await once.run();assert.equal(calls,2)
 const backoff=auto.read().retryAt;assert.ok(backoff>now);await once.run();assert.equal(calls,2)
 map.set('sl-new-notes-v1',JSON.stringify({...auto.read(),retryAt:0}))
 body=signal=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve({paths:['should-not-commit.md']}),{once:true}))
 const running=once.run();await Promise.resolve();once.stop();await running
 assert.ok(!auto.read().seen.includes('should-not-commit.md'));assert.equal(pending.size,0)
 const event={id:'1'.repeat(32),kind:'rename',path:'same.md',target:'new.md',expected:h,account:h,generation:1,vault:'2'.repeat(32)}
 const cfg={seen:['same.md'],bases:[['same.md',h]]}
 const rows=[['same.md','',h],['new.md',l,'']]
 let plan=auto.logicalPlan({seen:['same.md'],bases:[]},rows,[event],{v:1,operations:[]})
 assert.equal(plan.intents.length,0);assert.equal(plan.review,true)
 plan=auto.logicalPlan(cfg,rows,[event],{v:1,operations:[]})
 assert.equal(plan.intents.length,1);assert.equal(plan.intents[0].register,true)
 plan=auto.logicalPlan(cfg,[['same.md','',r],['new.md',l,'']],[event],{v:1,operations:[]});assert.equal(plan.intents.length,0);assert.equal(plan.review,true)
 plan=auto.logicalPlan(cfg,[['new.md',l,'']],[event],{v:1,operations:[]});assert.equal(plan.intents.length,0);assert.equal(plan.review,true)
 assert.throws(()=>auto.logicalPlan(cfg,rows,[event],undefined))
 const remote={record:'3'.repeat(32),path:'same.md',hash:null,history:[['same.md',h]]}
 plan=auto.logicalPlan(cfg,[['same.md',h,'']],[],{v:1,operations:[remote]})
 assert.equal(plan.logical.length,1);assert.equal(plan.logical[0].target,null)
 plan=auto.logicalPlan(cfg,[['same.md',l,'']],[],{v:1,operations:[remote]})
 assert.equal(plan.logical.length,0);assert.equal(plan.review,true)
 console.log('PASS hidden bounded one-shot, single-flight, offline/backoff/cancel release, old root confirmation, verified old parent/unknown hold, rename+edit and remote delete conflict')
}
