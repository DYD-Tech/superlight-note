// Native notes pages only. Only the host persists a confirmed binding.
window.noteTarget = (() => {
  let current
  let scheduler, waiting, manualPending=false
  function background(send,ready,onUpdated){
    const auto=window.slNoteAuto
    const android=window.NoteBatch
    if (!auto || (window.SuperlightNotes && !android)) return
    const batch=message=>{
      if(!android)return send(message)
      android.onmessage=e=>waiting?.(e.data)
      android.postMessage(message)
    }
    scheduler=auto.start(()=>!current && ready(),async(config,signal,valid)=>{
      const id=crypto.randomUUID()
      const quiet=value=>android?android.postMessage('note-auto:'+value):send('note-auto:'+value)
      function request(action){
        return new Promise((resolve,reject)=>{
          const abort=()=>{waiting=null;reject(Error('interrupted'))}
          signal.throwIfAborted()
          signal.addEventListener('abort',abort,{once:true})
          waiting=data=>{
            if(!data.startsWith(id+':'))return
            const payload=data.slice(id.length+1)
            if(payload==='wait'||payload==='running'){
              const listener=waiting
              setTimeout(()=>{
                if(waiting!==listener)return
                if(!valid())return abort()
                if(payload==='wait')send('note-first-poll:'+id)
                else batch('note-first-status:'+id)
              },450)
              return
            }
            waiting=null
            signal.removeEventListener('abort',abort)
            if(payload==='error'||!valid())reject(Error('interrupted'))
            else resolve(payload)
          }
          action()
        })
      }
      let granted=false
      try{
        const [,rev,target,,root='']= (await request(()=>send('note-first-state:'+id))).split('|')
        if(config.scope!==rev+'|'+target+'|'+root || !target.startsWith('puter-'))return
        const response=await request(()=>{
          if(!android)send('note-first-local:'+id+'|auto')
          quiet(id+'.'+target.slice(6))
        })
        quiet('stop')
        const [kind,remote,local,cloud]=response.split('|')
        if(kind!=='ready'||target!==remote||!cloud)throw Error('account')
        const rows=merge(local,cloud)
        const plan=auto.plan(config,rows,config.receiveEdits===true)
        const {items}=plan
        if(!config.receiveEdits)plan.review ||= rows.some(([,a,b])=>a&&b&&a!==b)
        if(!items.length)return auto.complete(config,plan)
        const grant='note-first-grant:'+id+'|'+JSON.stringify({generation:Number(rev),account:target.slice(6),root,items})
        granted=true
        const result=await request(()=>batch(android?'auto-'+grant:grant))
        if(result!=='granted')throw Error('grant')
        const done=await request(()=>{quiet('batch-'+id);batch('note-first-status:'+id)})
        if(done!=='done|'+items.length)throw Error('incomplete')
        const updated=items.filter(i=>i.direction==='pull'||i.direction==='match').map(i=>i.path)
        if(updated.length||items.some(i=>i.direction==='receive'))send('note-tree')
        if(updated.length&&valid())onUpdated?.(updated)
        return auto.complete(config,plan)
      }finally{
        waiting=null
        quiet('stop')
        if(granted){
          if(android)android.postMessage('note-first-revoke:'+id)
          else send('note-first-revoke:'+id)
        }
        send('note-first-cancel:'+id)
      }
    })
  }
  function merge(local,cloud){
    const rows=JSON.parse(decodeURIComponent(local))
    const [,remote]=JSON.parse(decodeURIComponent(cloud))
    const byPath=new Map(rows.map(row=>[row[0],row]))
    for(const [path,hash,issue] of remote){
      if(issue==='folder')continue
      const row=byPath.get(path)
      if(issue||!/^[a-f0-9]{64}$/.test(hash)||row?.[2])throw Error('review')
      if(row)row[2]=hash
      else rows.push([path,'',hash])
    }
    return rows
  }
  async function show(zh, send, openCloud, mode, accountName='') {
    if (!['dav','puter','manual'].includes(mode)) return
    const manual = mode==='manual'
    const service = manual ? 'puter' : mode
    const auto = window.slNoteAuto
    if (manualPending || current) return
    if (manual && scheduler && auto?.read()?.twoWay) {
      send('note-puter-status:running')
      manualPending=true
      let result
      try{result=await scheduler.run()}finally{manualPending=false}
      send('note-puter-status:' + (!result ? 'error' : result.review || result.more ? 'review' : 'done'))
      if (result && !result.review && !result.more) return
      if (!result && !navigator.onLine) return
      if (result?.more) return
    }
    scheduler?.stop()
    const t = (cn,en) => zh ? cn : en
    const dialog = document.createElement('dialog')
    dialog.className = 'note-panel note-dialog'
    dialog.setAttribute('aria-label', t('笔记同步','Note sync'))
    dialog.innerHTML = '<div class="note-dialog-body"><div class="note-dialog-title"></div><p class="note-dialog-copy"></p><div role="status" class="note-dialog-copy"></div></div><footer class="note-dialog-actions"><button type="button"></button><button type="button" class="note-primary"></button></footer>'
    const body = dialog.firstChild
    body.style.overflow = 'auto'
    const [title, info, status] = body.children
    const [close, go] = dialog.querySelectorAll('button')
    let binding=false
    dialog.oncancel=e=>{if(binding)e.preventDefault()}
    title.textContent = t('笔记同步','Note sync')
    info.textContent = t('正在读取同步目标…','Reading target…')
    title.textContent = (service==='dav'?'WebDAV':'Puter') + t(' 笔记同步',' note sync')
    let compared
    go.disabled=true
    go.textContent=t('比较','Compare')
    close.textContent = t('关闭','Close')
    close.onclick = () => dialog.close()
    const stateId = crypto.randomUUID()
    let id, timer, revision, candidate, live, confirming, root
    let transfer, batch
    function sendBatch(message) {
      if(batch && !message.startsWith('note-first-revoke:')){
        clearTimeout(timer)
        const request=batch
        timer=setTimeout(()=>current?.receive(request+':error'),12000)
      }
      if(window.NoteBatch) {
        window.NoteBatch.onmessage=e=>current?.receive(e.data)
        window.NoteBatch.postMessage(message)
      }
      else if(!window.SuperlightNotes) send(message)
    }
    const warning = document.createElement('p')
    warning.className='note-dialog-copy'
    body.append(warning)
    function stop() {
      binding=false
      close.disabled=false
      compared = null
      const previous=batch
      transfer=batch=null
      if(previous) sendBatch('note-first-revoke:'+previous)
      clearTimeout(timer)
      if (id) send('note-first-cancel:'+id)
      id = null
      candidate = null
      confirming = false

      warning.textContent=''
      go.disabled = false
    }
    go.onclick = () => {
      if(transfer){
        if(!confirming){
          confirming=true
          warning.textContent=t('将上传仅本地的笔记、下载仅云端的笔记。已删除的笔记可能重新出现。不会覆盖同名文件。','Upload local-only notes and download cloud-only notes. Deleted files may reappear. No replacement.')
          go.textContent=t('确认收发','Confirm')
          return
        }
        batch=crypto.randomUUID()
        go.disabled=true
        close.textContent=t('取消','Cancel')
        status.textContent=t('正在核对授权…','Checking access…')
        sendBatch('note-first-grant:'+batch+'|'+JSON.stringify({generation:Number(revision),account:live.slice(6),items:transfer}))
        return
      }
      if (candidate) {
        if(!revision || revision==='invalid') return
        if (!confirming) {
          confirming=true
          warning.textContent=service==='dav' ? t('改用 WebDAV 同步笔记，停止 Puter 笔记同步。','Use WebDAV for notes and stop Puter note sync.') :
            t('停止 WebDAV 笔记同步。自动收发新笔记，一致的笔记修改后先备份再更新。请勿同时编辑同一文件。已有单边文件需另行确认收发。','Stop WebDAV for notes. New notes sync automatically. Matching notes are backed up before updates. Avoid concurrent edits. Existing one-sided files require confirmation.')
          go.textContent=t('确认','Confirm')
          return
        }
        if(service==='puter' && (!scheduler || !navigator.locks || !auto)){
          warning.textContent=t('此环境不支持自动同步。','Automatic sync unavailable.')
          return
        }
        if(service==='puter'){
          try {
            const probe='sl-sync-probe-'+id
            localStorage.setItem(probe,JSON.stringify(compared))
            localStorage.removeItem(probe)
          }catch{
            warning.textContent=t('本地空间不足，未切换。','Local storage unavailable. Target unchanged.')
            return
          }
        }
        go.disabled=true
        binding=true
        close.disabled=true
        send('note-first-bind:'+id+'|'+revision+'|'+candidate)
        return
      }
      if (id) return
      id = crypto.randomUUID()
      go.disabled = true
      status.textContent = t('正在比较…','Comparing…')
      if (service==='puter') {
        if(window.chrome?.webview && !window.SuperlightNotes) send('note-first-local:'+id)
        openCloud(id)
      } else send('note-first-start:'+id)
    }
    current = {
      close: () => dialog.close(),
      receive(data) {
        const [job, payload] = data.split(':')
        if(batch && job===batch){
          clearTimeout(timer)
          if(payload==='granted'){
            if(!window.NoteBatch)openCloud('batch-'+batch)
            status.textContent=t('正在同步…','Syncing…')
          }
          if(payload==='granted'||payload==='running'){
            timer=setTimeout(()=>sendBatch('note-first-status:'+batch),750)
            return
          }
          const count=transfer.length
          const completed=transfer
          stop()
          close.textContent=t('关闭','Close')
          go.textContent=t('重新比较','Compare again')
          status.textContent=payload.startsWith('done|')?t('已核验 ','Verified ')+payload.slice(5)+' / '+count:t('同步未完成，请重新比较。','Sync incomplete. Compare again.')
          if(payload==='done|'+count){
            // The batch verified both copies. Preserve the other approved baselines.
            const cfg=auto?.read()
            if(cfg?.scope===revision+'|'+live+'|'+root && cfg.twoWay){
              try{auto.recordTransfers(cfg,completed)}catch{
                warning.textContent=t('请重新比较笔记。','Compare notes again.')
              }
            }
            send('note-tree')
          }
          return
        }
        if ((job===stateId || job===id) && payload?.startsWith('state|')) {
          const [,rev,active,,library='']=payload.split('|')
          root=library
          revision=rev
          live=active
          if(job===stateId){
            if(manual && !active.startsWith('puter-'))return dialog.close()
            info.textContent=t('比较本地和云端笔记，不修改文件。','Compare local and cloud notes without making changes.')
            go.disabled=false
            go.click()
          }else{
            if(active!==candidate)return dialog.close()
            id=null
            binding=false
            close.disabled=false
            try {
              if(service==='puter')auto.enable(rev+'|'+active+'|'+root,compared.map(row=>row[0]),compared,true,true)
              else auto?.disable()
            }catch{
              stop()
              status.textContent=t('目标已切换，但自动同步未开启。请检查存储空间。','Target changed but automatic sync failed. Check local storage.')
              return
            }
            const transferRows=compared.filter(([,a,b])=>!!a!==!!b)
            if(service!=='puter'||!transferRows.length)return dialog.close()
            stop()
            transfer=transferRows.map(([path,a,b])=>({path,direction:a?'send':'receive',expected:a||b}))
            info.textContent=t('已开启同步。是否收发已有的单边笔记？','Sync enabled. Transfer existing one-sided notes?')
            go.textContent=t('收发笔记','Transfer notes')
          }
          return
        }
        if (!id || job !== id) return
        if (payload === 'wait') {
          timer = setTimeout(() => send('note-first-poll:'+id), 350)
          return
        }
        clearTimeout(timer)
        go.disabled=false
        status.textContent = t('未能完整比较。请检查 WebDAV 设置、目录权限和网络后重试。','Comparison incomplete. Check WebDAV, permissions and network.')
        if (payload === 'error') {
          stop()
          go.textContent=t('重试','Retry')
          status.textContent=t('操作未完成。请检查授权、目录和同步状态，重新打开后再试。','Not completed. Check access and sync status, then reopen.')
          if(!revision)go.onclick=()=>dialog.close()
          return
        }
        const [kind,target,local,cloud]=payload.split('|')
        if(kind!=='ready')return
        let rows
        let user='', blocked=false
        try {
        rows = JSON.parse(decodeURIComponent(local))
        if(cloud){
          const [name,remote]=JSON.parse(decodeURIComponent(cloud))
          if(typeof name!=='string'||!Array.isArray(remote)||remote.length>10000) throw Error()
          if(accountName && accountName.trim().toLowerCase()!==name.trim().toLowerCase()){
            stop()
            status.textContent=t('笔记与浏览器登录的 Puter 账号不同，请先切换账号。','Different Puter accounts. Switch accounts first.')
            return
          }
          user=String(name).slice(0,100)+' · '
          const byPath=new Map(rows.map(row=>[row[0],row]))
          for(const [path,hash,issue] of remote){
            if(typeof path!=='string'||!path||path.length>4096||typeof issue!=='string')throw Error()
            if(issue==='folder') continue
            const row=byPath.get(path)
            if(issue || !/^[a-f0-9]{64}$/.test(hash) || row?.[2]){
              blocked=true
              rows.push([path,'','',true])
            }else if(row)row[2]=hash
            else rows.push([path,'',hash])
          }
        }
        } catch {
          stop()
          status.textContent=t('清单不完整，未切换。','Incomplete report. Target unchanged.')
          return
        }
        const groups = new Map()
        for (const [path,local,remote,unsafe] of rows) {
          const key = path.normalize('NFC').toLowerCase()
          if (!groups.has(key)) groups.set(key,[])
          groups.get(key).push([path,local,remote,unsafe])
        }
        const lists = [[],[],[],[],[]]
        for (const group of groups.values()) {
          for (const [path,a,b,unsafe] of group)
            lists[group.length>1 || unsafe ? 0 : !a ? 3 : !b ? 2 : a===b ? 4 : 1].push(path)
        }
        status.textContent = rows.length ? t('预览完成 · 未写入','Preview complete · No writes') : t('未找到笔记','No notes found')
        status.prepend(user)
        const labels = zh ? ['需检查','同名异文','仅本地','仅云端','内容一致'] : ['Review','Conflicts','Local only','Cloud only','Identical']
        if(!target.startsWith(service+'-') || (service==='puter'&&!cloud))blocked=true
        if(manual && target!==live) {
          blocked=true
          warning.textContent=t('账号已改变，请到设置中重新连接。','Account changed. Reconnect in Settings.')
        }
        if(!blocked && !lists[0].length && target===live && target.startsWith('puter-') &&
           (window.NoteBatch||!window.SuperlightNotes) && (lists[2].length||lists[3].length)){
          transfer=rows.filter(([,a,b])=>!!a!==!!b).map(([path,a,b])=>({path,direction:a?'send':'receive',expected:a||b}))
          go.textContent=t('收发新笔记','Transfer new notes')
        }else if(!blocked && !lists[0].length && !manual && target!==live && revision && revision!=='invalid'){
          compared=rows
          candidate=target
          go.textContent=t('使用此目标','Use target')
        }else{
          id=null
          go.textContent=t('重新比较','Compare again')
        }
        lists.forEach((paths,i) => {
          if (!paths.length) return
          const details = document.createElement('details'), summary = document.createElement('summary')
          summary.textContent = labels[i]+' · '+paths.length
          details.append(summary,document.createTextNode(paths.join('\n')))
          details.style.whiteSpace = 'pre-wrap'
          status.append(details)
        })
      }
    }
    window.addEventListener('pagehide',stop)
    dialog.onclose = () => { window.removeEventListener('pagehide',stop);stop(); current = null; dialog.remove();scheduler?.wake() }
    document.body.append(dialog)
    dialog.showModal()
    send('note-first-state:'+stateId)
  }
  return {show,background,edit:()=>scheduler?.edit(),receive:data=>{waiting?.(data);current?.receive(data)}}
})()
