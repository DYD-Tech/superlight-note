// Native notes pages only. Only the host persists a confirmed binding.
window.noteTarget = (() => {
  let current
  let scheduler, waiting, manualPending=false
  function background(send,ready,onUpdated,options={}){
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
        if(!target.startsWith('puter-'))return
        if(config.scope!==rev+'|'+target+'|'+root || !/^[a-f0-9]{64}$/.test(root)){if(valid())send('note-puter-status:review');return {paths:[],more:false,review:true}}
        const response=await request(()=>{
          if(!android)send('note-first-local:'+id+'|auto')
          quiet(id+'.'+target.slice(6))
        })
        quiet('stop')
        const [kind,remote,local,cloud]=response.split('|')
        if(kind!=='ready'||target!==remote||!cloud)throw Error('account')
        const {rows,metadata,blocked}=merge(local,cloud)
        const wire=await request(()=>batch('note-first-intents:'+id))
        if(!wire.startsWith('intents|'))throw Error('review')
        const events=JSON.parse(decodeURIComponent(wire.slice(8)))
        const ops=auto.logicalPlan(config,rows,events,metadata)
        ops.review ||= blocked.length>0
        const changes=ops.intents.length+ops.logical.length
        const filtered=rows.filter(row=>!ops.held.has(row[0])&&!blocked.includes(row[0]))
        const plan=auto.plan(config,filtered,config.receiveEdits===true)
        plan.review ||= ops.review
        const items=changes?[]:plan.items
        if(ops.skipped.length&&!changes)return auto.completeLogical(config,ops)
        if(!config.receiveEdits)plan.review ||= rows.some(([,a,b])=>a&&b&&a!==b)
        if(!items.length&&!changes){const completed=auto.complete(config,plan);if(valid())send('note-puter-status:'+(completed.review?'review':'done'));return completed}
        const grant='note-first-grant:'+id+'|'+JSON.stringify({generation:Number(rev),account:target.slice(6),root,items,intents:ops.intents,logical:ops.logical})
        granted=true
        const result=await request(()=>batch(android?'auto-'+grant:grant))
        if(result!=='granted')throw Error('grant')
        const done=await request(()=>{quiet('batch-'+id);batch('note-first-status:'+id)})
        if(done!=='done|'+(items.length+changes))throw Error('incomplete')
        if(changes){send('note-tree');const completed=auto.completeLogical(config,ops);if(valid())send('note-puter-status:'+(completed.review?'review':'done'));return completed}
        const updated=items.filter(i=>i.direction==='pull'||i.direction==='match').map(i=>i.path)
        if(updated.length||items.some(i=>i.direction==='receive'))send('note-tree')
        if(updated.length&&valid())onUpdated?.(updated)
        const completed=auto.complete(config,plan)
        if(valid())send('note-puter-status:'+(completed.review?'review':'done'))
        return completed
      }catch(error){
        if(valid())send('note-puter-status:'+(error?.message==='review'?'review':'error'))
        throw error
      }finally{
        waiting=null
        quiet('stop')
        if(granted){
          if(android)android.postMessage('note-first-revoke:'+id)
          else send('note-first-revoke:'+id)
        }
        send('note-first-cancel:'+id)
      }
    },options)
    return scheduler
  }
  function merge(local,cloud){
    const rows=JSON.parse(decodeURIComponent(local))
    const [,remote,metadata]=JSON.parse(decodeURIComponent(cloud))
    const blocked=[]
    const byPath=new Map(rows.map(row=>[row[0],row]))
    for(const [path,hash,issue] of remote){
      if(issue==='folder')continue
      const row=byPath.get(path)
      if(issue==='branches'){blocked.push(path);continue}
      if(issue||!/^[a-f0-9]{64}$/.test(hash)||row?.[2])throw Error('review')
      if(row)row[2]=hash
      else rows.push([path,'',hash])
    }
    return {rows,metadata,blocked}
  }
  async function show(zh, send, openCloud, mode, accountName='') {
    if (!['dav','puter','manual'].includes(mode)) return
    const enabling = mode==='puter'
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
    dialog.innerHTML = '<div class="note-dialog-body"><div class="note-dialog-title"></div><p class="note-dialog-copy"></p><div role="status" class="note-dialog-copy status"></div></div><footer class="note-dialog-actions"><button type="button"></button><button type="button" class="note-primary"></button></footer>'
    const body = dialog.firstChild
    body.style.overflow = 'auto'
    const [title, info, status] = body.children
    const [close, go] = dialog.querySelectorAll('button')
    title.tabIndex = -1
    title.autofocus = true
    // This standalone host script has two actions. Never tab into browser chrome
    // while one or both are disabled by the asynchronous comparison.
    dialog.onkeydown = event => {
      if(event.key!=='Tab' || event.defaultPrevented)return
      event.preventDefault()
      const enabled=[close,go].filter(button=>!button.disabled)
      const next=enabled.find(button=>button!==document.activeElement)
      const target=enabled.includes(document.activeElement) ? (next || document.activeElement)
        : enabled[event.shiftKey ? enabled.length-1 : 0] || title
      target.focus({preventScroll:true})
    }
    function disableAction() {
      if(document.activeElement===go)title.focus({preventScroll:true})
      go.disabled=true
      go.hidden=true
    }
    let binding=false
    dialog.oncancel=e=>{if(binding)e.preventDefault()}
    info.textContent = t('正在读取同步目标…','Reading target…')
    title.textContent = (service==='dav'?'WebDAV':'Puter') + t(' 笔记同步',' note sync')
    let compared, approvedItems, rebindReview
    disableAction()
    go.textContent=t('比较','Compare')
    close.textContent = enabling ? t('取消','Cancel') : t('关闭','Close')
    close.onclick = () => dialog.close()
    const stateId = crypto.randomUUID()
    let id, timer, revision, candidate, live, confirming, root
    const newItems = rows => rows.filter(([path,a,b])=>!!a!==!!b&&!((auto?.read()?.scope?.split('|')[1]===live)&&auto.read().seen.includes(path.normalize('NFC').toLowerCase())))
      .map(([path,a,b])=>({path,direction:a?'send':'receive',expected:a||b}))
    let transfer, batch
    const worker = value => window.NoteBatch ? window.NoteBatch.postMessage('note-auto:'+value) : send('note-auto:'+value)
    function beginTransfer(){
      batch=crypto.randomUUID()
      disableAction()
      close.textContent=t('取消','Cancel')
      status.dataset.kind='normal'
      status.textContent=t('正在同步…','Syncing…')
      const data={generation:Number(revision),account:live.slice(6),items:transfer}
      if(root)data.root=root
      sendBatch((enabling && window.NoteBatch?'auto-':'')+'note-first-grant:'+batch+'|'+JSON.stringify(data))
    }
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
    let comparing, deadline, presenting = false
    function finishComparison() {
      if(!comparing)return
      comparing=null
      clearTimeout(deadline)
      worker('stop')
    }
    function startPuter(request,background) {
      if(window.chrome?.webview && !window.SuperlightNotes) send('note-first-local:'+request)
      if(id!==request)return
      if(!background)return openCloud(request)
      comparing=request
      deadline=setTimeout(()=>{
        if(comparing===request)current?.receive(request+':error')
      },120000)
      worker('compare-'+request)
    }
    function stop() {
      finishComparison()
      binding=false
      close.disabled=false
      compared = approvedItems = rebindReview = null
      const previous=batch
      transfer=batch=null
      if(previous && enabling)worker('stop')
      if(previous) sendBatch('note-first-revoke:'+previous)
      clearTimeout(timer)
      if (id) send('note-first-cancel:'+id)
      id = null
      candidate = null
      confirming = false

      warning.textContent=''
      go.disabled=false
      go.hidden=false
    }
    go.onclick = () => {
      if(rebindReview){
        try{auto.reconfirm(revision+'|'+live+'|'+root,rebindReview.rows,rebindReview.previous);dialog.close()}catch{status.dataset.kind='error';status.textContent=t('无法确认同步范围，请重新比较。','Could not confirm the sync scope. Compare again.')}
        return
      }
      if(transfer){
        if(!confirming){
          confirming=true
          warning.textContent=t('只传输未曾同步的新笔记。历史缺失和冲突保留待确认，不覆盖同名文件。','Transfer only new notes. Historical missing notes and conflicts remain for review. No replacement.')
          go.textContent=t('确认收发','Confirm')
          return
        }
        beginTransfer()
        return
      }
      if (candidate) {
        if(!revision || revision==='invalid') return
        if (!confirming && !enabling) {
          confirming=true
          warning.textContent=t('改用 WebDAV 同步笔记，停止 Puter 笔记同步。','Use WebDAV for notes and stop Puter note sync.')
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
        disableAction()
        binding=true
        close.disabled=true
        send('note-first-bind:'+id+'|'+revision+'|'+candidate)
        return
      }
      if (id) return
      info.textContent=''
      warning.textContent=''
      id = crypto.randomUUID()
      disableAction()
      status.dataset.kind='normal'
      status.textContent = t('正在比较本机和云端笔记…','Comparing local and cloud notes…')
      if (service==='puter') {
        if(enabling && window.SuperlightNotes && !window.NoteBatch)return current.receive(id+':error')
        startPuter(id,enabling || !!window.NoteBatch)
      } else send('note-first-start:'+id)
    }
    current = {
      close: () => dialog.close(),
      // Detach the modal and its backdrop together. Keep the comparison request alive.
      consent(ticket, visible) {
        if (!id || ticket !== id || binding || batch || comparing) return false
        if (presenting === visible) return true
        if (visible) { dialog.remove(); dialog.removeAttribute('open') }
        else { document.body.append(dialog); dialog.showModal() }
        presenting = visible
        return true
      },
      receive(data) {
        const [job, payload] = data.split(':')
        if(batch && job===batch){
          clearTimeout(timer)
          if(payload==='granted'){
            if(enabling)worker('batch-'+batch)
            else if(!window.NoteBatch)openCloud('batch-'+batch)
            status.dataset.kind='normal'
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
          status.dataset.kind=payload.startsWith('done|')?'normal':'error'
          status.textContent=payload.startsWith('done|')?t('已核验 ','Verified ')+payload.slice(5)+' / '+count:t('同步未完成，请重新比较。','Sync incomplete. Compare again.')
          if(enabling) info.textContent=t('已开启 Puter 笔记同步。','Puter note sync is on.')
          if(payload==='done|'+count){
            // The batch verified both copies. Preserve the other approved baselines.
            const cfg=auto?.read()
            if(cfg?.scope===revision+'|'+live+'|'+root && cfg.twoWay){
              try{auto.recordTransfers(cfg,completed)}catch{
                warning.textContent=t('请重新比较笔记。','Compare notes again.')
              }
            }
            send('note-tree')
            if(enabling && !warning.textContent)return dialog.close()
          }
          return
        }
        if ((job===stateId || job===id) && payload?.startsWith('state|')) {
          const [,rev,active,,library='']=payload.split('|')
          if(job===stateId && revision!==undefined)return
          if(job!==stateId && (!binding || active!==candidate || root!==library)){
            stop()
            status.dataset.kind='normal'
            status.textContent=t('同步目标已变化，请重新打开设置。','Target changed. Reopen Settings.')
            disableAction()
            return
          }
          root=library
          revision=rev
          live=active
          if(job===stateId){
            if(manual && !active.startsWith('puter-'))return dialog.close()
            go.disabled=false
            go.hidden=false
            go.click()
          }else{
            id=null
            binding=false
            close.disabled=false
            try {
              if(service==='puter')auto.enable(rev+'|'+active+'|'+root,compared.map(row=>row[0]),compared,true,true)
              else auto?.disable()
            }catch{
              stop()
              status.dataset.kind='error'
              status.textContent=t('目标已切换，但自动同步未开启。请检查存储空间。','Target changed but automatic sync failed. Check local storage.')
              return
            }
            const transferRows=approvedItems || []
            if(service!=='puter'||!transferRows.length)return dialog.close()
            stop()
            transfer=transferRows
            info.textContent=t('已开启 Puter 笔记同步。','Puter note sync is on.')
            beginTransfer()
          }
          return
        }
        if (presenting && job === id) this.consent(job,false)
        if (!id || job !== id || dialog.open===false) return
        if(payload==='auth' && comparing===job){
          stop()
          id=crypto.randomUUID()
          disableAction()
          info.textContent=''
          status.textContent=t('正在检查连接…','Checking connection…')
          startPuter(id,false)
          return
        }
        if (payload==='cancelled' && !binding)return dialog.close()
        if (binding && payload!=='error')return
        if (payload === 'wait') {
          clearTimeout(timer)
          timer = setTimeout(() => { if(id===job)send('note-first-poll:'+job) }, 350)
          return
        }
        finishComparison()
        clearTimeout(timer)
        go.disabled=false
        go.hidden=false
        status.textContent = t('未能完整比较。请检查 WebDAV 设置、目录权限和网络后重试。','Comparison incomplete. Check WebDAV, permissions and network.')
        if (payload === 'error') {
          info.textContent=''
          stop()
          go.textContent=t('重试','Retry')
          status.dataset.kind='error'
          status.textContent=t('操作未完成。请检查账号连接、目录和同步状态后重试。','Not completed. Check account connection, folder and sync status, then retry.')
          if(!revision){go.textContent=t('关闭','Close');go.onclick=()=>dialog.close()}
          return
        }
        const [kind,target,local,cloud]=payload.split('|')
        if(kind!=='ready')return
        let rows
        let user='', blocked=false
        try {
        rows = JSON.parse(decodeURIComponent(local))
        if(cloud){
          const [name,remote,logic]=JSON.parse(decodeURIComponent(cloud))
          if(service==='puter'&&(logic?.v!==1||!Array.isArray(logic.operations)))throw Error('unsupported synchronization protocol')
          if(typeof name!=='string'||!Array.isArray(remote)||remote.length>10000) throw Error()
          if(accountName && accountName.trim().toLowerCase()!==name.trim().toLowerCase()){
            stop()
            status.dataset.kind='normal'
            status.textContent=t('当前 Puter 账号与笔记账号不同，请重新连接。','Different note account. Reconnect.')
            return
          }
          user=String(name).slice(0,100)
          if(!Array.isArray(rows)||rows.length>10000||rows.some(([path,hash,remote])=>typeof path!=='string'||!path||!(/^[a-f0-9]{64}$/.test(hash))||remote))throw Error()
          const byPath=new Map(rows.map(row=>[row[0],row]))
          for(const [path,hash,issue] of remote){
            if(typeof path!=='string'||!path||path.length>4096||typeof issue!=='string')throw Error()
            if(issue==='folder') continue
            const row=byPath.get(path)
            if(issue || typeof hash!=='string' || !/^[a-f0-9]{64}$/.test(hash) || row?.[2]){
              blocked=true
              rows.push([path,'','',true])
            }else if(row)row[2]=hash
            else rows.push([path,'',hash])
          }
        }
        } catch {
          stop()
          status.dataset.kind='error'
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
        status.dataset.kind='normal'
        status.textContent = rows.length ? t('预览完成 · 未写入','Preview complete · No writes') : t('未找到笔记','No notes found')
        if(user)status.prepend(user+' · ')
        const labels = zh ? ['需检查','同名异文','仅本地','仅云端','内容一致'] : ['Review','Conflicts','Local only','Cloud only','Identical']
        if(!target.startsWith(service+'-') || (service==='puter'&&(!cloud || !/^puter-[a-f0-9]{64}$/.test(target))))blocked=true
        if(manual && target!==live) {
          blocked=true
          warning.textContent=t('账号已改变，请到设置中重新连接。','Account changed. Reconnect in Settings.')
        }
        const prior=auto?.read();const wanted=revision+'|'+live+'|'+root
        const oldScope=prior?.scope?.startsWith(revision+'|'+live+'|')&&prior.scope!==wanted&&['','undefined'].includes(prior.scope.split('|')[2])&&/^[a-f0-9]{64}$/.test(root)
        if(manual&&target===live&&oldScope&&!blocked&& !lists[0].length){
          rebindReview={rows,previous:prior}
          go.textContent=t('确认','Confirm')
          warning.textContent=t('需要一次确认笔记目录。只建立内容完全一致的共同版本；历史缺失和不同内容保留待确认，不恢复已删文件。','Confirm the note folder once. Only identical contents establish a shared version. Historical missing notes and differing contents remain for review; deleted files are not restored.')
        }else if(enabling && target!==live){
          const [unsafe,conflicts,uploads,downloads]=lists
          const count=uploads.length+downloads.length
          const items=count<=10000?newItems(rows):null
          // Native grants allow 4 MB including the ticket, account and library identifier.
          const tooMany=!items || (count>0 && new TextEncoder().encode(JSON.stringify(items)).length>3999600)
          info.textContent=user?t('Puter 账号 · ','Puter account · ')+user:''
          status.textContent=rows.length?'':t('本地和云端都没有笔记。','No notes on either side.')
          labels.splice(0,5,...(zh?['需检查','同名但内容不同','将上传','将下载','内容一致']:['Review','Different contents','Upload','Download','Identical']))
          if(blocked || unsafe.length || conflicts.length || tooMany || !revision || revision==='invalid'){
            stop()
            go.textContent=t('重新比较','Compare again')
            warning.textContent=conflicts.length?t('请先处理同名笔记。两边的文件都不会被覆盖。','Resolve conflicting notes first. Neither copy will be replaced.'):
              tooMany?t('笔记过多，无法一次同步。','Too many notes for a single transfer.'):t('无法安全比较，请检查账号和笔记后重试。','Check the account and notes before retrying.')
          }else{
            compared=rows
            approvedItems=items
            candidate=target
            go.textContent=t('开启同步','Enable sync')
            warning.textContent=[
              live.startsWith('dav-')||live==='legacy'?t('开启后，笔记将改用 Puter 同步。','Puter will handle note sync.'):t('此后将自动同步笔记。','Notes will sync automatically.'),
              count?t('仅一端有的笔记会同步到另一端，已删除的笔记可能重新出现。','Notes on only one side will be copied. Deleted notes may reappear.'):'',
              t('更新前会备份，请勿同时编辑同一篇笔记。','Updates are backed up. Avoid editing the same note on two devices at once.')
            ].filter(Boolean).join(zh?'':' ')
          }
        }else if(!blocked && !lists[0].length && target===live && target.startsWith('puter-') &&
           (window.NoteBatch||!window.SuperlightNotes) && (lists[2].length||lists[3].length)){
          transfer=newItems(rows)
          if(transfer.length)go.textContent=t('收发新笔记','Transfer new notes');else{transfer=null;id=null;go.textContent=t('重新比较','Compare again');warning.textContent=t('历史缺失的笔记保留待确认，不自动恢复。','Historical missing notes remain for review, without automatic restoration.')}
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
          details.append(summary)
          details.ontoggle=()=>{if(details.open && !summary.nextSibling)details.append(document.createTextNode(paths.join('\n')))}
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
  return {show,background,consent:(ticket,visible)=>current?.consent(ticket,visible),edit:()=>scheduler?.edit(),receive:data=>{waiting?.(data);current?.receive(data)}}
})()
