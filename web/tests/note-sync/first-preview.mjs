import assert from 'node:assert/strict';
import { inspection, APP } from '../../src/puter-sync/preview.ts';
import { compareFirst } from '../../src/note-sync/first-preview.ts';

const cloud = new Map([['空.md',''],['changed.md','old'],['cloud.md','cloud'],['raw.md','\ufeffA\r\n']]);
const local = [new File([''],'空.md'),new File(['new'],'changed.md'),new File(['a'],'local.md'),new File(['A\n'],'raw.md')];
let user='alice', flip=false, missing=false;
const sdk = {
  appID: APP,
  auth: {isSignedIn:()=>true,getUser:async()=>({uuid:user})},
  fs: {
    async readdir({path}) {
      assert.equal(path,'notes');
      if(missing) throw {code:'not_found'};
      return [...cloud.keys()].map(name=>({name}));
    },
    async read(path) {
      if(flip) user='another';
      return new Blob([cloud.get(path.slice(6))]);
    }
  }
};
const inspect = (signal=new AbortController().signal)=>inspection(sdk,signal,()=>{}).firstPreview(local);
const rows=await inspect();
assert.ok(rows.every(r=>!('text' in r)));
assert.deepEqual(compareFirst(rows,true),{review:[],conflict:['changed.md','raw.md'],upload:['local.md'],download:['cloud.md'],same:['空.md'],cloud:[]});
assert.deepEqual(compareFirst(rows,false).cloud,['cloud.md']);
assert.equal(compareFirst([...rows,{...rows[2],path:'CLOUD.md'}],true).review.length,2);
await assert.rejects(inspect(AbortSignal.abort()),{name:'AbortError'});
missing=true;
await assert.rejects(inspect(),{code:'not_found'});
missing=false;
flip=true;
await assert.rejects(inspect(),/identity/);
console.log('PASS first sync: byte identity, conflicts, partial selection, collisions, cancellation, missing root, account change');
