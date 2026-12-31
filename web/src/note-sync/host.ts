import {dispatchHostBatch} from './transfers.ts';
import {APP} from '../puter-sync/preview.ts';
import {check,digest} from '../puter-sync/revisions.ts';
import type {Puter} from '../puter';
import {reconcileStaged,validate} from './puter-lab.ts';
import {publisher} from './publish.ts';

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
  const publish=approved.some((a:any)=>a.direction==='push')?publisher(sdk,verify,signal):undefined;
  const result=approved.length?await dispatchHostBatch({target,complete:true,rows,approved,edit:grant.edit,approval:id,publish},{
    current:live,
    async read(path){await verify();return fs.read(path)},
    async write(path,value,options){await verify();return fs.write(path,value,options)}
  },{signal,current:live,readApproved:async i=>{await verify();return call('read',indices[i])},
    receiveApproved:async(i,v)=>{await verify();await call('receive',indices[i],v)}}):{received:[],sent:[]};
  for(const [i,item] of grant.items.entries()){
    if(item.direction!=='pull'&&item.direction!=='match')continue;
    await applyExisting(item,async()=>{await verify();return fs.read('notes/'+item.path)},
      async raw=>{await verify();await call('receive',i,raw)},async()=>{await verify();return call('read',i)});
  }
  await verify();
  await reconcileStaged(target,grant.items.filter((a:any)=>a.direction==='match'),()=>live()===target);
  const stages=new Set(approved.filter((a:any)=>a.direction==='stage').map((a:any)=>a.path));
  const done=grant.items.length-approved.length+
    [...result.received,...result.sent].filter(x=>x.state===(stages.has(x.path)?'staged':'verified')).length;
  await call('done',done);
  return [done,grant.items.length];
}
