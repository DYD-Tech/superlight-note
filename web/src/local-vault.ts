import { remember } from './note-sync/local-history';
import {prepareWebMutation,commitWebMutation,type WebIntent} from './note-sync/web-mutations';
import {digest} from './puter-sync/revisions';
import { getLocale } from './i18n';
import { entryName, parentPath } from './note-name';
import type { NoteStore, VaultItem } from './vault';

export const tr = (zh: string, en: string) => (getLocale() === 'zh' ? zh : en);
type Directory = FileSystemDirectoryHandle;
type IterableDir = Directory & { values(): AsyncIterable<FileSystemHandle> };
type Picker = () => Promise<Directory>;
export function picker(): Picker | undefined {
  const w = window as Window & { showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<Directory> };
  return w.showDirectoryPicker ? () => w.showDirectoryPicker!({ mode: 'readwrite' }) : undefined;
}
const conflict = () =>
  new DOMException(
    tr('文件已在其他位置修改。请先导出当前内容。', 'File changed elsewhere. Export your edits first.'),
    'LocalConflict',
  );
const collision = () => new Error('item_with_same_name_exists');
function check(name: string) {
  if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name))
    throw new Error(tr('文件名无效', 'Invalid name'));
}
export function decode(raw: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  if (text.includes('\0')) throw new Error(tr('请选择 UTF-8 Markdown 文件', 'Choose UTF-8 Markdown files'));
  return text;
}
function encode(text: string, original: string) {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines =
    original.includes('\r\n') && !/(^|[^\r])\n/.test(original) ? text.replace(/\r?\n/g, '\r\n') : text;
  return bom + lines.replace(/^\uFEFF/, '');
}
function meta(file: File, rel: string) {
  return { name: file.name, path: rel, modified: file.lastModified, size: file.size };
}
async function rawFile(file: File) {
  return decode(new Uint8Array(await file.arrayBuffer()));
}
async function absent(dir: Directory, name: string) {
  check(name);
  try {
    await dir.getFileHandle(name);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return;
    if (!(e instanceof DOMException && e.name === 'TypeMismatchError')) throw e;
  }
  throw collision();
}
export class LocalVault implements NoteStore {
  readonly local = true;
  constructor(
    readonly root: Directory,
    readonly external: boolean,
  ) {}
  static async device() {
    if (!navigator.storage?.getDirectory)
      throw new Error(
        tr(
          '此浏览器不支持站点文件存储。请使用安全连接。',
          'Site storage is unavailable. Use a secure connection.',
        ),
      );
    const fs = await navigator.storage.getDirectory();
    return new LocalVault(
      await fs.getDirectoryHandle('superlight-local-notes-v1', { create: true }),
      false,
    );
  }
  private async parent(rel: string) {
    const parts = rel.split('/');
    parts.forEach(check);
    let d = this.root;
    for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part);
    return d;
  }
  private async file(rel: string) {
    if (!/\.md$/i.test(rel)) throw new Error('Markdown only');
    return (await this.parent(rel)).getFileHandle(entryName(rel));
  }
  async list() {
    const out: VaultItem[] = [];
    async function walk(dir: Directory, prefix: string) {
      for await (const child of (dir as IterableDir).values()) {
        const name = child.name,
          isDir = child.kind === 'directory';
        if (name.startsWith('.') && isDir) continue;
        if (!isDir && !/\.md$/i.test(name)) continue;
        const rel = prefix + name;
        out.push({ rel, name, isDir });
        if (isDir) await walk(child as Directory, rel + '/');
      }
    }
    await walk(this.root, '');
    return out;
  }
  async readEntry(rel: string) {
    const file = await (await this.file(rel)).getFile();
    const raw = await rawFile(file);
    return { text: raw.replace(/^\uFEFF/, ''), stat: meta(file, rel), raw };
  }
  async read(rel: string) {
    return (await this.readEntry(rel)).text;
  }
  async stat(rel: string) {
    return meta(await (await this.file(rel)).getFile(), rel);
  }
  private lock<T>(work: () => Promise<T>) {
    return navigator.locks ? navigator.locks.request('sl-note-local-write', work) : work();
  }
  private async commit(rel: string, handle: FileSystemFileHandle, raw: string, expected: string | null, active?:()=>boolean) {
    const stream = await handle.createWritable({ mode: 'exclusive' } as FileSystemCreateWritableOptions);
    try {
      const verify = async () => {
        const f = await handle.getFile();
        if (expected === null ? f.size !== 0 : (await rawFile(f)) !== expected) throw conflict();
      };
      await verify();
      await stream.write(raw);
      await verify();
      if(active&&!active())throw conflict();
      await stream.close();
    } catch (e) {
      await stream.abort().catch(() => {});
      throw e;
    }
    const file = await handle.getFile();
    if ((await rawFile(file)) !== raw) throw conflict();
    if(!active&&!this.external && typeof window!=='undefined') window.dispatchEvent(new Event('sl-device-saved'));
    return { ...meta(file, rel), raw };
  }
  applyRemote(rel:string,expected:string,raw:string,active:()=>boolean){
    return this.lock(async()=>{
      if(this.external||!active()||!/[.]md$/i.test(rel)||raw.includes('\0'))throw conflict();
      const handle=await this.file(rel);
      if(await rawFile(await handle.getFile())!==expected)throw conflict();
      await remember(rel,'previous',expected);
      return this.commit(rel,handle,raw,expected,active);
    });
  }
  applyLogical(op:{path:string;target:string|null;base:string},active:()=>boolean){
    return this.lock(async()=>{
      if(this.external||!active())throw conflict();
      let src:FileSystemFileHandle|undefined;
      try{src=await this.file(op.path)}catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))throw e}
      if(!src){
        if(op.target&&await digest((await this.readEntry(op.target)).raw)!==op.base)throw conflict();
        return;
      }
      const raw=await rawFile(await src.getFile());
      if(await digest(raw)!==op.base||!active())throw conflict();
      if(op.target){
        const parts=op.target.split('/');parts.forEach(check);let parent=this.root;
        for(const part of parts.slice(0,-1))parent=await parent.getDirectoryHandle(part,{create:true});
        await absent(parent,entryName(op.target));
        const move=(src as FileSystemFileHandle&{move?:(dir:Directory,name:string)=>Promise<void>}).move;
        if(!move)throw conflict();
        await remember(op.path,'rename',raw,op.target);
        if(!active()||await rawFile(await src.getFile())!==raw)throw conflict();
        await move.call(src,parent,entryName(op.target));if(await digest((await this.readEntry(op.target)).raw)!==op.base)throw conflict();
      }else{
        await remember(op.path,'delete',raw);if(!active()||await rawFile(await src.getFile())!==raw)throw conflict();
        await (await this.parent(op.path)).removeEntry(entryName(op.path),{recursive:false});
      }
      if(!active())throw conflict();
    })
  }
  write(rel: string, text: string, expected?: string) {
    return this.lock(async () => {
      if (expected === undefined) throw conflict();
      const raw = encode(text, expected);
      if (this.external) return this.commit(rel, await this.file(rel), raw, expected);
      try {
        const h = await this.file(rel);
        if ((await rawFile(await h.getFile())) !== expected) throw conflict();
        if (expected !== raw) await remember(rel, 'previous', expected);
        return await this.commit(rel, h, raw, expected);
      } catch (e) {
        if (e instanceof DOMException && ['NotFoundError','LocalConflict'].includes(e.name)) {
          await remember(rel, 'conflict', raw);
          throw conflict();
        }
        throw e;
      }
    });
  }
  create(rel: string, text = '') {
    return this.lock(async () => {
      const d = await this.parent(rel),
        name = entryName(rel);
      if (!/\.md$/i.test(name)) throw new Error('Markdown only');
      await absent(d, name);
      const handle = await d.getFileHandle(name, { create: true });
      return this.commit(rel, handle, text, null);
    });
  }
  // Confirmed sync downloads only: create missing parent directories in this
  // site's private root, then create the file without replacing any existing entry.
  createNested(rel:string,text:string) {
    return this.lock(async()=>{
      if(this.external||!/\.md$/i.test(rel))throw Error('Site Markdown only');
      const parts=rel.split('/');parts.forEach(check);
      let d=this.root;
      for(const part of parts.slice(0,-1)){
        if(part.startsWith('.'))throw Error('Hidden folder');
        d=await d.getDirectoryHandle(part,{create:true});
      }
      const name=entryName(rel);await absent(d,name);
      return this.commit(rel,await d.getFileHandle(name,{create:true}),text,null);
    });
  }
  mkdir(rel: string) {
    return this.lock(async () => {
      const d = await this.parent(rel),
        name = entryName(rel);
      if (name.startsWith('.'))
        throw new Error(tr('不能创建隐藏文件夹', 'Hidden folders are not supported'));
      await absent(d, name);
      await d.getDirectoryHandle(name, { create: true });
      return { name, path: rel, isDir: true };
    });
  }
  delete(rel: string) {
    return this.lock(async () => {
      const d = await this.parent(rel);
      let mutation:WebIntent|null=null;
      if (!this.external && /\.md$/i.test(rel)) {
        // A directory can also have a .md suffix; it is never recursively removed.
        let file: FileSystemFileHandle | undefined;
        try { file = await d.getFileHandle(entryName(rel)); }
        catch (e) { if (!(e instanceof DOMException && e.name === 'TypeMismatchError')) throw e; }
        if(file){const raw=await rawFile(await file.getFile());const history=await remember(rel,'delete',raw);mutation=await prepareWebMutation('delete',rel,null,raw,history)}
      }
      // Never recursively delete files outside the visible Markdown tree.
      try {
        await d.removeEntry(entryName(rel), { recursive: false });
        if(mutation){await absent(d,entryName(rel));await commitWebMutation(mutation)}
        if(typeof window!=='undefined')window.dispatchEvent(new Event('sl-device-saved'));
      } catch (e) {
        if (e instanceof DOMException && e.name === 'InvalidModificationError')
          throw new Error(tr('只能删除空文件夹', 'Only empty folders can be deleted'));
        throw e;
      }
    });
  }
  rename(rel: string, name: string) {
    return this.lock(async () => {
      const d = await this.parent(rel);
      await absent(d, name);
      const next = [parentPath(rel), name].filter(Boolean).join('/');
      let h: FileSystemHandle;
      try {
        h = await d.getFileHandle(entryName(rel));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'TypeMismatchError')) throw e;
        h = await d.getDirectoryHandle(entryName(rel));
      }
      const move = (h as FileSystemHandle & { move?: (name: string) => Promise<void> }).move;
      if (!move || this.external)
        throw new Error(
          tr('请在系统文件管理器中重命名，再刷新列表。', 'Rename in your file manager, then refresh.'),
        );
      let mutation:WebIntent|null=null;
      if(h.kind==='file'&&/\.md$/i.test(rel)){
        const raw=await rawFile(await (h as FileSystemFileHandle).getFile()),history=await remember(rel,'rename',raw,next);
        mutation=await prepareWebMutation('rename',rel,next,raw,history);
      }
      await move.call(h,name);
      if(mutation){await absent(d,entryName(rel));if(await digest((await this.readEntry(next)).raw)!==mutation.expected)throw conflict();await commitWebMutation(mutation)}
      if(typeof window!=='undefined') window.dispatchEvent(new Event('sl-device-saved'));
      return {
        rel: next,
        item: h.kind === 'file' ? await this.stat(next) : { name, path: next, isDir: true },
      };
    });
  }
}
