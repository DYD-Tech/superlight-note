import type {Config} from '../auto-sync.js'
import {deviceBinding} from './device-sync'
import {deviceFiles,compareFirst} from './first-preview'
import {APP,inspection} from '../puter-sync/preview'
import {digest} from '../puter-sync/revisions'
import {loadPuter} from '../puter'
import type {Approval,LocalReplica} from './transfers'
import type {LocalVault} from '../local-vault'
import {liveCloud} from './live-cloud'
import {webMutations} from './web-mutations'
import {pathKey} from './intent-projection'

// The public app calls this without overrides. Tests supply a separate database,
// SDK directory and replica together so they cannot fall back to the real vault.
export async function background(config:Config,signal:AbortSignal,valid:()=>boolean,refresh:(pulls:string[])=>void,
  test?:{binding:typeof deviceBinding;files:typeof deviceFiles;load:typeof loadPuter;replica:LocalReplica;vault?:LocalVault}){
  const binding=await (test?.binding??deviceBinding)()
  try{
    const state=await binding.state()
    if(!valid()||state.service!=='puter'||config.scope!==[state.generation,state.account,state.vault].join('|'))return
    const sdk=await (test?.load??loadPuter)()
    if(!valid())return
    if(!sdk.auth.isSignedIn())throw Error('identity')
    const api=inspection(sdk,signal,()=>{})
    const {key}=await api.who()
    if(await digest([APP,key,'notes/'].join('\n'))!==state.account)throw Error('identity')
    if(!valid())return
    const seen=new Set(config.seen)
    for(const [path] of config.bases??[])seen.delete(path.normalize('NFC').toLowerCase())
    let rows=await api.firstPreview(await (test?.files??deviceFiles)(signal),seen,config.id)
    let metadata:unknown={v:1,operations:[]},blocked=new Set<string>()
    if(!test){const cloud=await liveCloud(sdk,signal,async()=>{if(!valid())throw Error('interrupted')});try{const result=await cloud.rows(rows);rows=result.rows;metadata=result.metadata;blocked=result.blocked}finally{cloud.close()}}
    const pairs=new Map<string,[string,string,string]>()
    for(const r of rows){
      const pair:[string,string,string]=pairs.get(r.path)??[r.path,'','']
      pair[r.source==='local'?1:2]=r.hash!
      pairs.set(r.path,pair)
    }
    const auto=window.slNoteAuto
    const ops=auto.logicalPlan(config,[...pairs.values()],test?[]:await webMutations({generation:state.generation,account:state.account!,vault:state.vault!}),metadata)
    ops.review ||= blocked.size>0
    if(!valid())return
    if(ops.intents.length||ops.logical.length||ops.skipped.length){
      if(ops.intents.length||ops.logical.length)await binding.applyOperations(sdk,state.generation,ops,signal,valid)
      if(valid())refresh([...ops.intents,...ops.logical].flatMap(x=>x.target?[x.path,x.target]:[x.path]))
      return auto.completeLogical(config,ops)
    }
    const filtered=rows.filter(r=>!blocked.has(pathKey(r.path))&&!ops.held.has(r.path))
    if(compareFirst(filtered,true).review.length)throw Error('review')
    const plan=auto.plan(config,[...pairs.values()].filter(r=>!ops.held.has(r[0])),!test||!!test.vault)
    plan.review ||= ops.review
    const items=plan.items.filter((i):i is Approval=>i.direction!=='pull'&&i.direction!=='match')
    if(!valid())return
    if(items.length){
      const result=await binding.dispatch(sdk,key,state.generation,filtered,items,signal,test?.replica)
      const jobs=[...result.sent,...result.received]
      const stages=new Set(items.filter(i=>i.direction==='stage').map(i=>i.path))
      if(jobs.length!==items.length||jobs.some(j=>j.state!==(stages.has(j.path)?'staged':'verified')))throw Error('incomplete')
    }
    const updated=plan.items.filter(i=>i.direction==='pull'||i.direction==='match')
    for(const item of updated){
      await binding.pull(sdk,state.generation,item.path,item.base!,item.expected,valid,test?.vault,item.direction==='match')
    }
    const matches=updated.filter(i=>i.direction==='match').map(i=>({path:i.path,base:i.base!,expected:i.expected}))
    if(matches.length)await binding.acknowledge(state.generation,matches,valid)
    if((updated.length||items.some(i=>i.direction==='receive'))&&valid())refresh(updated.map(i=>i.path))
    return window.slNoteAuto.complete(config,plan)
  }finally{binding.close()}
}
