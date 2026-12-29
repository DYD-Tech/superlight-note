import './style.css';
import './preview.css';
import { loadPuter, type Puter } from './puter';
import { inspection, manifestDigest, classify, type Row } from './puter-sync/preview';
const zh = (new URLSearchParams(location.search).get('lang') || navigator.language).startsWith('zh');
const t = (cn: string, en: string) => (zh ? cn : en);
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const button = (s: string) => $<HTMLButtonElement>(s);
const connect = button('#connect'),
  scan = button('#scan'),
  status = $('#status'),
  results = $('#results'),
  select = $<HTMLSelectElement>('select');
const title = t('笔记迁移预览', 'Note migration preview');
document.documentElement.lang = zh ? 'zh-CN' : 'en';
document.title = $('h1').textContent = title;
$('header strong').textContent = t('极轻笔记', 'Superlight Note');
$('#intro').textContent = t(
  '查看 Puter 中的原有笔记，比较新版本库。这里只读，不会迁移、删除或切换同步方式。',
  'Compare your original Puter notes with a versioned library. This preview never transfers or deletes notes or changes sync settings.',
);
$('#hint').textContent = t(
  '可选。本地文件只在此设备比较，不上传。单选或多选文件时按文件名比较，选择文件夹可保留层级。',
  'Optional. Files stay on this device. Choose a folder to compare relative paths, or select files to compare by name.',
);
$('#target span').textContent = t('目标库', 'Destination');
$('#file').textContent = t('选文件', 'Files');
$('#folder').textContent = t('选文件夹', 'Folder');
$('#folder').hidden =
  !('webkitdirectory' in $('#directory')) || /Android|iPhone|iPad/.test(navigator.userAgent);
const close = button('#close');
close.hidden = window.parent === window && !window.opener;
close.setAttribute('aria-label', t('关闭', 'Close'));
close.onclick = () => {
  cancel();
  if (parent !== window) parent.postMessage('note-preview-close', 'https://app.superlight');
  else window.close();
};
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
function clear() {
  results.replaceChildren();
  status.textContent = '';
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
    : t('本地笔记', 'Local notes');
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
function busy(value: boolean) {
  for (const el of [connect, select, button('#clear'), button('#file'), button('#folder')])
    el.disabled = value;
  scan.hidden = !value && !owner;
  scan.textContent = value ? t('取消', 'Cancel') : t('开始预览', 'Preview');
}
function cancel() {
  active?.abort();
  active = undefined;
  busy(false);
  clear();
}
function reset() {
  owner = '';
  files = [];
  selected();
  select.replaceChildren();
  $('#options').hidden = true;
  $('#account').textContent = 'Puter';
  connect.textContent = t('连接 Puter', 'Connect Puter');
}
async function run(authorize: boolean) {
  clear();
  const control = new AbortController();
  active = control;
  busy(true);
  try {
    if (!sdk) {
      const loaded = await loadPuter();
      control.signal.throwIfAborted();
      sdk = loaded;
      if (!sdk.auth.isSignedIn()) return;
    }
    if (!sdk.auth.isSignedIn()) {
      if (!authorize) throw Error('identity');
      await sdk.auth.signIn();
      control.signal.throwIfAborted();
    }
    const api = inspection(sdk, control.signal, (n) => {
      if (active === control) status.textContent = t('正在读取 · ', 'Reading · ') + n;
    });
    const { name, key } = await api.who();
    control.signal.throwIfAborted();
    if (owner && key !== owner) throw Error('identity');
    if (authorize) {
      const ids = await api.vaults();
      control.signal.throwIfAborted();
      owner = key;
      $('#account').textContent = name;
      $('#options').hidden = false;
      connect.textContent = t('刷新账户', 'Refresh');
      select.replaceChildren(...ids.map((id) => new Option(id, id)));
      if (ids.length > 1) select.prepend(new Option(t('请选择版本库', 'Select library'), ''));
      if (ids.length > 1) select.selectedIndex = 0;
      $('#target').hidden = !ids.length;
      status.textContent = ids.length
        ? ''
        : t('尚无版本库，将按空库预览。', 'No versioned library. Comparing against an empty library.');
    } else {
      if (select.options.length && !select.value) throw Error('choose');
      const rows = await api.preview(select.value, files);
      control.signal.throwIfAborted();
      const digest = await manifestDigest(rows);
      control.signal.throwIfAborted();
      render(rows, digest);
      status.textContent = rows.length
        ? t('只读 · ' + rows.length + ' 项', 'Read only · ' + rows.length)
        : t('未找到笔记', 'No notes found');
    }
  } catch (e) {
    if (control.signal.aborted) return;
    const failure = e as { code?: string; error?: string; message?: string };
    const code = typeof e === 'string' ? e : (failure?.error ?? failure?.code ?? failure?.message);
    if (code === 'identity' || !sdk?.auth.isSignedIn()) reset();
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
                        ? t('已取消登录', 'Sign-in cancelled')
                        : code === 'popup_blocked'
                          ? t('请允许弹出登录窗口后重试。', 'Allow the sign-in popup and try again.')
                          : t(
                              '未能完整读取，请检查网络和授权后重试。',
                              'Could not complete the scan. Check your connection and access, then retry.',
                            );
  } finally {
    if (active === control) {
      active = undefined;
      busy(false);
    }
  }
}
connect.onclick = () => void run(true);
scan.onclick = () => (active ? cancel() : void run(false));
window.addEventListener('pagehide', () => {
  cancel();
  reset();
  busy(false);
});
reset();
busy(false);
if (parent !== window) parent.postMessage('note-preview-ready', 'https://app.superlight');
void run(true);
