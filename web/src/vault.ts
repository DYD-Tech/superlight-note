import { itemIsDir, type Puter, type PuterFSItem } from './puter';
import {check,digest,InvalidRevision} from './puter-sync/revisions';
import {t} from './i18n';
import {codeOf} from './puter-sync/worker';
import {ledgerTransport,openLedger,type Graph,type LedgerIO} from './note-sync/intent-ledger';
import {project,pathKey} from './note-sync/intent-projection';
import {publisher} from './note-sync/publish';
import {APP} from './puter-sync/preview';
import {validate} from './note-sync/puter-lab';
const conflict=()=>Object.assign(Error('A different note version was detected'),{name:'CloudConflict'});
const absent=(error:unknown)=>['404','not_found','subject_does_not_exist'].includes(codeOf(error));

export const VAULT_DIR = 'notes';

export interface VaultItem {
  /** 相对笔记根目录的路径，例如 `项目/计划.md` */
  rel: string;
  name: string;
  isDir: boolean;
}

export class Vault {
  private readonly marker:string;
  private controller=new AbortController();
  private readonly mock:boolean;
  private owner?:string;
  constructor(private readonly puter:Puter, mock=false){
    this.marker=`AppData/${puter.appID??''}/${VAULT_DIR}/`;
    this.mock=mock;
  }
  close(){this.controller.abort()}
  private async guard(){
    this.controller.signal.throwIfAborted();if(this.mock)return;
    check(this.puter.auth.isSignedIn());const owner=(await this.puter.auth.getUser() as {uuid?:string}).uuid;
    check(owner&&(!this.owner||this.owner===owner));this.owner=owner;this.controller.signal.throwIfAborted();
  }
  private async ledger<T>(fn:(ledger:Awaited<ReturnType<typeof openLedger>>,g:Graph,p:Awaited<ReturnType<typeof project>>,io:LedgerIO)=>Promise<T>){
    await this.guard();
    const transport=await ledgerTransport(this.puter,this.controller.signal,'live');
    const io={...transport,guard:async()=>{await this.guard();await transport.guard()}};
    const ledger=await openLedger(io);
    try{const g=await ledger.pending()?await ledger.resume():await ledger.scan();return await fn(ledger,g,await project(g,io),io)}
    finally{ledger.close()}
  }
  async ensure():Promise<void>{
    await this.guard();
    try{await this.puter.fs.stat(VAULT_DIR);await this.guard();return}catch(e){if(!this.mock&&!absent(e))throw e}
    await this.guard();
    try{await this.puter.fs.mkdir(VAULT_DIR)}catch{await this.puter.fs.stat(VAULT_DIR)}
    await this.guard();
  }
  private async rawList():Promise<VaultItem[]>{
    const items=await this.puter.fs.readdir({path:VAULT_DIR,recursive:true,depth:10});
    if(!Array.isArray(items))throw Error('review');
    const out:VaultItem[]=[];
    for(const item of items){
      const rel=this.relativePath(item);
      if(rel===null)continue;
      out.push({rel,name:item.name,isDir:itemIsDir(item)});
    }
    return out;
  }
  async list():Promise<VaultItem[]>{
    if(this.mock)return this.rawList();
    return this.ledger(async(_l,_g,p)=>{
      const out=(await this.rawList()).filter(i=>!p.reserved.has(pathKey(i.rel))||p.blocked.has(pathKey(i.rel)));
      const keys=new Set(out.map(i=>pathKey(i.rel)));
      for(const item of p.visible.values()){
        if(keys.has(pathKey(item.path)))throw Error('review');
        out.push({rel:item.path,name:item.path.split('/').at(-1)!,isDir:false});keys.add(pathKey(item.path));
        const parts=item.path.split('/');
        for(let i=1;i<parts.length;i++){const rel=parts.slice(0,i).join('/');if(!keys.has(pathKey(rel))){out.push({rel,name:parts[i-1],isDir:true});keys.add(pathKey(rel))}}
      }
      return out;
    });
  }
  private async rawRead(rel:string):Promise<string>{
    const data=await this.puter.fs.read(this.fullPath(rel));
    return typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await data.arrayBuffer());
  }
  async readEntry(rel:string){
    if(this.mock){const raw=await this.rawRead(rel);return {text:raw,raw,stat:await this.puter.fs.stat(this.fullPath(rel))}}
    return this.ledger(async(_l,g,p,io)=>{
      const logical=p.visible.get(pathKey(rel));
      if(logical){check(logical.path===rel);const v=g.versions.get(logical.head)!;return {text:logical.text.replace(/^\uFEFF/,''),raw:logical.text,stat:{...await this.puter.fs.stat(this.fullPath(v.origin)),name:rel.split('/').at(-1)!,size:new TextEncoder().encode(logical.text).length}}}
      check(!p.reserved.has(pathKey(rel))||p.blocked.has(pathKey(rel)));
      const raw=await this.rawRead(rel);await io.guard();return {text:raw.replace(/^\uFEFF/,''),raw,stat:await this.puter.fs.stat(this.fullPath(rel))};
    });
  }
  async read(rel:string){return (await this.readEntry(rel)).text}
  async stat(rel:string){return (await this.readEntry(rel)).stat}
  async write(rel:string,text:string,expected?:string):Promise<PuterFSItem&{raw?:string}>{
    if(this.mock)return {...await this.puter.fs.write(this.fullPath(rel),text),raw:text};
    check(typeof expected==='string');
    return this.ledger(async(l,g,p,io)=>{
      const v=p.visible.get(pathKey(rel));
      if(v){
        if(v.path!==rel||(v.text!==expected&&v.text!==text))throw conflict();
        if(v.text!==text)await l.change(v.note,v.head,'edit',rel,text,g.manifest);
        const latest=await l.scan(),next=await project(latest,io);check(next.visible.get(pathKey(rel))?.text===text);
        const origin=latest.versions.get(v.head)!.origin;return {...await this.puter.fs.stat(this.fullPath(origin)),raw:text};
      }
      if(p.reserved.has(pathKey(rel)))throw conflict();
      const observed=await io.original(rel);if(observed!==expected&&observed!==text)throw conflict();
      if(observed!==text)await publisher(this.puter,io.guard,this.controller.signal)({path:rel,operation:crypto.randomUUID().replaceAll('-',''),text,base:await digest(expected),expected:await digest(text)},async()=>{
        const live=await l.scan(),view=await project(live,io);return !view.reserved.has(pathKey(rel))&&await io.original(rel)===expected;
      });
      check(await io.original(rel)===text);
      return {...await this.puter.fs.stat(this.fullPath(rel)),raw:text};
    });
  }
  async create(rel:string,content=''):Promise<PuterFSItem>{
    if(this.mock)return this.puter.fs.write(this.fullPath(rel),content,{overwrite:false});
    return this.ledger(async(l,_g,p,io)=>{
      if(p.reserved.has(pathKey(rel)))throw {code:'item_with_same_name_exists'};
      check(await io.original(rel)===null);
      const item=await this.puter.fs.write(this.fullPath(rel),content,{overwrite:false,dedupeName:false,createMissingParents:false} as any);
      check(await io.original(rel)===content);
      const latest=await l.scan();await l.register(rel,await digest(content),latest.manifest);
      return item;
    });
  }
  async mkdir(rel:string){await this.guard();const item=await this.puter.fs.mkdir(this.fullPath(rel));await this.guard();return item}
  // A standalone cloud listing/read is not a shared-version proof. The same
  // site's explicitly enabled device library can supply an actual previously
  // verified common version, while remaining locked against concurrent local edits.
  private async withCommonDeviceBase(rel:string,expected:string,apply:()=>Promise<void>){
    check(this.owner&&navigator.locks&&navigator.storage?.getDirectory);
    validate(rel);
    const account=await digest([APP,this.owner,'notes/'].join('\n'));
    const raw=localStorage.getItem('sl-new-notes-v1');check(raw);
    const previous=JSON.parse(raw);
    check(typeof previous.scope==='string'&&previous.scope.split('|')[1]===account);
    const {deviceBinding}=await import('./note-sync/device-sync');
    const {LocalVault}=await import('./local-vault');
    const {webMutations}=await import('./note-sync/web-mutations');
    const binding=await deviceBinding();
    try{
      await navigator.locks.request('sl-device-sync-binding',()=>navigator.locks.request('sl-note-local-write',async()=>{
        const state=await binding.state();
        check(state.service==='puter'&&state.account===account&&state.vault&&
          previous.scope===[state.generation,state.account,state.vault].join('|'));
        const proveConfig=()=>{
          const config=JSON.parse(localStorage.getItem('sl-new-notes-v1')??'null');
          check(config?.id===previous.id&&config.scope===previous.scope&&config.twoWay===true&&config.receiveEdits===true&&
            Array.isArray(config.bases)&&config.bases.filter((v:unknown)=>Array.isArray(v)&&v[0]===rel).length===1&&
            config.bases.some((v:unknown)=>Array.isArray(v)&&v[0]===rel&&v[1]===expected)&&
            Array.isArray(config.seen)&&config.seen.includes(pathKey(rel))&&
            !(config.staged??[]).some((v:unknown)=>Array.isArray(v)&&v[0]===rel));
          return config;
        };
        const config=proveConfig();
        const events=await webMutations({generation:state.generation,account,vault:state.vault});
        check(!events.some(e=>!(config.appliedIntents??[]).includes(e.id)&&(e.path===rel||e.target===rel)));
        const root=await navigator.storage.getDirectory();
        const dir=await root.getDirectoryHandle('superlight-local-notes-v1');
        const local=new LocalVault(dir,false);
        check(await digest((await local.readEntry(rel)).raw)===expected);
        const current=await binding.state();
        check(current.service==='puter'&&current.generation===state.generation&&current.account===account&&current.vault===state.vault);
        proveConfig();await this.guard();
        await apply();
      }));
    }finally{binding.close()}
  }
  private async mutate(rel:string,kind:'rename'|'delete',target:string|null){
    await this.ledger(async(l,_g,p,io)=>{
      // Direct cloud folders lack an atomic recursive manifest contract;
      // do not physically delete or rename them, nor apply a partial batch.
      check(/\.md$/i.test(rel));
      validate(rel);if(target)validate(target);
      const v=p.visible.get(pathKey(rel));
      let expected:string;
      if(v){
        check(v.path===rel);expected=v.hash;
        await l.explicit({id:crypto.randomUUID().replaceAll('-',''),kind,path:rel,target,expected},false);
      }else{
        check(!p.reserved.has(pathKey(rel)));
        const original=await io.original(rel);check(original!==null);expected=await digest(original);
        let attempted=false;
        try{await this.withCommonDeviceBase(rel,expected,async()=>{
          // Check the current original again inside the explicitly bound local lock.
          check(await io.original(rel)===original);
          await l.explicit({id:crypto.randomUUID().replaceAll('-',''),kind,path:rel,target,expected},true);
        })}catch(error){
          if(!attempted&&(error instanceof InvalidRevision||error instanceof DOMException&&error.name==='NotFoundError'))throw Error(t('sharedVersionRequired'));
          throw error;
        }
      }
      const g=await l.scan(),next=await project(g,io);
      check(!next.blocked.has(pathKey(rel))&&!next.visible.has(pathKey(rel))&&(!target||next.visible.get(pathKey(target))?.hash===expected));
    });
  }
  async delete(rel:string):Promise<void>{
    if(this.mock){await this.puter.fs.delete(this.fullPath(rel));return}
    await this.mutate(rel,'delete',null);
  }
  async rename(rel:string,newName:string):Promise<{rel:string;item:PuterFSItem}>{
    const dir=rel.includes('/')?rel.slice(0,rel.lastIndexOf('/')+1):'',target=dir+newName;
    if(this.mock)return {rel:target,item:await this.puter.fs.rename(this.fullPath(rel),newName)};
    await this.mutate(rel,'rename',target);
    return {rel:target,item:await this.stat(target)};
  }
  private fullPath(rel:string){return VAULT_DIR+'/'+rel}
  private relativePath(item:PuterFSItem):string|null{
    const path=item.path??'',idx=path.indexOf(this.marker);
    if(idx>=0)return path.slice(idx+this.marker.length);
    return path.startsWith(VAULT_DIR+'/')?path.slice(VAULT_DIR.length+1):null;
  }
}

export type NoteStore = Pick<Vault,'list'|'read'|'stat'|'create'|'mkdir'|'rename'|'delete'> & {
 readonly local?:boolean
 readonly external?:boolean
 close?():void
 readEntry?(rel:string):Promise<{text:string;stat:PuterFSItem;raw:string}>
 write(rel:string,text:string,expected?:string):Promise<PuterFSItem & {raw?:string}>
}
