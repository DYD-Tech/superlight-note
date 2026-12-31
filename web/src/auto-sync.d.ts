type Pairs=[string,string][]
export type Config = { id:string; scope:string; seen:string[]; review?:boolean; bases?:Pairs; staged?:Pairs; receiveEdits?:boolean; twoWay?:boolean }
type Item = {path:string;direction:'send'|'receive'|'stage'|'push'|'pull'|'match';expected:string;base?:string}
type Plan={items:Item[];common:string[];more:boolean;review:boolean}
type Result={paths:string[];more:boolean;review:boolean;bases?:Pairs;staged?:Pairs}
declare global {
  interface Window {
    slNoteAuto:{
      read():Config|null
      enable(scope:string,paths:string[],matches?:[string,string,string][],receiveEdits?:boolean,twoWay?:boolean):void
      recordTransfers(config:Config,items:Pick<Item,"path"|"expected">[]):void
      disable():void
      plan(config:Config,rows:[string,string,string][],allowPull?:boolean):Plan
      complete(config:Config,plan:Plan):Result
      start(ready:()=>boolean,work:(config:Config,signal:AbortSignal,valid:()=>boolean)=>
        Promise<Result|undefined>):{edit():void;stop():void;wake():void;run():Promise<Result|undefined>}
    }
  }
}
