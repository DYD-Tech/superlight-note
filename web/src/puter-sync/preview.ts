import { digest, heads, load, prepare, validId, type Loaded } from './revisions.ts';
import { itemIsDir, type Puter, type PuterFSItem } from '../puter.ts';

type ReadOnly = {
  auth: Pick<Puter['auth'], 'getUser' | 'isSignedIn'>;
  appID?: string;
  fs: Pick<Puter['fs'], 'readdir' | 'read'>;
};
export const APP = 'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba';
export type Row = {
  path: string;
  source: 'legacy' | 'local' | 'version';
  bytes: number;
  hash: string | null;
  issue?: 'unsupported' | 'folder' | 'encoding' | 'branches' | 'deleted' | 'unsafe' | 'large';
  text?: string;
  uploadBytes?: number;
  attachment?: 'check' | 'present' | 'unresolved';
};
const limit = 20 * 1024 * 1024;
const encoder = new TextEncoder();
const decode = (data: Uint8Array) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
export function safe(path: string) {
  return (
    path.length <= 4096 &&
    path
      .split('/')
      .every(
        (s) =>
          s &&
          s !== '.' &&
          s !== '..' &&
          !/[\\:\x00-\x1f*?"<>|]|[. ]$/.test(s) &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s),
      )
  );
}
function stop(reason: string): never {
  throw Error(reason);
}
async function row(path: string, source: Row['source'], text: string, digestOnly = false): Promise<Row> {
  const bytes = encoder.encode(text);
  if (bytes.length > limit) return { path, source, bytes: bytes.length, hash: null, issue: 'large' };
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  if (digestOnly) return { path, source, hash, bytes: bytes.length, ...(text.includes('\0') ? {issue: 'encoding' as const} : {}) };
  const result: Row = { path, source, text, hash, bytes: bytes.length };
  if (source !== 'version' && safe(path)) {
    const note = '0'.repeat(32),
      id = '1'.repeat(32);
    const plan = await prepare({ path, text, note, id, parents: [] });
    result.uploadBytes =
      bytes.length + encoder.encode(plan.record + JSON.stringify({ v: 1, note, id })).length;
    if (/!\[\[|!\[[^\]\n]*\]\(\s*(?!https?:|data:)/i.test(text)) result.attachment = 'check';
  }
  return result;
}
export function classify(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.path.normalize('NFC').toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  return rows.map((r) => {
    const same = groups.get(r.path.normalize('NFC').toLowerCase())!;
    if (!safe(r.path)) return 'unsafe';
    if (same.some((v) => v.path !== r.path)) return 'collision';
    if (r.issue) return r.issue;
    if (r.attachment) return 'attachment';
    if (same.some((v) => v.issue || v.attachment || v.hash !== r.hash)) return 'conflict';
    if (same.filter((v) => v.source === 'version').length > 1) return 'collision';
    if (same.find((v) => v.source === 'version') === r) return 'existing';
    return same.some((v) => v.source === 'version') || same[0] !== r ? 'reuse' : 'add';
  });
}
export function inspection(p: ReadOnly, signal: AbortSignal, progress: (n: number) => void) {
  let identity = '',
    spent = 0,
    requests = 0;
  function check() {
    signal.throwIfAborted();
    if (!p.auth.isSignedIn() || p.appID !== APP) stop('identity');
  }
  async function who() {
    check();
    const u = (await p.auth.getUser()) as { uuid?: string; username?: string };
    check();
    const key = u.uuid || u.username;
    if (!key || (identity && identity !== key)) stop('identity');
    identity = key;
    return { name: u.username || key, key };
  }
  async function call<T>(fn: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      check();
      if (++requests > 2000) stop('budget');
      progress(requests);
      try {
        const v = await fn();
        check();
        return v;
      } catch (e) {
        check();
        const err = e as { code?: string; status?: number; retryAfterMs?: number };
        if (err.code !== 'too_many_requests' && err.status !== 429) throw e;
        if (i >= 3) stop('rate');
        const wait = Math.max(2000 * 2 ** i, err.retryAfterMs || 0);
        if (wait > 30000) stop('rate');
        await new Promise<void>((resolve, reject) => {
          const cancel = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', cancel);
            resolve();
          }, wait);
          signal.addEventListener('abort', cancel, { once: true });
        });
      }
    }
  }
  async function list(path: string, optional = false) {
    const entries: PuterFSItem[] = [];
    const names = new Set<string>(),
      seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const options = { path, recursive: false, limit: 100, cursor };
      let result: unknown;
      try {
        result = await call(() => p.fs.readdir(options));
      } catch (e) {
        if (
          optional &&
          cursor === null &&
          ['not_found', 'subject_does_not_exist'].includes((e as { code?: string })?.code ?? '')
        )
          return [];
        throw e;
      }
      const page = result as {
        cursor?: string | null;
        items?: PuterFSItem[];
        next_cursor?: string | null;
        nextCursor?: string | null;
        hasMore?: boolean;
        has_more?: boolean;
      };
      const items: PuterFSItem[] = Array.isArray(result) ? result : (page?.items ?? stop('incomplete'));
      if (entries.length + items.length > 10000 || !Array.isArray(items)) stop('incomplete');
      for (const item of items) {
        const name = item.name;
        if (
          typeof name !== 'string' ||
          !name ||
          name.includes('/') ||
          name.includes('\\') ||
          name === '.' ||
          name === '..' ||
          names.has(name)
        )
          stop('incomplete');
        names.add(name);
        entries.push(item);
      }
      cursor = page.cursor ?? page.nextCursor ?? page.next_cursor ?? null;
      if (cursor !== null && (typeof cursor !== 'string' || !cursor || seen.has(cursor)))
        stop('incomplete');
      if (cursor) seen.add(cursor);
      if (
        !cursor &&
        (page.hasMore ||
          page.has_more ||
          (items.length >= 100 && !('cursor' in page || 'nextCursor' in page || 'next_cursor' in page)))
      )
        stop('incomplete');
    } while (cursor);
    return entries;
  }
  function account(n: number) {
    spent += n;
    if (spent > 64 * 1024 * 1024) stop('budget');
  }
  function decodeBytes(bytes: Uint8Array) {
    try {
      return decode(bytes);
    } catch {
      throw Error('encoding');
    }
  }
  async function read(path: string) {
    const data = await call(() => p.fs.read(path));
    account(typeof data === 'string' ? encoder.encode(data).length : data.size);
    return typeof data === 'string' ? data : decodeBytes(new Uint8Array(await data.arrayBuffer()));
  }
  // Short-lived hints only. Manual previews bypass this index. Every transfer
  // reopens its source and checks the approved bytes before it can commit.
  type Hint=[string,string,number];
  async function markdown(files: File[], firstSync: boolean, excluded?:ReadonlySet<string>,
    index?:{old:Map<string,Hint>;next:Map<string,Hint>}) {
    const stamp=Date.now();
    const hit=(key:string,version:string,source:Row['source'],path:string,bytes:number)=>{
      const hint=index?.old.get(key);
      if(!version||!hint||hint[0]!==version||!/^([a-f0-9]{64})$/.test(hint[1])||
          !(stamp>=hint[2]&&stamp-hint[2]<300000))return false;
      index!.next.set(key,hint);
      out.push({path,source,bytes,hash:hint[1]});
      return true;
    };
    const save=(key:string,version:string,r:Row)=>{
      if(version&&r.hash&&!r.issue)index?.next.set(key,[version,r.hash,stamp]);
      out.push(r);
    };
    if (files.length > 10000) stop('budget');
    const out: Row[] = [];
    const pending = [''];
    while (pending.length) {
      if (out.length + pending.length > 10000) stop('budget');
      const prefix = pending.pop()!;
      const items = await list(prefix ? 'notes/' + prefix.slice(0, -1) : 'notes', !prefix && !firstSync);
      if (!items.length && prefix)
        out.push({ path: prefix.slice(0, -1), source: 'legacy', issue: 'folder', hash: null, bytes: 0 });
      for (const item of items) {
        const path = prefix + item.name,
          bytes = item.size ?? 0;
        const issue = !safe(path)
          ? 'unsafe'
          : itemIsDir(item)
            ? null
            : !/[.]md$/i.test(path)
              ? 'unsupported'
              : bytes > limit
                ? 'large'
                : null;
        if (issue) {
          out.push({ path, source: 'legacy', bytes, issue, hash: null });
          continue;
        }
        if (itemIsDir(item)) {
          pending.push(path + '/');
          continue;
        }
        if(excluded?.has(path.normalize('NFC').toLowerCase())) continue;
        const meta=item as PuterFSItem & {uid?:string;etag?:string};
        const id=meta.uid??meta.id;
        const version=id&&item.size!=null&&(meta.etag||meta.modified)
          ?JSON.stringify([id,item.size,meta.etag,meta.modified]):'';
        if(hit('r/'+path,version,'legacy',path,bytes))continue;
        let text: string;
        try {
          text = await read('notes/' + path);
        } catch (e) {
          if (!(e instanceof Error) || e.message !== 'encoding') throw e;
          out.push({ path, source: 'legacy', bytes, issue: 'encoding', hash: null });
          continue;
        }
        if (item.size != null && encoder.encode(text).length !== item.size) stop('incomplete');
        save('r/'+path,version,await row(path,'legacy',text,firstSync));
      }
    }
    for (const f of files) {
      check();
      const path = f.webkitRelativePath?.split('/').slice(1).join('/') || f.name;
      if (!/\.md$/i.test(path) || f.size > limit) {
        out.push({
          path,
          source: 'local',
          bytes: f.size,
          hash: null,
          issue: f.size > limit ? 'large' : 'unsupported',
        });
        continue;
      }
      if(excluded?.has(path.normalize('NFC').toLowerCase())) continue;
      const version=f.lastModified?f.lastModified+'/'+f.size:'';
      if(hit('l/'+path,version,'local',path,f.size))continue;
      account(f.size);
      const bytes = new Uint8Array(await f.arrayBuffer());
      let text: string;
      try {
        text = decodeBytes(bytes);
      } catch {
        out.push({ path, source: 'local', bytes: f.size, issue: 'encoding', hash: null });
        continue;
      }
      save('l/'+path,version,await row(path,'local',text,firstSync));
    }
    return out;
  }
  async function firstPreview(files: File[], excluded?:ReadonlySet<string>,scope?:string) {
    const {key}=await who();
    if(!scope){
      const rows=await markdown(files,true,excluded);
      await who();check();return rows;
    }
    const {durable}=await import('../note-sync/durable');
    const db=await durable<{scope:string;entries:[string,Hint][]}>('sl-note-scan-v1').catch(()=>null);
    const slot=scope==='native'?'native':'device';
    try{
      const binding=await digest(JSON.stringify([APP,key,scope]));
      const previous=await db?.get(slot).catch(()=>undefined);
      const old=new Map<string,Hint>();
      if(previous?.scope===binding&&Array.isArray(previous.entries)){
        for(const v of previous.entries)if(Array.isArray(v)&&Array.isArray(v[1]))old.set(v[0],v[1]);
      }
      const index={old,next:new Map<string,Hint>()};
      const rows=await markdown(files,true,excluded,index);
      await who();check();
      await db?.put(slot,{scope:binding,entries:[...index.next]}).catch(()=>{});
      return rows;
    }finally{db?.close()}
  }
  async function preview(vault: string, files: File[]) {
    await who();
    const available = await vaults();
    if (vault ? !available.includes(vault) : available.length) stop('incomplete');
    const out = await markdown(files, false);
    if (vault) {
      if (!validId(vault)) stop('incomplete');
      const root = 'notes-v1/' + vault + '/docs';
      for (const folder of await list(root)) {
        const id = folder.name;
        if (!validId(id) || !itemIsDir(folder)) stop('incomplete');
        const dir = root + '/' + id;
        const items = await list(dir),
          cache = new Map<string, string>(),
          versions: Loaded[] = [];
        for (const item of items) {
          if (!/^[a-f0-9]{32}\.(json|md)$/.test(item.name) || itemIsDir(item)) stop('incomplete');
          if (item.name.endsWith('.md')) continue;
          const v = await load(
            async (name) => {
              if (!cache.has(name)) cache.set(name, await read(dir + '/' + name));
              return cache.get(name)!;
            },
            id,
            item.name.slice(0, -5),
          );
          if (v.text !== null) account(encoder.encode(v.text).length);
          versions.push(v);
        }
        if (
          !versions.length ||
          items.some((x) => x.name.endsWith('.md') && !versions.some((v) => v.id + '.md' === x.name))
        )
          stop('incomplete');
        const tips = heads(versions);
        for (const tip of tips) {
          const r: Row =
            tip.text === null
              ? { path: tip.path, hash: null, bytes: 0, source: 'version', issue: 'deleted' }
              : await row(tip.path, 'version', tip.text);
          if (tips.length > 1) r.issue = 'branches';
          out.push(r);
        }
      }
    }
    await who();
    checkAttachments(out);
    return out;
  }
  async function vaults() {
    await who();
    const dirs = await list('notes-v1', true);
    if (dirs.some((x) => !itemIsDir(x) || !validId(x.name))) stop('incomplete');
    await who();
    return dirs.map((x) => x.name);
  }
  // Explicit export only: both observed versions must still match this comparison.
  async function conflictPair(path:string, files:File[], rows:Row[]) {
    const matches=rows.filter(r=>r.path===path);
    const l=matches.find(r=>r.source==='local'), c=matches.find(r=>r.source==='legacy');
    if(!safe(path)||!path.toLowerCase().endsWith('.md')||matches.length!==2||!l?.hash||!c?.hash||l.hash===c.hash||l.issue||c.issue)stop('incomplete');
    const selected=files.filter(f=>(f.webkitRelativePath?.split('/').slice(1).join('/')||f.name)===path);
    if(selected.length!==1||selected[0].size>limit)stop('incomplete');
    await who();
    const local=decodeBytes(new Uint8Array(await selected[0].arrayBuffer()));
    const cloud=await read('notes/'+path);
    if((await row(path,'local',local,true)).hash!==l.hash||(await row(path,'legacy',cloud,true)).hash!==c.hash)stop('incomplete');
    await who(); check();
    return {local,cloud};
  }
  return { who, preview, vaults, firstPreview, conflictPair };
}
export async function manifestDigest(rows: Row[]) {
  // Stable order across locales. Compare original cloud notes only.
  const records = rows
    .filter((r) => r.source === 'legacy' && r.hash !== null)
    .map((r) => JSON.stringify([r.path, r.hash]))
    .sort();
  if (!records.length) return '';
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(records)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function checkAttachments(rows: Row[]) {
  const paths = new Set(rows.map((r) => JSON.stringify([r.source, r.path])));
  for (const r of rows) {
    if (!r.text || !r.attachment) continue;
    const text = r.text.replace(/^```[^]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
    let status: Row['attachment'];
    for (const m of text.matchAll(
      /!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))/g,
    )) {
      const raw = (m[1] ?? m[2] ?? m[3]).split(/[?#]/)[0];
      if (!raw || /^(https?:|data:|\/\/)/i.test(raw)) continue;
      const parts = raw.startsWith('/') ? [] : r.path.split('/').slice(0, -1);
      try {
        for (const segment of decodeURIComponent(raw).split('/')) {
          if (segment === '..') {
            if (!parts.length) throw Error('outside');
          } else if (segment && segment !== '.') parts.push(segment);
        }
        if (!paths.has(JSON.stringify([r.source, parts.join('/')]))) {
          status = 'unresolved';
          break;
        }
        status = 'present';
      } catch {
        status = 'unresolved';
        break;
      }
    }
    r.attachment = status;
  }
}
