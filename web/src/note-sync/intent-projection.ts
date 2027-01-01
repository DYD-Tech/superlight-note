import {check,digest} from '../puter-sync/revisions.ts';
import {review,type Graph,type LedgerIO} from './intent-ledger.ts';

export const pathKey=(path:string)=>path.normalize('NFC').toLowerCase();
// A projection may hide a retained physical original only after verifying its
// exact bytes and graph, and checking no independent physical name is shadowed.
// Unknown external changes and divergent tips block; they never look like deletion.
export async function project(g:Graph,io:LedgerIO){
  const reserved=new Set<string>(),blocked=new Set<string>(),visible=new Map<string,{path:string;note:string;head:string;text:string;hash:string}>();
  const operations:{origin:string;path:string;hash:string|null;originalHash:string;record:string;kind:string;history:[string,string][]}[]=[];
  for(const row of review(g)){
    const tip=row.tips[0],all=g.notes.get(row.note)!;
    check(tip&&all.length);
    for(const v of all)reserved.add(pathKey(v.path));
    let invalid=row.conflict||!row.tips.every(v=>v.origin===tip.origin&&v.originHash===tip.originHash&&v.path===tip.path&&v.hash===tip.hash);
    const raw=await io.original(tip.origin);
    invalid ||= raw===null||await digest(raw)!==tip.originHash;
    for(const v of all)if(v.path!==tip.origin&&await io.original(v.path)!==null)invalid=true;
    if(invalid){for(const v of all)blocked.add(pathKey(v.path));continue}
    if(tip.text!==null){
      const key=pathKey(tip.path);check(!visible.has(key)&&tip.hash);
      visible.set(key,{path:tip.path,note:tip.note,head:tip.id,text:tip.text,hash:tip.hash});
    }
    operations.push({origin:tip.origin,path:tip.path,hash:tip.hash,originalHash:tip.originHash,record:tip.id,kind:tip.kind,history:all.filter(v=>v.hash!==null).map(v=>[v.path,v.hash!])});
  }
  await io.guard();
  return {reserved,blocked,visible,operations};
}
