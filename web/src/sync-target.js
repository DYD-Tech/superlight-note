// Native notes pages only. Only the host persists a confirmed binding.
window.noteTarget = (() => {
  let current
  let scheduler, waiting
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
  function show(zh, send, openCloud) {
    if (current) return current.close()
    scheduler?.stop()
    const t = (cn,en) => zh ? cn : en
    const dialog = document.createElement('dialog')
    dialog.className = 'note-panel note-dialog'
    dialog.setAttribute('aria-label', t('笔记同步','Note sync'))
    dialog.innerHTML = '<div class="note-dialog-body"><div class="note-dialog-title"></div><p class="note-dialog-copy"></p><select style="width:100%;font:inherit;color:inherit;background:transparent;border:1px solid var(--note-panel-field-border,currentColor);border-radius:9px;margin-top:12px;padding:9px"></select><div role="status" class="note-dialog-copy"></div></div><footer class="note-dialog-actions"><button type="button"></button><button type="button" class="note-primary"></button></footer>'
    const body = dialog.firstChild
    body.style.overflow = 'auto'
    const [title, info, select, status] = body.children
    const [close, go] = dialog.querySelectorAll('button')
    title.textContent = t('笔记同步','Note sync')
    info.textContent = t('正在读取同步目标…','Reading target…')
    const labelsByType = {off:t('关闭同步','Off'),dav:'WebDAV',puter:'Puter',legacy:t('原有设置','Original settings')}
    const label = value => labelsByType[value.split('-')[0]] + (value.includes('-') ? ' · '+value.split('-')[1].slice(0,8) : '')
    for (const [value,text] of [['off',labelsByType.off],['dav','WebDAV'],['puter','Puter'],['legacy',t('迁移与同步操作预览','Migration and sync operations')]]) select.add(new Option(text,value))
    select.value = 'puter'
    close.textContent = t('关闭','Close')
    close.onclick = () => dialog.close()
    const stateId = crypto.randomUUID()
    let id, timer, revision, candidate, live, confirming, rollback, root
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
    const back = document.createElement('button')
    back.type='button'
    back.hidden=true
    back.className='note-dialog-copy'
    info.after(back)
    const auto=window.slNoteAuto
    const toggle=document.createElement('button')
    toggle.type='button'
    toggle.hidden=true
    back.after(toggle)
    function automatic(rows){
      toggle.hidden=true
      if(!auto||!scheduler||!live?.startsWith('puter-')||!navigator.locks)return
      const scope=revision+'|'+live+'|'+root
      const enabled=auto.read()?.scope===scope
      if(!enabled&&!rows)return
      toggle.hidden=false
      toggle.textContent=enabled?t('关闭自动同步','Turn off automatic sync'):t('开启双向自动同步','Enable two-way sync')
      toggle.onclick=()=>{
        try{
          if(enabled)auto.disable()
          else if(confirm(t('开启双向自动同步？两端一致的笔记以后只在一端修改时，会先备份再更新另一端。请勿同时用其他程序编辑同一文件，否则可能丢失修改。改名可能产生副本。','Enable two-way sync? For matching notes, changes on one side update the other after backup. Editing the same file in another app during sync may lose changes. Renames can create copies.')))auto.enable(scope,rows.map(r=>r[0]),rows,true,true)
        }catch{warning.textContent=t('无法保存自动同步设置。','Could not save automatic sync settings.')}
        automatic(rows)
      }
    }
    const warning = document.createElement('p')
    warning.className='note-dialog-copy'
    body.append(warning)
    function stop() {
      automatic()
      const previous=batch
      transfer=batch=null
      if(previous) sendBatch('note-first-revoke:'+previous)
      clearTimeout(timer)
      if (id) send('note-first-cancel:'+id)
      id = null
      candidate = null
      confirming = false
      rollback = null
      warning.textContent=''
      go.disabled = false
    }
    select.onchange = () => {
      stop()
      go.hidden = false
      go.textContent = select.value === 'legacy' ? t('打开','Open') : t('预览','Preview')
      if(select.value==='off') go.textContent=t('关闭同步','Turn off')
      status.textContent = {off:t('保留本地和云端文件。','Keep local and cloud files.'), dav:t('比较已保存的笔记与设置中的 WebDAV 目录。','Compare saved notes with the configured WebDAV folder.'),
        puter:t('仅比较已保存的笔记。绑定后暂停 WebDAV 笔记同步；明确确认的新文件可收发，不自动覆盖已有原件。','Compare saved notes. Binding pauses WebDAV note sync; confirmed new files can transfer. Existing files are never automatically replaced.'),
        legacy:t('打开迁移预览及跨设备同步操作记录。','Open the migration preview and cross-device sync operation records.')}[select.value]
    }
    select.onchange()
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
      if (select.value==='legacy'){openCloud(null);return}
      if (select.value==='off' || candidate) {
        if(!revision || revision==='invalid') return
        if (!confirming) {
          confirming=true
          warning.textContent=select.value==='dav' ? t('恢复使用设置中的 WebDAV 和原自动同步开关。','Use configured WebDAV and its existing automatic sync setting.') :
            t('暂停 WebDAV 笔记同步。已有笔记不会被移动或删除。','Pause WebDAV note sync. Existing files stay in place.')
          go.textContent=t('确认','Confirm')
          return
        }
        id ||= crypto.randomUUID()
        go.disabled=true
        send('note-first-bind:'+id+'|'+revision+'|'+(candidate || 'off'))
        return
      }
      if (id) return
      id = crypto.randomUUID()
      go.disabled = true
      status.textContent = t('正在比较…','Comparing…')
      if (select.value==='puter') {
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
          stop()
          close.textContent=t('关闭','Close')
          go.textContent=t('重新比较','Compare again')
          status.textContent=payload.startsWith('done|')?t('已核验 ','Verified ')+payload.slice(5)+' / '+count:t('同步未完成，请重新比较。','Sync incomplete. Compare again.')
          if(payload.startsWith('done|'))send('note-tree')
          return
        }
        if ((job===stateId || job===id) && payload?.startsWith('state|')) {
          const [,rev,active,previous,library='']=payload.split('|')
          root=library
          revision=rev
          live=active
          if(job!==stateId && auto?.read())auto.disable()
          automatic()
          info.textContent=t('当前 · ','Current · ')+label(active)+(rev!=='0' ? t('　上次 · ','  Previous · ')+label(previous) : '')
          if(!toggle.hidden && auto.read()?.review)info.textContent+=auto.read()?.staged?.length?t(' · 修改已暂存，原件未更新，请核对',' · Edits staged, originals unchanged. Review notes.'):t(' · 请重新比较笔记',' · Review notes')
          back.hidden=rev==='0'||rev==='invalid'
          back.textContent=t('切回上次目标','Switch back')
          back.onclick=()=>{
            select.value=previous==='legacy'?'dav':previous.split('-')[0]
            select.onchange()
            rollback=previous
            warning.textContent=t('重新核对后再确认切换。','Review again before switching.')
            if(select.value!=='off') go.click()
          }
          if (job!==stateId) {
            id=null
            select.onchange()
            status.textContent=t('目标已保存，未移动笔记。','Target saved. No notes moved.')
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
          send('note-first-state:'+stateId)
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
        if(!blocked && !lists[0].length && target===live)automatic(rows)
        if(rollback && rollback!=='legacy' && rollback!==target){
          warning.textContent=t('账号或目录与上次不同，未切换。','Different account or folder. Target unchanged.')
          blocked=true
        }
        if(!blocked && !lists[0].length && target===live && target.startsWith('puter-') &&
           (window.NoteBatch||!window.SuperlightNotes) && (lists[2].length||lists[3].length)){
          transfer=rows.filter(([,a,b])=>!!a!==!!b).map(([path,a,b])=>({path,direction:a?'send':'receive',expected:a||b}))
          go.textContent=t('收发新笔记','Transfer new notes')
        }else if(!blocked && !lists[0].length && target!==live && revision && revision!=='invalid'){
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
