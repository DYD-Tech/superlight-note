// Lossless immutable archive for previously verified JSON records. Individual
// records may disappear physically only through a backend that exposes the same
// logical list/get from its atomically published archive index.
import {check,digest,validId} from '../puter-sync/revisions.ts';
const bytes=(s:string)=>new TextEncoder().encode(s).length;
const sha=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export type ArchivedRecord={id:string;hash:string};
export type ArchivePlan={v:1;scope:string;operation:string;manifest:string;roster:string;archive:string;archiveHash:string;items:ArchivedRecord[];oldBytes:number;newBytes:number};
export interface ArchiveBackend {
  proof:'atomic-manifest-roster-archive-delete-v1';
  roster(scope:string):Promise<{complete:boolean;token:string;devices:string[]}>;
  // Durable immutable create/readback even if an action is later rejected.
  createArchive(id:string,raw:string):Promise<void>;
  readArchive(id:string):Promise<string|null>;
  // Atomically publish virtual IDs, check the immutable archive hash and every
  // source record hash, manifest and roster, delete only those physical copies,
  // and persist a receipt. list()/get() must continue to expose all logical IDs.
  commitArchive(plan:ArchivePlan):Promise<'verified'|'rejected'>;
  archiveReceipt(operation:string):Promise<'verified'|'rejected'|'unknown'>;
  // Stable physical state; an already archived ID cannot be reclaimed again.
  physicalRecords():Promise<string[]>;
}
async function gzip(raw:string){
  const blob=new Blob([raw]),data=new Uint8Array(await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let s='';for(let i=0;i<data.length;i+=8192)s+=String.fromCharCode(...data.subarray(i,i+8192));
  return btoa(s);
}
async function gunzip(s:string){
  const stream=new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader=stream.getReader(),chunks:ArrayBuffer[]=[];let n=0;
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>64*1024*1024){await reader.cancel();throw Error('archive too large')}chunks.push(value.slice().buffer)}
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await new Blob(chunks).arrayBuffer());
}
export async function packArchive(scope:string,records:Map<string,string>){
  check(sha(scope)&&records.size>0&&records.size<=5000);
  const rows=[...records].sort(([a],[b])=>a.localeCompare(b)),items:ArchivedRecord[]=[];
  for(const [id,raw] of rows){check(validId(id));items.push({id,hash:await digest(raw)})}
  const oldBytes=rows.reduce((n,[,s])=>n+bytes(s),0);
  check(oldBytes<=32*1024*1024);
  const payload=await gzip(JSON.stringify(rows));
  const record={v:1,scope,items,payload};
  const raw=JSON.stringify(record),archiveHash=await digest(raw);
  const restored=await unpackArchive(raw,scope,archiveHash);
  check(rows.every(([id,s])=>restored.get(id)===s)&&restored.size===rows.length);
  return {raw,archiveHash,items,oldBytes,newBytes:bytes(raw)};
}
export async function unpackArchive(raw:string,scope:string,expected:string){
  check(sha(expected)&&await digest(raw)===expected&&bytes(raw)<=64*1024*1024);
  const a=JSON.parse(raw);
  check(a.v===1&&a.scope===scope&&Array.isArray(a.items)&&a.items.length<=5000&&typeof a.payload==='string');
  const rows=JSON.parse(await gunzip(a.payload));
  check(Array.isArray(rows)&&rows.length===a.items.length);
  const out=new Map<string,string>();
  for(let i=0;i<rows.length;i++){
    const r=rows[i],item=a.items[i];check(Array.isArray(r)&&r.length===2&&validId(r[0])&&typeof r[1]==='string'&&!out.has(r[0])&&item.id===r[0]&&sha(item.hash)&&await digest(r[1])===item.hash);out.set(r[0],r[1]);
  }
  return out;
}
