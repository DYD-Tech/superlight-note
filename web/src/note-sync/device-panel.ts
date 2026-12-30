import {deviceBinding} from './device-sync';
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
 const update=async()=>{const b=await deviceBinding();try{const s=await b.state();generation=s.generation;info.textContent=s.service==='puter'?t('本机已绑定 Puter：','Device binding: Puter ')+s.account!.slice(0,8)+t(' · 手动确认收发',' · Manual confirmed transfer'):t('本机未启用同步。','Device sync is off.')}finally{b.close()}};
 button(box,t('关闭本机同步','Turn off device sync'),async()=>{
   if(!confirm(t('关闭后保留本机、云端和待传记录。确认？','Turn off and keep local, cloud and pending records?')))return;
   revokeActive();
   const b=await deviceBinding();try{await b.off(generation);await update();window.dispatchEvent(new Event('sl-device-binding-changed'))}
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
