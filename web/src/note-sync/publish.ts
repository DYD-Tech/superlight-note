import type {Puter} from '../puter'
import {check,digest,validId} from '../puter-sync/revisions.ts'
import {validate} from './puter-lab.ts'

export type Edit={path:string;operation:string;text:string;base:string;expected:string}
export type Publish=(edit:Edit,latest:()=>Promise<boolean>)=>Promise<void>

// Only for explicit two-way consent. A DAV lock fences cooperating clients,
// not a third-party SDK write. Never downgrade to an unlocked replacement.
export function publisher(sdk:Puter, verify:()=>Promise<void>, signal:AbortSignal):Publish {
  const fs=sdk.fs
  const session=()=> (sdk as Puter & {authToken?:string}).authToken
  const token=session()
  async function guard(){
    signal.throwIfAborted()
    await verify()
    signal.throwIfAborted()
    check(token && sdk.fs===fs && session()===token)
  }
  return async ({path,base,expected,text,operation},latest)=>{
    validate(path)
    check(validId(operation)&&base!==expected&&await digest(text)===expected&&!text.includes('\0'))
    const name='notes/'+path
    async function stat(){
      await guard()
      const item=await fs.stat(name) as Awaited<ReturnType<typeof fs.stat>> & {
        uid?:string;is_shortcut?:boolean;is_symlink?:boolean;is_shared?:boolean
      }
      check(item.uid && !item.is_shortcut && !item.is_symlink && !item.is_shared &&
        item.path.startsWith('/') && item.path.endsWith('/'+name) &&
        item.path.slice(1).split('/').every(p=>p&&p!=='.'&&p!=='..'&&!p.includes('\\')))
      return item
    }
    const file=await stat()
    const url='https://dav.puter.com'+file.path.split('/').map(encodeURIComponent).join('/')
    async function dav(method:string,headers:Record<string,string>={},body?:string){
      if(method!=='UNLOCK')await guard()
      const timeout=AbortSignal.timeout(15000)
      return fetch(url,{method,body,headers:{Authorization:'Basic '+btoa('-token:'+token),...headers},
        credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        signal:method==='UNLOCK'?timeout:AbortSignal.any([timeout,signal])})
    }
    async function observe(){
      const r=await dav('GET')
      const etag=r.headers.get('ETag')
      check(r.status===200&&etag&&/^"[^"\r\n]+"$/.test(etag))
      const bytes=await r.arrayBuffer()
      check(bytes.byteLength<=20*1024*1024)
      const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
      const live=await stat()
      check(live.uid===file.uid&&live.path===file.path)
      return {raw,etag,sha:await digest(raw)}
    }
    const before=await observe()
    check(before.sha===base&&await latest())
    const version=await digest(JSON.stringify([path,file.uid,before.etag,base]))
    async function reserve(suffix:string,value:string,reusable=false){
      const dest='sync/managed-v1/'+suffix
      const options={overwrite:false,dedupeName:false,createMissingParents:true}
      await guard()
      try{
        const saved=await fs.write(dest,value,options)
        check(saved.path===dest||saved.path.endsWith('/'+dest))
      }catch(error){
        // Reuse only an explicitly eligible, byte-identical immutable record.
        // The dispatch reservation is NEVER reusable: an attempted PUT may have
        // committed even when it returns no acknowledgement.
        if(!reusable||!['conflict','item_with_same_name_exists','409'].includes(String((error as {code?:string})?.code)))throw error
      }
      await guard()
      const v=await fs.read(dest)
      check((typeof v==='string'?v:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await v.arrayBuffer()))===value)
    }
    const start=performance.now()
    const lock=await dav('LOCK',{Depth:'0',Timeout:'Second-60','Content-Type':'application/xml'},
      '<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockinfo>')
    const key=lock.headers.get('Lock-Token')
    check(key&&/^<[^<>\s]+>$/.test(key))
    try{
      check(lock.status===200)
      const current=await observe()
      check(current.etag===before.etag&&current.raw===before.raw)
      await reserve(operation+'.md',before.raw,true)
      // Version 1 recorded only an intent, so its existence cannot prove that
      // a PUT was not attempted. It must not be reused by this new protocol.
      // Version 2 requires a separate exclusive, non-reusable dispatch record
      // before every PUT. A matching v2 intent may therefore resume only if
      // that dispatch reservation can still be exclusively created.
      const intent=JSON.stringify([2,path,file.uid,before.etag,base,expected,operation])
      await reserve(version+'.intent',intent,true)
      const final=await observe()
      check(final.etag===before.etag&&final.raw===before.raw&&await latest()&&performance.now()-start<40000)
      check(globalThis.navigator?.onLine!==false)
      await reserve(version+'.dispatch',intent)
      // The additional storage request must not widen the unchecked window.
      const armed=await observe()
      check(armed.etag===before.etag&&armed.raw===before.raw&&await latest()&&performance.now()-start<40000)
      try{
        const result=await dav('PUT',{If:'('+key+')','Content-Type':'text/plain; charset=utf-8'},text)
        check(result.ok)
      }catch{
        // A lost acknowledgement permits a read-back, never a second PUT.
        signal.throwIfAborted()
      }
      const after=await observe()
      check(after.raw===text&&after.sha===expected)
    }finally{
      await dav('UNLOCK',{'Lock-Token':key}).catch(()=>{})
    }
  }
}
