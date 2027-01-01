// Shared by the local web library and the two trusted notes pages.
window.slNoteAuto = (() => {
  const key = 'sl-new-notes-v1'
  let cached, encoded
  const normalize = path => path.normalize('NFC').toLowerCase()
  const read = () => {
    try {
      const raw=localStorage.getItem(key)
      if(!raw)return null
      if(raw===encoded)return cached
      const value = JSON.parse(raw)
      if (value?.id && typeof value.scope==='string' && Number.isFinite(value.last) &&
          Array.isArray(value.seen) && value.seen.every(name=>typeof name==='string')){
        encoded=raw
        Object.freeze(value.seen)
        cached=Object.freeze(value)
        return cached
      }
    } catch {}
    return null
  }
  function change(value) {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
    window.dispatchEvent(new Event(key))
  }
  function enable(scope, paths, matches, receiveEdits=false,twoWay=false) {
    const bases=matches?.filter(([,a,b])=>a===b&&/^[a-f0-9]{64}$/.test(a)).map(([path,a])=>[path,a])
    change({id:crypto.randomUUID(), scope, bases, receiveEdits, twoWay, seen:[...new Set(paths.map(normalize))], last:Date.now()})
  }
  function reconfirm(scope,rows,previous){
    if(read()?.id!==previous?.id || !/^[0-9]+\|puter-[a-f0-9]{64}\|[a-f0-9]{64}$/.test(scope))throw Error("review")
    const matches=rows.filter(([path,a,b,unsafe])=>!unsafe&&/^[a-f0-9]{64}$/.test(a)&&a===b).map(([path,h])=>[path,h])
    const held=new Set(previous.seen??[]);for(const [path] of matches)held.add(normalize(path));for(const [path,a,b] of rows)if(a&&b&&a!==b)held.add(normalize(path))
    change({id:crypto.randomUUID(),scope,bases:matches,seen:[...held],receiveEdits:true,twoWay:true,last:Date.now(),review:true,
      priorScope:{id:previous.id,scope:previous.scope,seen:previous.seen,bases:previous.bases,staged:previous.staged,appliedIntents:previous.appliedIntents,freshPaths:previous.freshPaths}})
  }
  // Remember every known path, including skipped files. A missing side can
  // indicate a deletion or rename. Only a previously unseen name is eligible.
  function plan(config, rows, allowPull=false) {
    const seen = new Set(config.seen), names = new Set(), items = [], common = [], parents = new Map()
    const bases=new Map(config.bases),staged=new Map(config.staged)
    let review=false
    for (const [path,local,remote,issue] of rows) {
      const name = normalize(path)
      if (issue || names.has(name) || !/\.md$/i.test(path) || path.length>1024 || /[\\:*?"<>|%\x00-\x1f]/.test(path) ||
          path.split('/').some(p=>!p || p.startsWith('.') || p.trim()!==p)) throw Error('review')
      names.add(name)
      let parent=''
      for(const part of path.split('/').slice(0,-1)){
        parent=parent?parent+'/'+part:part
        const key=normalize(parent)
        if(parents.has(key)&&parents.get(key)!==parent)throw Error('ambiguous')
        parents.set(key,parent)
      }
      if (seen.has(name)) {
        const base=bases.get(path)
        if(!base){if(local!==remote)review=true;continue}
        if(!local||!remote){review=true;continue}
        if(![base,local,remote].every(h=>/^[a-f0-9]{64}$/.test(h)))throw Error('incomplete')
        if(local===remote){
          // Hints must never advance an existing baseline. Only a verified
          // transfer or a new full confirmation can establish another one.
          if(local!==base){
            if(allowPull&&(!staged.has(path)||staged.get(path)===local))
              items.push({path,expected:local,direction:'match',base})
            else review=true
          }
          continue
        }
        if(allowPull&&local===base&&!staged.has(path)){
          items.push({path,expected:remote,direction:'pull',base})
        }else if(config.twoWay===true&&allowPull&&remote===base&&!staged.has(path)){
          items.push({path,expected:local,direction:'push',base})
        }else{
          review=true
          if(remote===base&&!staged.has(path))items.push({path,expected:local,direction:'stage',base})
        }
        continue
      }
      if (local && remote) common.push(name)
      else if ((local || remote)==='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855') continue
      else if (/^[a-f0-9]{64}$/.test(local || remote))
        items.push({path,expected:local || remote,direction:local?'send':'receive'})
      else throw Error('incomplete')
    }
    for (const key of parents.keys()) if(names.has(key)||seen.has(key))throw Error('ambiguous')
    for(const path of bases.keys())if(!names.has(normalize(path)))review=true
    // A DAV edit involves multiple round trips within a short host lease.
    // Leave room for downloads and split large batches across scheduler runs.
    let pushes=0
    const batch=items.filter(i=>i.direction!=='push'||++pushes<=2).slice(0,32)
    return {items:batch,common,more:items.length>batch.length,review}
  }

  // Plan real, explicit operations separately from ordinary content transfers.
  // A historical missing path is never interpreted as an intention.
  function logicalPlan(config,rows,events,metadata){
    if(metadata?.v!==1||!Array.isArray(metadata.operations)||!Array.isArray(events))throw Error('review')
    const bases=new Map(config.bases),seen=new Set(config.seen),applied=new Set(config.appliedIntents??[])
    const byPath=new Map(rows.map(r=>[r[0],r])), held=new Set(),intents=[],logical=[],skipped=[]
    let review=false
    const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)
    const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)
    for(const e of events){
      if(!validId(e.id)||!hash(e.expected)||typeof e.path!=='string'||!['delete','rename'].includes(e.kind)||
        (e.kind==='delete'?e.target!==null:typeof e.target!=='string'))throw Error('review')
      if(applied.has(e.id))continue
      held.add(e.path);if(e.target)held.add(e.target)
      const base=bases.get(e.path), source=byPath.get(e.path), dest=e.target&&byPath.get(e.target)
      const subsequent=e.target&&events.some(later=>later.id!==e.id&&later.path===e.target&&!applied.has(later.id))
      if(source?.[1]||(e.target&&!hash(dest?.[1])&&!subsequent)){review=true;continue}
      // Before any shared version existed, a user may remove/rename a local
      // provisional title. A complete cloud manifest proves there is nothing to mutate.
      if(!base&&!seen.has(normalize(e.path))&&!source?.[2]){
        skipped.push({id:e.id,path:e.path});if(e.target)held.delete(e.target);continue
      }
      const already=metadata.operations.some(o=>Array.isArray(o.history)&&o.history.some(h=>h[0]===e.path&&h[1]===base)&&
        (e.kind==='delete'?o.hash===null:o.path===e.target&&o.hash===e.expected))
      if(base!==e.expected||(!already&&source?.[2]!==base)){review=true;continue}
      if(e.target&&dest?.[2]&&!already){review=true;continue}
      const registered=metadata.operations.some(o=>o.history?.some(h=>h[0]===e.path&&h[1]===base))
      // A correctly bound, previously verified common parent is also valid for old notes.
      // Missing paths or stale/mixed origins never establish this baseline.
      intents.push({...e,base,register:!registered})
    }
    // A remote logical action is actionable only from a locally confirmed historical
    // parent, with exact unchanged bytes. Never overwrite an independent destination.
    for(const op of metadata.operations){
      if(!validId(op.record)||typeof op.path!=='string'||!(op.hash===null||hash(op.hash))||!Array.isArray(op.history))throw Error('review')
      const candidates=[...new Map(op.history.map(([path,h])=>[path+'\0'+h,[path,h]])).values()].filter(([path,h])=>
        (op.hash===null||path!==op.path)&&bases.get(path)===h&&!held.has(path))
      if(!candidates.length)continue
      const active=candidates.filter(([path])=>byPath.get(path)?.[1])
      if(active.length>1){review=true;for(const [p] of candidates)held.add(p);continue}
      const pair=active[0]??candidates[0], [path,base]=pair
      held.add(path);if(op.hash!==null)held.add(op.path)
      const source=byPath.get(path),dest=byPath.get(op.path)
      if((source?.[1]&&source[1]!==base)||source?.[2]||
        (op.hash!==null&&(dest?.[2]!==op.hash||(dest?.[1]&&dest[1]!==base)||(source?.[1]&&dest?.[1])||(!source?.[1]&&!dest?.[1])))){
        review=true;continue
      }
      logical.push({record:op.record,path,target:op.hash===null?null:op.path,base,expected:op.hash})
    }
    return {intents:intents.slice(0,32),logical:intents.length?[]:logical.slice(0,32),held,skipped,review,more:intents.length>32||logical.length>32||!!(intents.length&&logical.length)}
  }
  function completeLogical(config,ops){
    const bases=new Map(config.bases),staged=new Map(config.staged),applied=new Set(config.appliedIntents??[])
    const paths=[]
    for(const i of ops.skipped){applied.add(i.id);paths.push(i.path)}
    for(const e of [...ops.intents,...ops.logical]){
      const source=e.path, target=e.target
      bases.delete(source);staged.delete(source);paths.push(source)
      if(target){bases.set(target,e.base);paths.push(target)}
      if(e.id)applied.add(e.id)
    }
    return {paths,more:true,review:ops.review||staged.size>0,bases:[...bases],staged:[...staged],appliedIntents:[...applied]}
  }
  function complete(config,plan){
    const {common,items,more,review}=plan
    const bases=new Map(config.bases),staged=new Map(config.staged),fresh=new Set(config.freshPaths??[])
    if(config.bases)for(const item of items){
      if(item.direction==='stage')staged.set(item.path,item.expected)
      else {
        if(item.direction==='send'||item.direction==='receive')fresh.add(item.path)
        bases.set(item.path,item.expected)
        if(item.direction==='match'&&staged.get(item.path)===item.expected)staged.delete(item.path)
      }
    }
    return {paths:common.concat(items.map(i=>i.path)),more,review:review||staged.size>0,
      bases:config.bases?[...bases]:undefined,staged:[...staged],freshPaths:[...fresh]}
  }
  function recordTransfers(config, completed) {
    const current=read()
    if(!current || current.id!==config.id)return
    const bases=new Map(current.bases),seen=new Set(current.seen),fresh=new Set(current.freshPaths??[])
    for(const {path,expected} of completed){
      if(!seen.has(normalize(path)))fresh.add(path)
      seen.add(normalize(path))
      bases.set(path,expected)
    }
    change({...current,id:crypto.randomUUID(),bases:[...bases],seen:[...seen],freshPaths:[...fresh]})
  }
  function start(ready, work, options={}) {
    const once=options.once===true,hidden=()=>document.hidden&&!options.allowHidden;
    let timer, running, pending=false, retry=0, changed=false, failures=0
    function stop() {
      clearTimeout(timer)
      pending=false
      running?.abort()
    }
    function schedule(edit=false) {
      if(once)return
      changed ||= edit
      if (running) {pending=true;return}
      clearTimeout(timer)
      const c=read()
      if (!c || hidden() || !navigator.onLine || !navigator.locks) return
      const now=Date.now()
      const wait=changed?2500:Math.max(700, Math.min(30000, c.last+30000-now))
      timer=setTimeout(run, Math.max(wait, retry-now, (c.retryAt||0)-now))
    }
    // Manual sync and a scheduled save must share the same host transaction.
    let active
    function run() {
      if (active) return active
      clearTimeout(timer)
      active=execute().finally(()=>{active=undefined})
      return active
    }
    async function execute() {
      let outcome
      if (running || !ready() || hidden() || !navigator.onLine) return
      const c=read()
      if (!c) return
      const ctrl=new AbortController()
      running=ctrl
      const valid=()=>!ctrl.signal.aborted && ready() && read()?.id===c.id
      let timedOut=false
      const deadline=setTimeout(()=>{timedOut=true;ctrl.abort()},120000)
      try {
        await navigator.locks.request(key,{ifAvailable:true},async lock=>{
          if (!lock) {pending=true;retry=Date.now()+5000;return}
          if (!valid()) return
          const live=read()
          if (live.retryAt>Date.now() || (!changed && live.last>c.last)) return
          changed=false
          const result=await work(live,ctrl.signal,valid)
          if (!valid() || !result) return
          const seen=new Set(live.seen)
          for(const name of result.paths) seen.add(normalize(name))
          localStorage.setItem(key,JSON.stringify({...live,seen:[...seen],bases:result.bases??live.bases,
            staged:result.staged??live.staged,appliedIntents:result.appliedIntents??live.appliedIntents,freshPaths:result.freshPaths??live.freshPaths,last:Date.now(),review:result.review,retryAt:0,failures:0}))
          outcome=result
          retry=failures=0
          if(result.more){changed=true;pending=true}
        })
      } catch {
        const latest=read()
        if((timedOut||!ctrl.signal.aborted) && latest?.id===c.id){
          failures=(c.failures||0)+1
          retry=Date.now()+60000*2**Math.min(failures-1,4)+Math.floor(Math.random()*4000)
          try{localStorage.setItem(key,JSON.stringify({...latest,failures,retryAt:retry,review:true}))}catch{}
          if(failures<=2) pending=true
        }
      } finally {
        clearTimeout(deadline)
        running=null
        if(pending){pending=false;schedule()}
      }
      return outcome
    }
    const wake=()=>schedule()
    const reset=()=>{stop();retry=failures=0;schedule()}
    if(once)return {stop,edit:()=>{},wake:()=>{},run}
    window.addEventListener(key,reset)
    window.addEventListener('storage',e=>{
      if(e.key!==key && e.key!==null)return
      try{if(e.key && read()?.id===JSON.parse(e.oldValue||'null')?.id)return}catch{}
      reset()
    })
    window.addEventListener('online',wake)
    window.addEventListener('offline',stop)
    window.addEventListener('pagehide',stop)
    window.addEventListener('pageshow',wake)
    window.addEventListener('focus',wake)
    document.addEventListener('visibilitychange',()=>document.hidden?stop():wake())
    document.addEventListener('freeze',stop)
    schedule()
    return {stop,edit:()=>schedule(true),wake,run}
  }
  return {read,enable,reconfirm,recordTransfers,disable:()=>change(null),plan,complete,logicalPlan,completeLogical,start}
})()
