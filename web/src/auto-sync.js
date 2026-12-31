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
        if(!base){if(bases.size&&local!==remote)review=true;continue}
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
  function complete(config,plan){
    const {common,items,more,review}=plan
    const bases=new Map(config.bases),staged=new Map(config.staged)
    if(config.bases)for(const item of items){
      if(item.direction==='stage')staged.set(item.path,item.expected)
      else {
        bases.set(item.path,item.expected)
        if(item.direction==='match'&&staged.get(item.path)===item.expected)staged.delete(item.path)
      }
    }
    return {paths:common.concat(items.map(i=>i.path)),more,review:review||staged.size>0,
      bases:config.bases?[...bases]:undefined,staged:[...staged]}
  }
  function recordTransfers(config, completed) {
    const current=read()
    if(!current || current.id!==config.id)return
    const bases=new Map(current.bases),seen=new Set(current.seen)
    for(const {path,expected} of completed){
      seen.add(normalize(path))
      bases.set(path,expected)
    }
    change({...current,id:crypto.randomUUID(),bases:[...bases],seen:[...seen]})
  }
  function start(ready, work) {
    let timer, running, pending=false, retry=0, changed=false, failures=0
    function stop() {
      clearTimeout(timer)
      pending=false
      running?.abort()
    }
    function schedule(edit=false) {
      changed ||= edit
      if (running) {pending=true;return}
      clearTimeout(timer)
      const c=read()
      if (!c || document.hidden || !navigator.onLine || !navigator.locks) return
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
      if (running || !ready() || document.hidden || !navigator.onLine) return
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
            staged:result.staged??live.staged,last:Date.now(),review:result.review,retryAt:0,failures:0}))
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
  return {read,enable,recordTransfers,disable:()=>change(null),plan,complete,start}
})()
