// Native notes pages only. Only the host persists a confirmed binding.
window.noteTarget = (() => {
  let current
  function show(zh, send, openCloud) {
    if (current) return current.close()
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
    for (const [value,text] of [['off',labelsByType.off],['dav','WebDAV'],['puter','Puter'],['legacy',t('笔记迁移预览','Migration preview')]]) select.add(new Option(text,value))
    select.value = 'puter'
    close.textContent = t('关闭','Close')
    close.onclick = () => dialog.close()
    const stateId = crypto.randomUUID()
    let id, timer, revision, candidate, live, confirming, rollback
    const back = document.createElement('button')
    back.type='button'
    back.hidden=true
    back.className='note-dialog-copy'
    info.after(back)
    const warning = document.createElement('p')
    warning.className='note-dialog-copy'
    body.append(warning)
    function stop() {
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
        puter:t('仅比较已保存的笔记。绑定后暂停 WebDAV 笔记同步，Puter 暂不自动写入。','Compare saved notes. Binding pauses WebDAV note sync. Puter writes remain off.'),
        legacy:t('进入原有迁移工具，包含导入操作。','Open the existing migration tool, including import actions.')}[select.value]
    }
    select.onchange()
    go.onclick = () => {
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
        if ((job===stateId || job===id) && payload?.startsWith('state|')) {
          const [,rev,active,previous]=payload.split('|')
          revision=rev
          live=active
          info.textContent=t('当前 · ','Current · ')+label(active)+(rev!=='0' ? t('　上次 · ','  Previous · ')+label(previous) : '')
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
        if(rollback && rollback!=='legacy' && rollback!==target){
          warning.textContent=t('账号或目录与上次不同，未切换。','Different account or folder. Target unchanged.')
          blocked=true
        }
        if(!blocked && !lists[0].length && target!==live && revision && revision!=='invalid'){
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
    dialog.onclose = () => { stop(); current = null; dialog.remove() }
    document.body.append(dialog)
    dialog.showModal()
    send('note-first-state:'+stateId)
  }
  return {show, receive: data => current?.receive(data)}
})()
