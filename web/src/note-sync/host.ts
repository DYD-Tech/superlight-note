import {dispatchHostBatch} from './transfers.ts';
import {APP} from '../puter-sync/preview.ts';
import {check,digest} from '../puter-sync/revisions.ts';
import type {Puter} from '../puter.ts';
import {reconcileStaged,validate} from './puter-lab.ts';
import {publisher} from './publish.ts';
import {ledgerTransport,openLedger} from './intent-ledger.ts';
import {project,pathKey} from './intent-projection.ts';

// Keep the original grant indices when mixing conditional replacements and
// ordinary queue jobs. Neither a path nor an overwrite flag crosses the RPC.
export async function applyExisting(item:{path:string;direction:string;expected:string;base:string},
  source:()=>Promise<string|Blob>,receive:(raw:string)=>Promise<void>,read:()=>Promise<string|null>){
  validate(item.path);
  check((item.direction==='pull'||item.direction==='match')&&/^[a-f0-9]{64}$/.test(item.base)&&
    /^[a-f0-9]{64}$/.test(item.expected)&&item.expected!==item.base);
  const data=await source();
  check(typeof data==='string'||data.size<=20*1024*1024);
  const raw=typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await data.arrayBuffer());
  check(!raw.includes('\0')&&await digest(raw)===item.expected);
  if(item.direction==='pull')await receive(raw);
  check(await read()===raw);
}

type Port={postMessage(s:string):void;onmessage?:(e:MessageEvent)=>void};
export async function transfer(sdk:Puter,id:string,signal:AbortSignal) {
  const win=window as unknown as {NoteDigest?:Port;__slBridge?:Port;noteReply?:(msg:string)=>void};
  const port=(win.NoteDigest??win.__slBridge??(window as unknown as {chrome?:{webview?:Port}}).chrome?.webview)!;
  check(port && window.top===window && sdk.appID===APP && sdk.auth.isSignedIn());
  const owner=(await sdk.auth.getUser() as {uuid?:string}).uuid;
  check(owner);
  const account=await digest([APP,owner,'notes/'].join('\n'));
  let seq=0;
  async function call(op:string,index=-1,text=''):Promise<any>{
    signal.throwIfAborted();
    const n=++seq;
    const request='note-rpc:'+id+':'+JSON.stringify([n,op,index,text,account]);
    return new Promise((resolve,reject)=>{
      let poll=0;
      const stop=()=>{clearTimeout(timer);clearTimeout(poll);signal.removeEventListener('abort',fail);delete win.noteReply};
      const fail=()=>{stop();reject(Error('interrupted'))};
      const timer=window.setTimeout(fail,30000);
      signal.addEventListener('abort',fail,{once:true});
      win.noteReply=(s:string)=>{
        try{
          const [ticket,num,state,value]=JSON.parse(s);
          if(ticket!==id||num!==n)return;
          if(state==='wait'){
            poll=window.setTimeout(()=>port.postMessage('note-rpc:'+id+':'+JSON.stringify([n,'poll',-1,'',account])),80);
            return;
          }
          stop();
          if(state==='ok')resolve(value);else reject(Error('revoked'));
        }catch{fail()}
      };
      if(win.NoteDigest)win.NoteDigest.onmessage=e=>win.noteReply?.(e.data);
      port.postMessage(request);
    });
  }
  const grant=await call('start');
  check(grant.account===account && /^[a-f0-9]{32}$/.test(grant.vault));
  const target={account,vault:grant.vault,app:APP,generation:grant.generation};
  const indices:number[]=[];
  const approved=grant.items.filter((a:any,i:number)=>{
    if(a.direction==='pull'||a.direction==='match')return false;
    indices.push(i);
    return true;
  });
  const rows=approved.flatMap((a:any)=>a.direction==='stage'||a.direction==='push'?
    [{source:'local',path:a.path,hash:a.expected,bytes:0},{source:'legacy',path:a.path,hash:a.base,bytes:0}]:
    [{source:a.direction==='send'?'local':'legacy',path:a.path,hash:a.expected,bytes:0}]);
  const fs=sdk.fs;
  const live=()=>{
    signal.throwIfAborted();
    check(sdk.appID===APP && sdk.auth.isSignedIn() && sdk.fs===fs);
    return target;
  };
  const verify=async()=>{
    live();
    check((await sdk.auth.getUser() as {uuid?:string}).uuid===owner);
    await call('check');
    live();
  };
  const transport=await ledgerTransport(sdk,signal,'live');
  const io={...transport,guard:async()=>{await verify();await transport.guard()}};
  const ledger=await openLedger(io);
  try{
  if(await ledger.pending())await ledger.resume();
  const intentions=grant.intents??[];
  check(Array.isArray(intentions)&&intentions.length<=32);
  for(const [i,event] of intentions.entries()){
    check(event.account===account&&event.generation===grant.generation&&event.vault===grant.vault&&event.base===event.expected);
    await verify();
    // A previously confirmed shared baseline is mandatory for creating a logical record.
    check(typeof event.register==='boolean');
    await ledger.explicit(event,event.register);
    const g=await ledger.scan();const actual=g.versions.get(event.id);
    check(actual&&actual.kind===event.kind&&actual.path===(event.target??event.path));
    const view=await project(g,io);
    check(!view.blocked.has(pathKey(event.path))&&(!event.target||!view.blocked.has(pathKey(event.target))));
    await call('intent-ack',i,event.id);
  }
  const logical=grant.logical??[];
  check(Array.isArray(logical)&&logical.length<=32&&(!intentions.length||!logical.length));
  for(const [i,operation] of logical.entries()){
    await verify();
    const g=await ledger.scan(),view=await project(g,io);
    const tip=g.versions.get(operation.record);
    const current=view.operations.find(o=>o.record===operation.record);
    check(tip&&current&&current.hash===operation.expected&&
      current.history.some(([p,h])=>p===operation.path&&h===operation.base)&&
      (operation.target===null?current.hash===null:current.path===operation.target&&current.hash!==null&&operation.path!==operation.target));
    check(!view.blocked.has(pathKey(operation.path))&&(!operation.target||!view.blocked.has(pathKey(operation.target))));
    await call('logical-apply',i,'');
  }
  const projection=async()=>{const g=await ledger.scan();return {g,p:await project(g,io)}};
  const read=async(path:string)=>{
    await verify();
    if(!path.startsWith('notes/'))return fs.read(path);
    const name=path.slice(6),{p}=await projection(),v=p.visible.get(pathKey(name));
    if(v){check(v.path===name);return v.text}
    check(!p.reserved.has(pathKey(name)));return fs.read(path);
  };
  const rawPublisher=publisher(sdk,verify,signal);
  const publish=approved.some((a:any)=>a.direction==='push')?async(edit:Parameters<typeof rawPublisher>[0],latest:Parameters<typeof rawPublisher>[1])=>{
    const {g,p}=await projection(),v=p.visible.get(pathKey(edit.path));
    if(v){
      check(v.path===edit.path&&v.hash===edit.base&&await latest());
      await ledger.change(v.note,v.head,'edit',edit.path,edit.text,g.manifest);
      const updated=await projection();check(updated.p.visible.get(pathKey(edit.path))?.hash===edit.expected);
    }else{
      check(!p.reserved.has(pathKey(edit.path)));
      await rawPublisher(edit,async()=>!(await projection()).p.reserved.has(pathKey(edit.path))&&await latest());
    }
  }:undefined;
  const result=approved.length?await dispatchHostBatch({target,complete:true,rows,approved,edit:grant.edit,approval:id,publish},{
    current:live,
    read,
    async write(path,value,options){await verify();if(path.startsWith('notes/'))check(!(await projection()).p.reserved.has(pathKey(path.slice(6))));return fs.write(path,value,options)}
  },{signal,current:live,readApproved:async i=>{await verify();return call('read',indices[i])},
    receiveApproved:async(i,v)=>{await verify();await call('receive',indices[i],v)}}):{received:[],sent:[]};
  for(const [i,item] of grant.items.entries()){
    if(item.direction!=='pull'&&item.direction!=='match')continue;
    await applyExisting(item,async()=>read('notes/'+item.path),
      async raw=>{await verify();await call('receive',i,raw)},async()=>{await verify();return call('read',i)});
  }
  await verify();
  await reconcileStaged(target,grant.items.filter((a:any)=>a.direction==='match'),()=>live()===target);
  const stages=new Set(approved.filter((a:any)=>a.direction==='stage').map((a:any)=>a.path));
  const done=grant.items.length-approved.length+
    [...result.received,...result.sent].filter(x=>x.state===(stages.has(x.path)?'staged':'verified')).length;
  await call('done',done+intentions.length+logical.length);
  return [done+intentions.length+logical.length,grant.items.length+intentions.length+logical.length];
  }finally{ledger.close()}
}
