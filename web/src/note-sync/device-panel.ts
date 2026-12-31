import {deviceBinding} from './device-sync';
import '../auto-sync.js';
import type {LocalReplica} from './transfers';
import {compareFirst} from './first-preview';
import {APP,type Row} from '../puter-sync/preview';
import {digest} from '../puter-sync/revisions';
import type {Puter} from '../puter';
type T=(cn:string,en:string)=>string;
const revokeEvent='sl-device-sync-revoke';
function revokeActive(){
 window.dispatchEvent(new Event(revokeEvent));
 if(typeof BroadcastChannel!=='undefined'){
   const channel=new BroadcastChannel(revokeEvent);channel.postMessage('stop');channel.close();
 }
}
function button(parent:HTMLElement,text:string,action:()=>Promise<void>){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=async()=>{b.disabled=true;try{await action()}finally{b.disabled=false}};parent.append(b);return b}
function download(text:string){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));a.download='note-sync-recovery.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
export async function mountDeviceSettings(parent:HTMLElement,t:T){
 const box=document.createElement('div'),info=document.createElement('p'),status=document.createElement('p');box.append(info,status);
 let generation=0;
 const auto=window.slNoteAuto;
 const disable=button(box,t('关闭自动同步','Turn off automatic sync'),async()=>{
   auto.disable();revokeActive();disable.hidden=true;
 });
 disable.hidden=true;
 const update=async()=>{
   const b=await deviceBinding();
   try{
     const s=await b.state(),config=auto.read();
     generation=s.generation;
     disable.hidden=!config||config.scope!==[generation,s.account,s.vault].join('|');
     const mode=disable.hidden?t('手动确认收发','Manual transfers'):
       !config?.bases?t('仅自动收发新笔记','New notes only'):
       config?.review?(config.staged?.length?t('修改已暂存，原件未更新，请核对','Edits staged, originals unchanged. Review notes.'):t('请重新比较笔记','Review notes')):t('自动同步已开启','Automatic sync enabled');
     info.textContent=s.service==='puter'?t('本机已绑定 Puter · ','Device binding · Puter ')+s.account!.slice(0,8)+' · '+mode:t('本机未启用同步。','Device sync is off.');
   }finally{b.close()}
 };
 window.addEventListener('sl-new-notes-v1',()=>void update().catch(()=>{}));
 window.addEventListener('storage',e=>{if(e.key==='sl-new-notes-v1')void update().catch(()=>{})});
 button(box,t('关闭本机同步','Turn off device sync'),async()=>{
   if(!confirm(t('关闭后保留本机、云端和待传记录。确认？','Turn off and keep local, cloud and pending records?')))return;
   revokeActive();
   const b=await deviceBinding();try{await b.off(generation);auto.disable();await update();window.dispatchEvent(new Event('sl-device-binding-changed'))}
   catch{status.textContent=t('绑定已变化，请重新预览。','Binding changed. Preview again.')}finally{b.close()}
 });
 button(box,t('导出本机待传记录','Export device pending records'),async()=>{
   const b=await deviceBinding();try{download(await b.recovery());status.textContent=t('已导出本机队列。','Local queue exported.')}catch{status.textContent=t('无法读取本机队列。','Local queue unavailable.')}finally{b.close()}
 });
 window.addEventListener('sl-device-binding-changed',()=>void update().catch(()=>{}));
 parent.append(box);await update();
}
export async function offerDeviceTransfers(parent:HTMLElement,sdk:Puter,owner:string,rows:Row[],signal:AbortSignal,t:T,isolated?:{binding:()=>ReturnType<typeof deviceBinding>;replica:LocalReplica}){
 const binder=isolated?.binding??deviceBinding;
 const b=await binder(),state=await b.state();b.close();signal.throwIfAborted();
 let inflight:AbortController|undefined;
 const report=compareFirst(rows,true);
 const nextAccount=await digest([APP,owner,'notes/'].join('\n'));
 const prior=state.account??state.previous?.account;
 const crossAccount=!!prior&&prior!==nextAccount;
 const box=document.createElement('section'),title=document.createElement('h3'),hint=document.createElement('p'),status=document.createElement('p');box.append(title,hint,status);
 title.textContent=t('确认本机同步','Confirm device sync');
 hint.textContent=t('仅收发明确勾选的单侧文件；同名原件不覆盖。先前删除的文件可能在重新确认后作为新文件出现。','Only selected one-sided files are transferred; existing same-name files are not overwritten. Previously deleted files may reappear after a new confirmation.');
 if(report.review.length){status.textContent=t('目录中有需核对项目，请先处理并重新预览。未发出收发请求。','Review issues and preview again before transferring. No transfer issued.');parent.append(box);return}
 const ack=document.createElement('input');ack.type='checkbox';
 if(!isolated&&navigator.locks&&state.service==='puter'&&state.account===nextAccount){
   const scope=[state.generation,state.account,state.vault].join('|');
   const enable=button(box,t('开启双向自动同步','Enable two-way sync'),async()=>{
     if(signal.aborted||!box.isConnected||!confirm(t('开启双向自动同步？两端一致的笔记以后只在一端修改时，会先备份再更新另一端。请勿同时用其他程序编辑同一文件，否则可能丢失修改。改名可能产生副本。','Enable two-way sync? For matching notes, changes on one side update the other after backup. Editing the same file in another app during sync may lose changes. Renames can create copies.')))return;
     const current=await binder();
     try{
       const s=await current.state();
       if(signal.aborted||s.generation!==state.generation)return;
       const same=new Set(report.same);
       window.slNoteAuto.enable(scope,rows.map(r=>r.path),rows.filter(r=>r.source==='local'&&same.has(r.path)).map(r=>[r.path,r.hash!,r.hash!]),true,true);
       enable.hidden=true;
     }catch{status.textContent=t('无法保存自动同步设置。','Could not save automatic sync settings.')}finally{current.close()}
   });
   enable.hidden=window.slNoteAuto.read()?.scope===scope;
 }
 if(crossAccount){
   const label=document.createElement('label');
   label.append(ack,document.createTextNode(t('将同一本站库绑定到不同账号。旧账号任务继续隔离；仅勾选的文件可传给新账号。我确认使用此本站库。','Bind this same local library to a different account. Old-account tasks stay isolated; only selected files can be sent to the new account. I confirm using this local library.')));
   box.append(label,document.createElement('br'));
 }
 const candidates=[...report.upload.map(path=>({path,direction:'send' as const})),...report.download.map(path=>({path,direction:'receive' as const}))];
 const choices=candidates.map(item=>{
   const row=rows.find(r=>r.path===item.path&&r.source===(item.direction==='send'?'local':'legacy'));
   if(!row?.hash)throw Error('incomplete');
   const label=document.createElement('label'),input=document.createElement('input');
   input.type='checkbox';label.append(input,document.createTextNode((item.direction==='send'?t('上传：','Upload: '):t('下载：','Download: '))+item.path));box.append(label,document.createElement('br'));
   return {input,item:{...item,expected:row.hash}};
 });
 const submit=button(box,t('确认绑定与所选收发','Confirm binding and selected transfers'),async()=>{
   if(signal.aborted||!box.isConnected)return;
   if(crossAccount&&!ack.checked){status.textContent=t('请先确认不同账号使用同一个本站库。','Confirm use of this same local library with the different account first.');return}
   const selected=choices.filter(c=>c.input.checked).map(c=>c.item);
   if(!confirm(t('本机同步将绑定当前 Puter 账户，仅执行已选的新文件。未确认任务保留，既有原件不覆盖。选中：','Bind this device to the current Puter account. Only selected new files are transferred. Pending records remain; originals are not overwritten. Selected: ')+selected.length))return;
   revokeActive();
   const ctrl=new AbortController(),abort=()=>ctrl.abort();inflight=ctrl;
   const channel=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel(revokeEvent);
   if(channel)channel.onmessage=abort;
   window.addEventListener(revokeEvent,abort);
   signal.addEventListener('abort',abort,{once:true});
   const stop=button(box,t('停止后续收发','Stop further transfers'),async()=>ctrl.abort());
   const session=await binder();
   try{
     for(const c of choices)c.input.disabled=true;
     const result=await session.dispatch(sdk,owner,state.generation,rows,selected,ctrl.signal,isolated?.replica,crossAccount&&ack.checked);
     const jobs=[...result.sent.map(x=>({...x,direction:t('上传','Upload')})),...result.received.map(x=>({...x,direction:t('下载','Download')}))];
     status.textContent=t('已核验 ','Verified ')+jobs.filter(j=>j.state==='verified').length+' / '+selected.length+t('；请重新比较剩余内容。','; preview remaining content again.');
     const list=document.createElement('ul');
     for(const j of jobs){const li=document.createElement('li');li.textContent=j.direction+' · '+j.path+' · '+j.state;list.append(li)}
     for(const p of result.stale){const li=document.createElement('li');li.textContent=t('内容已变化：','Changed since preview: ')+p;list.append(li)}
     for(const p of result.conflicts){const li=document.createElement('li');li.textContent=t('原件冲突：','Original conflict: ')+p;list.append(li)}
     box.append(list);
     window.dispatchEvent(new Event('sl-device-binding-changed'));
   }catch{status.textContent=t('未完成。请重新预览；未确认稿件保留。','Incomplete. Preview again; unconfirmed records remain.')}
   finally{session.close();stop.remove();signal.removeEventListener('abort',abort);window.removeEventListener(revokeEvent,abort);channel?.close();inflight=undefined;submit.remove();for(const c of choices)c.input.disabled=true}
 });
 parent.append(box);
 return ()=>inflight?.abort();
}
