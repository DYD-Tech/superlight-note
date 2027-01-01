import type {Puter} from '../puter';
import type {Row} from '../puter-sync/preview';
import {check} from '../puter-sync/revisions';
import {ledgerTransport,openLedger} from './intent-ledger';
import {project,pathKey} from './intent-projection';
import {publisher} from './publish';
export async function liveCloud(sdk:Puter,signal:AbortSignal,verify:()=>Promise<void>=async()=>{}){
 const transport=await ledgerTransport(sdk,signal,'live'),io={...transport,guard:async()=>{await verify();await transport.guard()}};
 const ledger=await openLedger(io);
 const view=async()=>{const g=await ledger.scan();return {g,p:await project(g,io)}};
 const rawPublisher=publisher(sdk,io.guard,signal);
 return {ledger,io,view,close:()=>ledger.close(),
  async rows(rows:Row[]){
   const {p}=await view();
   const out=rows.filter(r=>r.source!=='legacy'||!p.reserved.has(pathKey(r.path))||p.blocked.has(pathKey(r.path)));
   for(const row of out)if(row.source==='legacy'&&p.blocked.has(pathKey(row.path)))row.issue='branches';
   for(const v of p.visible.values())out.push({path:v.path,hash:v.hash,bytes:new TextEncoder().encode(v.text).length,source:'legacy'});
   return {rows:out,metadata:{v:1,operations:p.operations},blocked:p.blocked};
  },
  async read(path:string){
   await io.guard();if(!path.startsWith('notes/'))return sdk.fs.read(path);
   const name=path.slice(6),{p}=await view(),v=p.visible.get(pathKey(name));if(v){check(v.path===name);return v.text}
   check(!p.reserved.has(pathKey(name)));return sdk.fs.read(path);
  },
  async write(path:string,text:string,options?:Parameters<Puter['fs']['write']>[2]){
   await io.guard();if(path.startsWith('notes/')){check(options?.overwrite===false);check(!(await view()).p.reserved.has(pathKey(path.slice(6))))}
   return sdk.fs.write(path,text,options);
  },
  async publish(edit:Parameters<typeof rawPublisher>[0],latest:Parameters<typeof rawPublisher>[1]){
   const {g,p}=await view(),v=p.visible.get(pathKey(edit.path));
   if(v){check(v.path===edit.path&&v.hash===edit.base&&await latest());await ledger.change(v.note,v.head,'edit',edit.path,edit.text,g.manifest);check((await view()).p.visible.get(pathKey(edit.path))?.hash===edit.expected)}
   else{check(!p.reserved.has(pathKey(edit.path)));await rawPublisher(edit,async()=>!(await view()).p.reserved.has(pathKey(edit.path))&&await latest())}
  }
 }
}
