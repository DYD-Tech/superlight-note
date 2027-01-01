type Pairs=[string,string][]
export type Config = { id:string; scope:string; seen:string[]; review?:boolean; bases?:Pairs; staged?:Pairs; receiveEdits?:boolean; twoWay?:boolean;appliedIntents?:string[];freshPaths?:string[] }
type Item = {path:string;direction:'send'|'receive'|'stage'|'push'|'pull'|'match';expected:string;base?:string}
type Plan={items:Item[];common:string[];more:boolean;review:boolean}
type Result={paths:string[];more:boolean;review:boolean;bases?:Pairs;staged?:Pairs;appliedIntents?:string[];freshPaths?:string[]}
export type NativeIntent={id:string;kind:'rename'|'delete';path:string;target:string|null;expected:string;account:string;generation:number;vault:string}
export type LogicalAction={record:string;path:string;target:string|null;base:string;expected:string|null}
export type LogicalPlan={intents:(NativeIntent&{base:string;register:boolean})[];logical:LogicalAction[];held:Set<string>;skipped:{id:string;path:string}[];review:boolean;more:boolean}
declare global {
  interface Window {
    slNoteAuto:{
      read():Config|null
      enable(scope:string,paths:string[],matches?:[string,string,string][],receiveEdits?:boolean,twoWay?:boolean):void
      recordTransfers(config:Config,items:Pick<Item,"path"|"expected">[]):void
      disable():void
      plan(config:Config,rows:[string,string,string][],allowPull?:boolean):Plan
      complete(config:Config,plan:Plan):Result
      logicalPlan(config:Config,rows:[string,string,string][],events:NativeIntent[],metadata:unknown):LogicalPlan
      completeLogical(config:Config,plan:LogicalPlan):Result
      start(ready:()=>boolean,work:(config:Config,signal:AbortSignal,valid:()=>boolean)=>
        Promise<Result|undefined>,options?:{once?:boolean;allowHidden?:boolean}):{edit():void;stop():void;wake():void;run():Promise<Result|undefined>}
    }
  }
}
