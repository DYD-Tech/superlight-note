import {dispatchHostBatch} from './transfers';
import {APP} from '../puter-sync/preview';
import {check,digest} from '../puter-sync/revisions';
import type {Puter} from '../puter';

type Port={postMessage(s:string):void;onmessage?:(e:MessageEvent)=>void};
export async function transfer(sdk:Puter,id:string,signal:AbortSignal) {
  const win=window as unknown as {NoteDigest?:Port;__slBridge?:Port;noteReply?:(msg:string)=>void};
  const port=(win.NoteDigest??win.__slBridge)!;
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
  const approved=grant.items;
  const rows=approved.map((a:any)=>({source:a.direction==='send'?'local':'legacy',path:a.path,hash:a.expected,bytes:0}));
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
  const result=await dispatchHostBatch({target,complete:true,rows,approved,edit:grant.edit,approval:id},{
    current:live,
    async read(path){await verify();return fs.read(path)},
    async write(path,value,options){await verify();return fs.write(path,value,options)}
  },{signal,current:live,readApproved:async i=>{await verify();return call('read',i)},
    receiveApproved:async(i,v)=>{await verify();await call('receive',i,v)}});
  await verify();
  const done=[...result.received,...result.sent].filter(x=>x.state==='verified').length;
  await call('done',done);
  return [done,approved.length];
}
