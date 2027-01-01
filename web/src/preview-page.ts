import { offerImport } from './import-panel';
import './style.css';
import './preview.css';
import './note-overlays.css';
import { containDialogTab } from './dialog-focus';
import { loadPuter, type Puter } from './puter';
import { APP, inspection, manifestDigest, classify, type Row } from './puter-sync/preview';
const zh = (new URLSearchParams(location.search).get('lang') || navigator.language).startsWith('zh');
const t = (cn: string, en: string) => (zh ? cn : en);
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const button = (s: string) => $<HTMLButtonElement>(s);
const connect = button('#connect'),
  scan = button('#scan'),
  status = $('#status'),
  results = $('#results'),
  select = $<HTMLSelectElement>('select');
const route = new URLSearchParams(location.search);
const first = document.getElementById('preview')?.hasAttribute('data-first-sync') === true;
const batch=first && route.get('host')==='browser' && /^#batch-[a-f0-9-]{36}$/.test(location.hash) ? location.hash.slice(7) : '';
const device = first && route.get('host') !== 'browser' && route.get('local') === 'device';
const automatic=first && route.get('host')==='browser' && route.get('auto')==='1'
  ? /^#([a-f0-9-]{36})[.]([a-f0-9]{64})$/.exec(location.hash) : null;
const comparing = !!automatic && route.get('compare') === '1';
const hosted = first && route.get('host') === 'browser';
const manual = hosted && !batch && !automatic ? /^#([a-f0-9-]{36})(?:!([a-f0-9]{64}))?$/.exec(location.hash) : null;
const ticket = automatic?.[1] ?? manual?.[1] ?? '';
const expectedOwner = automatic?.[2] ?? manual?.[2];
// Only the Android host with a NoteDigest port can present a transparent consent surface.
const inlineConsent = manual && expectedOwner && route.get('surface') === 'inline' && window.top === window
  ? (window as any).NoteDigest : undefined;
let presented = false;
let reselect = false;
async function accountKey(app: string | undefined, uuid: string) {
  if (app !== APP || !uuid) throw Error('identity');
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode([app,uuid,'notes/'].join('\n')));
  return Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
}
function abortWorker(needsAuth = false){
  if(!automatic||window.top!==window)return;
  const w=window as any;
  (w.NoteDigest??w.chrome?.webview)?.postMessage((comparing && needsAuth ? 'note-auth-needed:' : 'note-auto-abort:')+ticket);
}
const title = first ? t('笔记同步', 'Note sync') : t('笔记迁移预览', 'Note migration preview');
document.documentElement.lang = zh ? 'zh-CN' : 'en';
document.title = $('h1').textContent = title;
$('header strong').textContent = t('极轻笔记', 'Superlight Note');
$('#intro').textContent = t(
  '先比较原有笔记和目标库。预览只读，备份核验并确认后才会迁移。',
  'Preview changes without writing. Import starts only after you verify a backup and confirm.',
);
$('#hint').textContent = t(
  '可选。预览不会上传。确认迁移后，选中的文件也会写入 Puter。选择文件夹可保留目录层级。',
  'Optional. Preview stays local. Confirming an import also uploads selected files to Puter. Choose a folder to keep its structure.',
);
$('#target span').textContent = t('目标库', 'Destination');
$('#file').textContent = t('选文件', 'Files');
$('#folder').textContent = t('选文件夹', 'Folder');
$('#folder').hidden =
  !('webkitdirectory' in $('#directory')) || /Android|iPhone|iPad/.test(navigator.userAgent);
const close = button('#close');
if (first) {
  $('#intro').textContent = t('首次同步预览 · 只比较已保存的内容，不会改动笔记或现有同步设置。','First sync preview · Compare saved files without changing notes or sync settings.');
  $('#hint').textContent = device
    ? t('比较此站点的本地笔记与 Puter 的 notes/。','Compare this site’s local notes with Puter notes/.')
    : t('选择本地 Markdown 文件进行比较。未选择时仅列出云端内容。单选文件按文件名比较。','Select Markdown files to compare, or list cloud files only. Individual files match by name.');
  if (ticket) $('#hint').textContent = t('将云端文件名和内容摘要交给本机笔记比较，不传送正文。','Compare cloud names and digests in the local notes app. No note text is sent to it.');
  if (device || ticket) { button('#file').hidden = true; button('#folder').hidden = true; }
}
close.hidden = window.parent === window && !window.opener;
close.setAttribute('aria-label', t('关闭', 'Close'));
close.onclick = () => {
  cancel();
  if (parent !== window) parent.postMessage('note-preview-close', 'https://app.superlight');
  else window.close();
};
// The native host compares the manifest. This page only requests missing consent.
$('#preview').hidden = hosted;
if (manual) {
  if ((window as any).NoteDigest || /Android/.test(navigator.userAgent)) document.documentElement.setAttribute('data-note-layout','mobile');
  const dialog = document.createElement('dialog');
  dialog.className = 'note-panel note-dialog';
  dialog.setAttribute('aria-labelledby','sync-heading');
  const body = document.createElement('div'), heading = document.createElement('div');
  body.className = 'note-dialog-body';
  heading.className = 'note-dialog-title';
  heading.id = 'sync-heading';
  heading.tabIndex = -1;
  heading.autofocus = true;
  heading.textContent = t('Puter 笔记同步','Puter note sync');
  status.className = 'note-dialog-copy status';
  body.append(heading, status);
  const actions = document.createElement('footer');
  actions.className = 'note-dialog-actions';
  connect.className = 'note-primary';
  scan.hidden = false;
  scan.textContent = t('取消','Cancel');
  actions.append(scan,connect);
  dialog.append(body,actions);
  document.body.append(dialog);
  containDialogTab(dialog);
  dialog.showModal();
  if (inlineConsent) {
    document.body.style.background = 'transparent';
    const theme = route.get('theme');
    if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) scan.click();
    };
  }
  dialog.oncancel = event => { event.preventDefault(); scan.click(); };
}
const labels = {
  attachment: t('附件待核对', 'Check attachments'),
  add: t('可新增', 'New'),
  reuse: t('可复用', 'Identical'),
  existing: t('目标已有', 'Existing'),
  conflict: t('内容冲突', 'Conflict'),
  unsafe: t('路径不兼容', 'Invalid path'),
  collision: t('名称冲突', 'Name conflict'),
  branches: t('多个版本', 'Branches'),
  deleted: t('删除记录', 'Deleted'),
  unsupported: t('暂不支持', 'Unsupported'),
  folder: t('空目录', 'Empty folder'),
  large: t('文件过大', 'Too large'),
  encoding: t('非 UTF-8 文件', 'Invalid UTF-8'),
};
const sources = {
  legacy: t('原有云端', 'Original'),
  version: t('目标库', 'Destination'),
  local: t('本地', 'Local'),
};
function render(rows: Row[], digest: string) {
  const states = classify(rows);
  const count = (k: string) => states.filter((x) => x === k).length;
  const size = rows.reduce((n, r, i) => n + (states[i] === 'add' ? (r.uploadBytes ?? r.bytes) : 0), 0);
  const summary = document.createElement('p');
  const review = rows.length - count('add') - count('reuse') - count('existing');
  summary.textContent = [
    labels.add + ' ' + count('add'),
    labels.reuse + ' ' + count('reuse'),
    labels.existing + ' ' + count('existing'),
    t('需检查 ', 'Review ') + review,
    t('预计新增空间 ', 'Estimated new storage ') + size.toLocaleString() + ' B',
  ].join(' · ');
  const info = document.createElement('p');
  info.textContent = t(
    '估算包含新增正文、版本记录和索引。无法确认云端剩余空间。',
    'Includes new text, revisions and indexes. Available storage is unknown.',
  );
  results.replaceChildren(summary, info);
  if (digest) {
    const fingerprint = document.createElement('small');
    fingerprint.id = 'cloud-digest';
    fingerprint.textContent = t('原有云端笔记校验码 ', 'Original cloud notes checksum ') + digest;
    results.append(fingerprint);
  }
  for (const [i, r] of rows.entries()) {
    const box = document.createElement('details'),
      head = document.createElement('summary'),
      tag = document.createElement('small');
    tag.textContent = sources[r.source] + ' · ' + labels[states[i]];
    if (r.attachment === 'unresolved') tag.textContent += t(' · 未找到引用文件', ' · Reference not found');
    if (r.attachment === 'present') tag.textContent += t(' · 文件存在，暂不导入', ' · Found, not imported');
    head.append(r.path, tag);
    box.append(head);
    box.ontoggle = () => {
      box.querySelector('pre')?.remove();
      if (box.open) {
        const pre = document.createElement('pre');
        pre.textContent = r.text ?? t('无可预览正文', 'No text to display');
        box.append(pre);
      }
    };
    results.append(box);
  }
}
let sdk: Puter | undefined,
  active: AbortController | undefined,
  files: File[] = [],
  owner = '';
let dispose: (() => void) | undefined;
function clear() {
  dispose?.();
  dispose = undefined;
  results.replaceChildren();
  status.textContent = '';
  status.dataset.kind = 'normal';
}
button('#clear').textContent = t('清除', 'Clear');
button('#clear').onclick = () => {
  files = [];
  selected();
};
function selected() {
  button('#clear').hidden = !files.length;
  clear();
  $('#chosen').textContent = files.length
    ? t('已选 ' + files.length + ' 项', files.length + ' selected')
    : ticket ? 'Puter · notes/' : device ? t('站点本地笔记','On this site') : t('本地笔记', 'Local notes');
}
for (const [trigger, input] of [
  ['#file', '#files'],
  ['#folder', '#directory'],
]) {
  const el = $<HTMLInputElement>(input);
  button(trigger).onclick = () => el.click();
  el.onchange = () => {
    files = Array.from(el.files ?? []);
    el.value = '';
    selected();
  };
}
select.onchange = clear;
let delivered = false;
function busy(value: boolean) {
  if (manual && value && document.activeElement === connect) document.getElementById('sync-heading')?.focus({preventScroll:true});
  for (const el of [connect, select, button('#clear'), button('#file'), button('#folder')])
    el.disabled = value;
  if (manual) {
    connect.hidden = value || delivered;
    if (value) status.textContent = t('正在检查连接…','Checking connection…');
    else if (!status.textContent) status.textContent = t('请连接 Puter 账号后继续比较笔记。','Connect your Puter account to continue comparing notes.');
    return;
  }
  scan.hidden = !value && !owner;
  scan.textContent = value ? t('取消', 'Cancel') : t('开始预览', 'Preview');
}
function cancel() {
  active?.abort();
  active = undefined;
  clear();
  busy(false);
}
function reset() {
  owner = '';
  scan.hidden = !manual;
  files = [];
  selected();
  select.replaceChildren();
  $('#options').hidden = true;
  $('#account').textContent = 'Puter';
  connect.textContent = manual ? t('连接', 'Connect') : t('连接 Puter', 'Connect Puter');
}
async function run(authorize: boolean, gesture = false) {
  clear();
  const control = new AbortController();
  active = control;
  let checkingAccount = false;
  busy(true);
  try {
    if (!sdk) {
      const loaded = await loadPuter();
      control.signal.throwIfAborted();
      sdk = loaded;
      if (!manual && !sdk.auth.isSignedIn() && !gesture) return abortWorker(true);
    }
    if (reselect && gesture) {
      await sdk.auth.signOut();
      control.signal.throwIfAborted();
      if (sdk.auth.isSignedIn()) throw Error('identity');
      reselect = false;
    }
    if (!sdk.auth.isSignedIn()) {
      if (!authorize) throw Error('identity');
      if (!gesture) {
        status.textContent = t('请连接 Puter 账号后继续比较笔记。','Connect your Puter account to continue comparing notes.');
        return;
      }
      if (manual) status.textContent = t('正在连接 Puter…','Connecting to Puter…');
      await sdk.auth.signIn();
      control.signal.throwIfAborted();
    }
    const api = inspection(sdk, control.signal, (n) => {
      if (active === control) status.textContent = t('正在读取 · ', 'Reading · ') + n;
    });
    checkingAccount = true;
    const { name, key } = await api.who();
    checkingAccount = false;
    control.signal.throwIfAborted();
    if (expectedOwner) {
      const actual = await accountKey(sdk.appID,key);
      control.signal.throwIfAborted();
      if (actual !== expectedOwner) {
        // Never retain a newly granted session for the wrong account.
        if (gesture && manual) {
          await sdk.auth.signOut();
          control.signal.throwIfAborted();
          if (sdk.auth.isSignedIn()) throw Error('identity');
        }
        reselect = sdk.auth.isSignedIn();
        reset();
        abortWorker(true);
        status.textContent=t('当前 Puter 账号与原笔记账号不同。请重新连接原账号。','Reconnect the original note account.');
        connect.textContent=t('重新连接','Reconnect');
        return;
      }
    }
    if (owner && key !== owner) throw Error('identity');
    if (automatic || manual) owner=key;
    if (authorize && !hosted) {
      const ids = first ? [] : await api.vaults();
      control.signal.throwIfAborted();
      owner = key;
      $('#account').textContent = name;
      $('#options').hidden = false;
      connect.textContent = t('刷新账户', 'Refresh');
      select.replaceChildren(...ids.map((id) => new Option(id, id)));
      if (ids.length > 1) select.prepend(new Option(t('请选择版本库', 'Select library'), ''));
      if (ids.length > 1) select.selectedIndex = 0;
      $('#target').hidden = !ids.length;
      status.textContent = first ? 'Puter · notes/' : ids.length
        ? ''
        : t('尚无版本库，将按空库预览。', 'No versioned library. Comparing against an empty library.');
    } else {
      if (first) {
        if (ticket) {
          const account = await accountKey(sdk.appID,owner);
          if (automatic && automatic[2]!==account) throw Error('identity');
          if (manual) status.textContent = t('正在读取云端笔记…','Reading cloud notes…');
          let rows = await api.firstPreview([],undefined,automatic && !comparing?'native':undefined);
          const {ledgerTransport,openLedger}=await import('./note-sync/intent-ledger');
          const {project,pathKey}=await import('./note-sync/intent-projection');
          const io=await ledgerTransport(sdk,control.signal,'live'),ledger=await openLedger(io);
          let operations:Awaited<ReturnType<typeof project>>['operations'];
          try{
            const view=await project(await ledger.scan(),io);operations=view.operations;
            if(route.get('logic')==='1'){
              rows=rows.filter(r=>!view.reserved.has(pathKey(r.path))||view.blocked.has(pathKey(r.path)));
              for(const row of rows)if(view.blocked.has(pathKey(row.path)))row.issue='branches';
              for(const v of view.visible.values())rows.push({path:v.path,hash:v.hash,bytes:new TextEncoder().encode(v.text).length,source:'legacy'});
            }else{
              for(const row of rows)if(view.reserved.has(pathKey(row.path)))row.issue='branches';
              operations=[];
            }
          }finally{ledger.close()}
          const user = await sdk.auth.getUser() as {uuid?:string};
          if (!user.uuid || user.uuid !== owner) throw Error('identity');
          type DigestPort = {postMessage:(s:string)=>void};
          const channel = window as unknown as {NoteDigest?: DigestPort,__slBridge?:DigestPort,chrome?:{webview?:DigestPort}};
          const port = window.top === window ? channel.NoteDigest ?? channel.__slBridge ?? channel.chrome?.webview : undefined;
          if (!port || rows.length > 10000) throw Error('incomplete');
          const data = encodeURIComponent(JSON.stringify([name,rows.map(r=>[r.path,r.hash,r.issue || '']),{v:1,operations}]));
          if(data.length>4000000) throw Error('budget');
          control.signal.throwIfAborted();
          port.postMessage((comparing?'note-compare-digest:':'note-digest:')+ticket+':'+account+':'+data);
          delivered = true;
          if (manual) scan.textContent = t('关闭','Close');
          status.textContent = t('已读取云端笔记。','Cloud notes read.');
          return;
        }
        const {compareFirst, deviceFiles} = await import('./note-sync/first-preview');
        const local = device ? await deviceFiles(control.signal) : files;
        control.signal.throwIfAborted();
        const keyAtScan=owner;
        let rows=await api.firstPreview(local);
        if(device){const {liveCloud}=await import('./note-sync/live-cloud');const cloud=await liveCloud(sdk,control.signal);try{rows=(await cloud.rows(rows)).rows}finally{cloud.close()}}
        const report = compareFirst(rows, device);
        control.signal.throwIfAborted();
        const labels = {
          review: t('需检查','Review'), conflict: t('同名异文','Conflicts'),
          upload: t('仅本地 · 可上传','Local only · Upload'),
          download: t('仅云端 · 可下载','Cloud only · Download'),
          same: t('内容一致','Identical'), cloud: t('云端 · 未与完整本地库比较','Cloud · Partial comparison')
        };
        for (const key of Object.keys(report) as (keyof typeof report)[]) {
          const paths = report[key];
          if (!paths.length) continue;
          const detail = document.createElement('details'), summary = document.createElement('summary');
          summary.textContent = labels[key] + ' · ' + paths.length;
          detail.append(summary);
          detail.ontoggle = () => {
            detail.querySelector('pre')?.remove();
            if (detail.open) {
              const list = document.createElement('pre');
              list.textContent = paths.join('\n');
              detail.append(list);
              if(key==='conflict'){
                list.replaceChildren();
                for(const path of paths){
                  const b=document.createElement('button');b.type='button';
                  b.textContent=t('导出两份：','Export both: ')+path;
                  b.onclick=async()=>{
                    b.disabled=true;
                    try {
                      const pair=await api.conflictPair(path,device?await deviceFiles(control.signal):local,rows);
                      const {zipSync,strToU8}=await import('fflate');
                      if(!b.isConnected||control.signal.aborted||owner!==keyAtScan) return;
                      const name=path.split('/').pop()!;
                      const blob=new Blob([zipSync({['local/'+name]:strToU8(pair.local),['cloud/'+name]:strToU8(pair.cloud)}).slice().buffer],{type:'application/zip'});
                      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='conflict-'+name+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
                      status.textContent=t('已准备两份冲突稿，原件未改动。','Both versions exported. Originals unchanged.');
                    } catch { if(b.isConnected)status.textContent=t('无法重新核对两份原稿，请重新预览。','Could not verify both versions. Preview again.'); }
                    finally{b.disabled=false}
                  };
                  list.append(b,document.createTextNode('\n'));
                }
              }
            }
          };
          results.append(detail);
        }
        status.textContent = results.childElementCount ? t('预览完成 · 未写入','Preview complete · No writes') : t('未找到笔记','No notes found');
        if(device){
          const {offerDeviceTransfers}=await import('./note-sync/device-panel');
          dispose=await offerDeviceTransfers(results,sdk,keyAtScan,rows,control.signal,t);
        }
        return;
      }
      if (select.options.length && !select.value) throw Error('choose');
      const rows = await api.preview(select.value, files);
      control.signal.throwIfAborted();
      const digest = await manifestDigest(rows);
      control.signal.throwIfAborted();
      render(rows, digest);
      dispose = offerImport(results, rows, sdk, owner, select.value, files, t, (locked) => {
        for (const el of [connect, select, button('#clear'), button('#file'), button('#folder'), scan])
          el.disabled = locked;
      });
      status.textContent = rows.length
        ? t('预览 · ' + rows.length + ' 项', 'Preview · ' + rows.length)
        : t('未找到笔记', 'No notes found');
    }
  } catch (e) {
    if (control.signal.aborted) return;
    const failure = e as { code?: string; error?: string; message?: string };
    const code = typeof e === 'string' ? e : (failure?.error ?? failure?.code ?? failure?.message);
    // A file permission or transport error must never start a sign-in flow.
    const expired = checkingAccount && ['token_invalid','invalid_token','token_expired','unauthorized'].includes(code ?? '');
    abortWorker(!!sdk && (!sdk.auth.isSignedIn() || expired));
    if (manual && expired) {
      reselect = true;
      reset();
      status.textContent = t('Puter 连接已失效，请重新连接。','Puter connection expired. Reconnect.');
      connect.textContent = t('重新连接','Reconnect');
      return;
    }
    if (code === 'identity' || !sdk?.auth.isSignedIn()) reset();
    if (manual && (!sdk || sdk.auth.isSignedIn())) connect.textContent = t('重试','Retry');
    status.dataset.kind = code === 'auth_window_closed' ? 'normal' : 'error';
    status.textContent =
      code === 'incomplete'
        ? t(
            '目录或版本记录不完整，请刷新账户后重试。',
            'Incomplete library. Refresh your account and try again.',
          )
        : code === 'encoding'
          ? t('云端版本编码无效。', 'Invalid revision encoding.')
          : code === 'storage_limit_reached'
            ? t('云端空间不足。', 'Cloud storage full.')
            : code === 'insufficient_funds'
              ? t('账户额度不足。', 'Insufficient credits.')
              : code === 'choose'
                ? t('请选择目标库', 'Select a library')
                : code === 'rate' || code === 'too_many_requests'
                  ? t('请求过多，请稍后再试。', 'Rate limited. Try again later.')
                  : code === 'identity'
                    ? t('请确认笔记账户后重新连接。', 'Check your note account and reconnect.')
                    : code === 'budget'
                      ? t('超过本次预览上限，未生成结果。', 'Preview limit exceeded. No report generated.')
                      : code === 'auth_window_closed'
                        ? t('已取消连接', 'Connection cancelled')
                        : code === 'popup_blocked'
                          ? t('请允许弹出登录窗口后重试。', 'Allow the sign-in popup and try again.')
                          : t(
                              '未能完整读取，请检查网络和账号连接后重试。',
                              'Could not complete the scan. Check your network and account connection, then retry.',
                            );
  } finally {
    if (active === control) {
      active = undefined;
      busy(false);
      // Keep the local checking card until this attempt has an actionable result.
      // Successful reads use the digest; cancelled attempts never take the surface.
      if (inlineConsent && !delivered && !presented) {
        presented = true;
        inlineConsent.postMessage('note-consent-ready:' + ticket);
      }
    }
  }
}
connect.onclick = () => void run(true, true);
scan.onclick = () => {
  if (!manual) return active ? cancel() : void run(false);
  scan.disabled = true;
  cancel();
  const w = window as any;
  if (!delivered) (w.NoteDigest ?? w.__slBridge ?? w.chrome?.webview)?.postMessage('note-cancel:'+ticket);
  status.textContent = t('已取消。','Cancelled.');
  connect.hidden = true;
  if (delivered && !w.NoteDigest && document.visibilityState === 'visible') window.close();
};
window.addEventListener('sl-puter-disconnected', () => {
  cancel();
  reset();
  connect.disabled = true;
  scan.disabled = true;
  status.textContent = t('账号已断开，请关闭此页。','Disconnected. Close this page.');
  if (manual && !delivered) {
    const w=window as any;
    (w.NoteDigest ?? w.__slBridge ?? w.chrome?.webview)?.postMessage('note-cancel:'+ticket);
  }
});
window.addEventListener('pagehide', () => {
  cancel();
  reset();
  busy(false);
});
reset();
busy(false);
if (!hosted) {
  const ledger=document.createElement('button');ledger.type='button';
  ledger.textContent=t('跨设备同步操作记录（预览）','Cross-device sync operations (preview)');
  ledger.onclick=()=>void import('./note-sync/intent-panel').then(m=>m.showIntentPanel(t));
  $('#intro').after(ledger);
}
if(device){
  const settings=document.createElement('div');
  $('#intro').after(settings);
  void import('./note-sync/device-panel').then(m=>m.mountDeviceSettings(settings,t)).catch(()=>{settings.textContent=t('本机同步设置暂不可用。','Device sync settings unavailable.')});
}
if (parent !== window) parent.postMessage('note-preview-ready', 'https://app.superlight');
if(automatic){
  void run(false)
}else if(batch){
  $('#preview').hidden = route.get('auto') === '1';
  const ctrl=new AbortController();
  active=ctrl;
  connect.hidden=true;
  $('#options').hidden=true;
  $('#intro').textContent=t('只收发本次确认的新笔记，不替换已有文件。','Only confirmed new notes will be transferred. Existing files are preserved.');
  status.textContent=t('正在同步…','Syncing…');
  const stop=document.createElement('button');
  stop.textContent=t('取消','Cancel');
  status.after(stop);
  const abort=()=>{
    ctrl.abort();
    const w=window as any;
    (w.NoteDigest??w.__slBridge??w.chrome?.webview)?.postMessage('note-rpc:'+batch+':'+JSON.stringify([0,'cancel',-1,'','']));
  };
  stop.onclick=abort;
  window.addEventListener('pagehide',abort,{once:true});
  void Promise.all([loadPuter(),import('./note-sync/host')]).then(async ([p,m])=>{
    const [done,total]=await m.transfer(p,batch,ctrl.signal);
    status.textContent=t('已核验 ','Verified ')+done+' / '+total+t('，请返回笔记。','. Return to notes.');
  }).catch(()=>{
    status.dataset.kind=ctrl.signal.aborted?'normal':'error';
    status.textContent=ctrl.signal.aborted?t('已取消','Cancelled'):t('同步未完成，请返回笔记重新比较。','Sync incomplete. Compare again from notes.');
    abort();
  }).finally(()=>{stop.remove();window.removeEventListener('pagehide',abort);active=undefined});
}else if (first && route.get('host') !== 'browser') {
  const field = document.createElement('label'), target = document.createElement('select');
  field.append(t('预览目标','Preview target'), target);
  target.add(new Option(t('关闭','Off'), 'off'));
  target.add(new Option('Puter', 'puter'));
  const section = $('section');
  section.before(field);
  section.hidden = true;
  target.onchange = () => {
    cancel();
    reset();
    section.hidden = target.value !== 'puter';
    if (!section.hidden) void run(true);
  };
} else if (!hosted || manual) void run(true);
