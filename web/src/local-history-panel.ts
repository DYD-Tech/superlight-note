import { containDialogTab } from './dialog-focus';
import { claimRestore, clean, cleanupPlan, historyList, snapshot } from './note-sync/local-history';
import { LocalVault, tr } from './local-vault';
import { entryName } from './note-name';

export async function showHistory(download:(name:string,data:Blob)=>void, refresh:()=>Promise<void>,selected?:number) {
  const rows=await historyList(), plan=cleanupPlan(rows), dialog=document.createElement('dialog');
  const title=document.createElement('h2'), msg=document.createElement('p'), list=document.createElement('select');
  title.id='local-history-title'; dialog.setAttribute('aria-labelledby',title.id);
  containDialogTab(dialog);
  title.textContent=tr('本机历史与恢复','Local history and recovery');
  const labels={previous:tr('修改前','Before edit'),rename:tr('改名前','Before rename'),delete:tr('删除前','Before delete'),conflict:tr('冲突稿','Conflict draft')};
  rows.forEach(r=>list.add(new Option(new Date(r.time).toLocaleString()+' · '+r.path+' · '+labels[r.kind]+(r.next?' → '+r.next:''),String(r.id))));
  list.setAttribute('aria-label',tr('历史快照','Snapshots'));
  if(selected!==undefined)list.value=String(selected);
  const info=document.createElement('p');
  info.textContent=tr('本机历史正文：','Local snapshot contents: ')+rows.reduce((a,r)=>a+r.bytes,0)+' B. '+tr('可清理旧正文：','Older contents eligible for cleanup: ')+plan.bytes+' B.';
  dialog.append(title,info,list,msg);let busy=false;
  function action(label:string, work:()=>Promise<void>,disabled=false){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=disabled;
    b.onclick=async()=>{if(busy)return;busy=true;if(document.activeElement===b&&b!==close)close.focus();b.disabled=true;try{await work()}catch{msg.textContent=tr('操作未确认。可重新打开历史核对，或导出快照。','Not confirmed. Reopen history to review, or export the snapshot.')}finally{busy=false;b.disabled=disabled}};
    dialog.append(b);return b;
  }
  action(tr('导出快照','Export snapshot'),async()=>{
    const r=await snapshot(Number(list.value));
    download(entryName(r.info.path),new Blob([r.text],{type:'text/markdown;charset=utf-8'}));
  },!rows.length);
  action(tr('恢复为本机新副本','Restore as local copy'),async()=>{
    const id=Number(list.value),r=await snapshot(id),device=await LocalVault.device();
    const name='Recovered-history-'+id+'-'+r.info.hash.slice(0,12)+'.md';
    if(await claimRestore(id,r.info.hash))await device.create(name,r.text);
    if((await device.readEntry(name)).raw!==r.text)throw Error('Copy changed');
    await refresh();
    msg.textContent=tr('副本：','Copy: ')+name;
  },!rows.length);
  const cleanup=action(tr('清理旧快照…','Clean old snapshots…'),async()=>{
    if(!confirm(tr('仅删除下列数量的旧修改快照。每个原路径保留最近两份；删除、改名、冲突及恢复中的快照不会删除。','Remove the listed number of older edit snapshots? The latest two per path and all delete, rename, conflict and recovery snapshots are kept.')+' '+plan.candidates.length))return;
    await clean(plan);dialog.close();await showHistory(download,refresh);
  },!plan.candidates.length);
  cleanup.title=String(plan.candidates.length);
  const close=action(tr('关闭','Close'),async()=>dialog.close());close.autofocus=true;
  dialog.onclose=()=>dialog.remove(); document.body.append(dialog);dialog.showModal();
}
