import {ledgerTransport,openLedger,review,retention,type Graph} from './intent-ledger';
import {digest} from '../puter-sync/revisions';
import {loadPuter} from '../puter';
export async function showIntentPanel(t:(cn:string,en:string)=>string, isolated?:{transport:(sdk:Awaited<ReturnType<typeof loadPuter>>,signal:AbortSignal)=>ReturnType<typeof ledgerTransport>;database:string}){
  const dialog=document.createElement('dialog');dialog.style.cssText='width:min(90vw,680px);max-height:85vh;overflow:auto;padding:1em';
  const title=document.createElement('h2'),explain=document.createElement('p'),status=document.createElement('p'),body=document.createElement('div');
  title.textContent=t('跨设备同步操作记录（预览）','Cross-device sync operations (preview)');
  explain.textContent=t('只记录、传播逻辑删改名和冲突选择，不移动或删除原 Markdown。历史物理清理关闭。此入口不会启动正式自动同步。','Records and shares logical deletes, renames and conflict choices. Original Markdown is never moved or deleted. Physical history cleanup is disabled. Automatic sync remains off.');
  status.setAttribute('role','status');dialog.append(title,explain,status,body);
  const ctrl=new AbortController();let ledger:Awaited<ReturnType<typeof openLedger>>|undefined,io:Awaited<ReturnType<typeof ledgerTransport>>|undefined,g:Graph|undefined,busy=false;
  const ask=(cn:string,en:string)=>confirm(t(cn,en));
  const button=(parent:HTMLElement,label:string,action:()=>void|Promise<void>)=>{
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await action()}catch(e){if(!ctrl.signal.aborted)status.textContent=t('未完成。可检查账号、连接、目录完整性或待上传操作后重试。','Not completed. Check account, connection, complete inventory or pending operations and retry.')}finally{busy=false;b.disabled=false}};parent.append(b);return b;
  };
  const input=(parent:HTMLElement,label:string)=>{const field=document.createElement('input');field.placeholder=label;field.setAttribute('aria-label',label);parent.append(field);return field};
  async function refresh(offline=false){
    if(!ledger)return;g=offline?await ledger.cached():await ledger.scan();
    await render(offline);
  }
  function download(name:string,s:string,type='text/markdown;charset=utf-8'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([s],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
  async function render(offline:boolean){
    if(!ledger||!g)return;const state=g,api=ledger;
    body.replaceChildren();
    status.textContent=(offline?t('离线缓存；操作仅排队。','Offline cache; operations only queued.'):t('已核验追加记录。','Immutable operation records verified.'))+' '+t('待上传：','Pending: ')+await api.pending();
    const budget=retention(state,64*1024*1024,0,0),summary=document.createElement('p');
    summary.textContent=t('已登记设备：','Registered devices: ')+state.devices.size+' · '+t('历史记录字节：','History bytes: ')+budget.used+' · '+t('可审查旧正文：','Old content eligible for review: ')+budget.reviewableBytes+' · '+ (io?.archive?.proof==='atomic-manifest-roster-archive-delete-v1'?t('实际回收须核验归档','Physical reclamation requires verified archive'):t('实际允许物理回收：0 B（缺少完整设备范围和原子删除保障）','Physical reclamation enabled: 0 B (complete device roster and atomic delete unavailable)'));
    body.append(summary);
    if(!offline&&io?.archive?.proof==='atomic-manifest-roster-archive-delete-v1'){
      const physical=new Set(await io.archive.physicalRecords()),items=budget.reviewable.filter(id=>physical.has(id));
      if(items.length)button(body,t('核验并预览归档回收','Verify and preview archive reclamation'),async()=>{
        const prepared=await api.archivePlan(items,state.manifest);
        if(prepared.state!=='ready')throw Error('unavailable');
        if(confirm(t('核验通过。拟释放有效载荷约 ','Verified. Estimated payload savings ')+prepared.savedPayload+' B. '+t('仅回收已归档单体对象，保留原 ID 和正文。确认？','Reclaim only independently archived objects while retaining original IDs and content?'))){
          const outcome=await api.applyArchive(items,state.manifest);
          await refresh();status.textContent=t('回收回执：','Archive receipt: ')+outcome.state;
        }
      });
    }
    if(!offline) {
      button(body,t('确认已查看本批记录','Acknowledge visible records'),async()=>{if(ask('确认本设备已查看这批逻辑记录？不代表其他设备，也不授权删文件。','Acknowledge these records on this device? This does not acknowledge for other devices or authorize deleting files.')){await api.acknowledge(state.manifest);await refresh()}});
      const path=input(body,t('登记原 Markdown 相对路径','Original Markdown relative path'));
      button(body,t('登记已核验原稿','Register verified original'),async()=>{
        const value=await io!.original(path.value);if(value===null)throw Error('missing');
        const hash=await digest(value);
        if(confirm(t('登记逻辑原稿，不修改正文：','Register logical original without changing text: ')+path.value+'\nSHA-256 '+hash)){await api.register(path.value,hash,state.manifest);await refresh()}
      });
    }
    for(const note of review(state)){
      const box=document.createElement('section');box.style.cssText='border-top:1px solid currentColor;margin-top:1em;padding-top:.7em';
      const label=document.createElement('h3');
      label.textContent=(note.conflict?t('分支冲突：','Branch conflict: '):t('逻辑版本：','Logical version: '))+note.tips.map(v=>v.path).join(' / ');box.append(label);
      if(!offline){
        const original=await io!.original(note.tips[0].origin),actual=original===null?null:await digest(original);
        if(!note.tips.every(v=>v.originHash===actual)){
          const warning=document.createElement('p');warning.textContent=t('原 Markdown 已变化或缺失。只保留、导出记录，原件仍为准。','Original Markdown changed or is missing. Records can be preserved and exported; the original remains authoritative.');box.append(warning);
          if(original!==null)button(box,t('导出当前原稿','Export current original'),()=>download(note.tips[0].origin.split('/').pop()!,original));
        }
      }
      for(const v of note.tips){
        const row=document.createElement('div'),p=document.createElement('p');
        p.textContent=v.kind+' · '+v.id.slice(0,12)+' · '+v.path+' · '+(v.hash??t('逻辑删除','Logical delete'));row.append(p);
        if(v.text!==null){
          button(row,t('导出此稿','Export this draft'),()=>download(v.path.split('/').pop()!,v.text!));
          const next=input(row,t('新相对路径','New relative path'));
          button(row,t('记录改名','Record rename'),async()=>{
            if(!ask('仅记录改名意图，原文件不移动。确认？','Record a rename intent only, without moving the original?'))return;
            if(offline)await api.queueChange(note.note,v.id,'rename',next.value,state.manifest);
            else await api.change(note.note,v.id,'rename',next.value,v.text,state.manifest);
            await refresh(offline);
          });
          button(row,t('记录删除','Record deletion'),async()=>{
            if(!ask('仅登记逻辑删除标记，原件和历史全部保留。确认？','Record a logical deletion marker only? Original and history remain.'))return;
            if(offline)await api.queueChange(note.note,v.id,'delete',v.path,state.manifest);
            else await api.change(note.note,v.id,'delete',v.path,null,state.manifest);
            await refresh(offline);
          });
          if(!offline){
            const edit=document.createElement('textarea');edit.setAttribute('aria-label',t('候选稿正文','Candidate text'));edit.rows=3;edit.value=v.text;row.append(edit);
            button(row,t('保留新候选稿','Preserve candidate draft'),async()=>{if(ask('新增候选稿，不覆盖原件？','Append this candidate without replacing the original?')){await api.change(note.note,v.id,'edit',v.path,edit.value,state.manifest);await refresh()}});
          }
        }
        if(!offline&&note.tips.length>1)button(row,t('选为已检查分支结果','Select as reviewed branch result'),async()=>{
          if(ask('只登记所选分支，保留全部历史与原件。确认？','Record selected branch, while retaining all history and originals?')){await api.resolve(note.note,note.tips.map(p=>p.id),v.id,state.manifest);await refresh()}
        });
        box.append(row);
      }
      const history=document.createElement('details'),heading=document.createElement('summary');heading.textContent=t('保留的全部历史','All retained history');history.append(heading);
      for(const v of state.notes.get(note.note)??[])if(v.text!==null)button(history,v.id.slice(0,12)+' · '+v.path,()=>download(v.path.split('/').pop()!,v.text!));
      box.append(history);
      if(!offline&&io?.physical?.proof==='atomic-manifest-roster-source-target-v1'&&note.tips.length===1&&['rename','delete'].includes(note.tips[0].kind))
        button(box,t('核验并申请物理操作','Verify and request physical operation'),async()=>{
          const verified=await api.physicalPlan(note.note,state.manifest);
          if(verified.state!=='ready')throw Error('unavailable');
          if(confirm(t('已核验原子能力与设备确认，执行原路径操作？','Atomic capability and device acknowledgements verified. Apply original-path operation?'))){
            const result=await api.applyPhysical(note.note,state.manifest);await refresh();
            status.textContent=t('物理操作回执：','Physical operation receipt: ')+result;
          }
        });
      body.append(box);
    }
  }
  button(dialog,t('连接并读取','Connect and read'),async()=>{
    const sdk=await loadPuter();if(!sdk.auth.isSignedIn()){if(isolated)throw Error('isolated session not authorized');await sdk.auth.signIn()}
    io=await (isolated?.transport??ledgerTransport)(sdk,ctrl.signal);
    ledger?.close();ledger=await openLedger(io,isolated?.database);await refresh();
  });
  button(dialog,t('读取离线缓存','Read offline cache'),()=>refresh(true));
  button(dialog,t('恢复已确认待上传操作','Resume confirmed pending operations'),async()=>{
    if(!ledger||!ask('只重发已持久化的不可变操作记录？','Resume only previously stored immutable operations?'))return;
    await ledger.resume();await refresh();
  });
  button(dialog,t('导出本机恢复记录','Export local recovery records'),async()=>{
    if(!ledger)throw Error('no verified binding');
    const records=await ledger.recoveryExport();
    download('note-intents-recovery.json',records,'application/json');
    status.textContent=t('已导出本机记录（包括待传原稿）。','Exported local records, including pending drafts.');
  });
  button(dialog,t('刷新','Refresh'),()=>refresh());
  button(dialog,t('关闭','Close'),()=>dialog.close());
  dialog.addEventListener('close',()=>{ctrl.abort();ledger?.close();dialog.remove()},{once:true});
  document.body.append(dialog);dialog.showModal();
}
