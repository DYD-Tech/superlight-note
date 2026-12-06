import './style.css';
import { errorText, loadPuter, type Puter } from './puter';
import { Vault, type VaultItem } from './vault';
import { loadEditorBundle, type EditorBundle, type EditorHandle } from './editor';

const LAST_NOTE_KEY = 'superlight-note.last-note';
const MODE_KEY = 'superlight-note.mode';
const SAVE_DELAY_MS = 1000;
const PREVIEW_DELAY_MS = 180;

type Mode = 'source' | 'split' | 'preview';

interface OpenNote {
  rel: string;
  modified: number | null;
  size: number | null;
}

let vault: Vault | null = null;
let editorBundle: EditorBundle | null = null;
let editor: EditorHandle | null = null;
let current: OpenNote | null = null;
let dirty = false;
let saving = false;
let conflict = false;
let suppressEditorChange = false;
let saveTimer: number | undefined;
let previewTimer: number | undefined;

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`缺少页面元素 #${id}`);
  return element as T;
}

function setSaveStatus(text: string, kind: '' | 'ok' | 'error' = ''): void {
  const element = byId('save-status');
  element.textContent = text;
  if (kind) element.dataset.kind = kind;
  else delete element.dataset.kind;
}

async function start(): Promise<void> {
  // 本地开发生效，生产构建不会包含 mock 代码
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) {
    const { installMockPuter } = await import('./mock');
    installMockPuter();
  }

  const boot = byId('boot');
  try {
    const puter = await loadPuter();
    boot.hidden = true;
    if (puter.auth.isSignedIn()) await mount(puter);
    else showGate(puter);
  } catch (error) {
    boot.hidden = false;
    boot.dataset.kind = 'error';
    boot.textContent = `加载失败：${errorText(error)}`;
  }
}

function showGate(puter: Puter): void {
  const gate = byId('gate');
  const status = byId('gate-status');
  const signInButton = byId<HTMLButtonElement>('sign-in');
  gate.hidden = false;
  signInButton.addEventListener('click', async () => {
    signInButton.disabled = true;
    status.dataset.kind = '';
    status.textContent = '正在打开 Puter 登录…';
    try {
      await puter.auth.signIn();
      gate.hidden = true;
      await mount(puter);
    } catch (error) {
      status.dataset.kind = 'error';
      status.textContent = `登录失败：${errorText(error)}`;
    } finally {
      signInButton.disabled = false;
    }
  });
}

async function mount(puter: Puter): Promise<void> {
  byId('gate').hidden = true;

  vault = new Vault(puter);
  await vault.ensure();

  editorBundle = await loadEditorBundle();
  editor = editorBundle.createEditor(byId('editor-host'), {
    doc: '',
    kind: 'markdown',
    onChange: onEditorChange,
  });

  byId('diag-appid').textContent = `appID：${puter.appID ?? '未知'}`;
  byId<HTMLSpanElement>('account').textContent = await accountLabel(puter);
  applyMode(readMode());
  wireActions(puter);
  await refreshTree();

  const lastNote = localStorage.getItem(LAST_NOTE_KEY);
  byId('app').hidden = false;
  if (lastNote) await openNote(lastNote);
}

async function accountLabel(puter: Puter): Promise<string> {
  try {
    const user = await puter.auth.getUser();
    return user.username || user.email || '已登录';
  } catch {
    return '已登录';
  }
}

function wireActions(puter: Puter): void {
  byId('new-note').addEventListener('click', openNewNoteDialog);
  byId('refresh-tree').addEventListener('click', () => void refreshTree());
  byId('sign-out').addEventListener('click', () => void signOut(puter));
  byId('usage').addEventListener('click', () => void runUsage(puter));

  for (const button of byId('modes').querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
    const mode = button.dataset.mode;
    if (mode !== 'source' && mode !== 'split' && mode !== 'preview') continue;
    button.addEventListener('click', () => applyMode(mode));
  }

  byId('new-note-cancel').addEventListener('click', closeNewNoteDialog);
  byId('new-note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitNewNote();
  });

  byId('conflict-reload').addEventListener('click', () => void reloadCurrent());
  byId('conflict-overwrite').addEventListener('click', () => void saveNow({ force: true }));

  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveNow();
    }
  });
}

/* ---------- 文件树 ---------- */

async function refreshTree(): Promise<void> {
  if (!vault) return;
  const tree = byId('tree');
  try {
    renderTree(tree, await vault.list());
  } catch (error) {
    tree.replaceChildren();
    const message = document.createElement('p');
    message.className = 'tree-empty';
    message.textContent = `读取目录失败：${errorText(error)}`;
    tree.append(message);
  }
}

function renderTree(container: HTMLElement, items: VaultItem[]): void {
  container.replaceChildren();
  const files = items.filter((item) => !item.isDir && /\.md$/i.test(item.name));
  if (files.length === 0) {
    const message = document.createElement('p');
    message.className = 'tree-empty';
    message.textContent = '还没有笔记，点右上角 ＋ 新建一篇。';
    container.append(message);
    return;
  }

  const rootFiles: VaultItem[] = [];
  const groups = new Map<string, VaultItem[]>();
  for (const file of files) {
    const slash = file.rel.lastIndexOf('/');
    if (slash === -1) {
      rootFiles.push(file);
      continue;
    }
    const dir = file.rel.slice(0, slash);
    const group = groups.get(dir);
    if (group) group.push(file);
    else groups.set(dir, [file]);
  }

  const sortFiles = (a: VaultItem, b: VaultItem) => a.name.localeCompare(b.name, 'zh');
  rootFiles.sort(sortFiles).forEach((file) => container.append(treeFileButton(file, 0)));

  const dirs = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'zh'));
  for (const dir of dirs) {
    const depth = dir.split('/').length;
    const label = document.createElement('div');
    label.className = 'tree-dir';
    label.style.paddingLeft = `${8 + depth * 12}px`;
    label.textContent = dir.slice(dir.lastIndexOf('/') + 1);
    container.append(label);
    for (const file of groups.get(dir)!.sort(sortFiles)) {
      container.append(treeFileButton(file, depth));
    }
  }
}

function treeFileButton(file: VaultItem, depth: number): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tree-file';
  button.textContent = displayName(file.name);
  button.title = file.rel;
  button.dataset.rel = file.rel;
  button.style.paddingLeft = `${8 + depth * 12}px`;
  if (current?.rel === file.rel) button.setAttribute('aria-current', 'true');
  button.addEventListener('click', () => void openNote(file.rel));
  return button;
}

function highlightTree(rel: string): void {
  for (const button of byId('tree').querySelectorAll<HTMLButtonElement>('.tree-file')) {
    if (button.dataset.rel === rel) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function displayName(rel: string): string {
  return rel.replace(/\.md$/i, '');
}

/* ---------- 打开与保存 ---------- */

async function openNote(rel: string): Promise<void> {
  if (!vault || !editor) return;
  if (current?.rel === rel) return;
  window.clearTimeout(previewTimer);
  if (dirty) {
    const saved = await saveNow();
    if (!saved) {
      setSaveStatus('当前修改还没保存成功，先处理保存再切换。', 'error');
      return;
    }
  }

  try {
    const text = await vault.read(rel);
    const stat = await vault.stat(rel);
    suppressEditorChange = true;
    editor.setDoc(text);
    suppressEditorChange = false;

    current = { rel, modified: stat.modified ?? null, size: stat.size ?? null };
    dirty = false;
    conflict = false;
    byId('conflict').hidden = true;
    setSaveStatus('');

    const title = displayName(rel);
    byId('doc-title').textContent = title;
    document.title = `${title} · Superlight Note`;
    byId('doc-body').hidden = false;
    byId('doc-empty').hidden = true;
    renderPreview(text);
    highlightTree(rel);
    localStorage.setItem(LAST_NOTE_KEY, rel);
    editor.view?.requestMeasure();
  } catch (error) {
    setSaveStatus(`打开失败：${errorText(error)}`, 'error');
  }
}

function onEditorChange(text: string): void {
  if (suppressEditorChange || !current) return;
  dirty = true;
  setSaveStatus('未保存');
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => renderPreview(text), PREVIEW_DELAY_MS);
}

function renderPreview(text: string): void {
  if (!editorBundle) return;
  byId('preview').innerHTML = editorBundle.renderMarkdown(text);
}

async function saveNow(options: { force?: boolean } = {}): Promise<boolean> {
  if (!vault || !editor || !current) return false;
  if (saving) return false;
  if (conflict && !options.force) return false;
  window.clearTimeout(saveTimer);
  saving = true;
  const rel = current.rel;

  try {
    if (!options.force) {
      const stat = await vault.stat(rel);
      const modified = stat.modified ?? null;
      const size = stat.size ?? null;
      const changedElsewhere =
        (modified !== null && current.modified !== null && modified !== current.modified) ||
        (size !== null && current.size !== null && size !== current.size);
      if (changedElsewhere) {
        conflict = true;
        byId('conflict').hidden = false;
        setSaveStatus('文件已被其它设备修改', 'error');
        return false;
      }
    }

    setSaveStatus('保存中…');
    const item = await vault.write(rel, editor.getDoc());
    current = { rel, modified: item.modified ?? null, size: item.size ?? null };
    dirty = false;
    conflict = false;
    byId('conflict').hidden = true;
    setSaveStatus('已保存', 'ok');
    return true;
  } catch (error) {
    setSaveStatus(`保存失败：${errorText(error)}`, 'error');
    return false;
  } finally {
    saving = false;
  }
}

async function reloadCurrent(): Promise<void> {
  if (!vault || !editor || !current) return;
  window.clearTimeout(previewTimer);
  const rel = current.rel;
  try {
    const text = await vault.read(rel);
    const stat = await vault.stat(rel);
    suppressEditorChange = true;
    editor.setDoc(text);
    suppressEditorChange = false;
    current = { rel, modified: stat.modified ?? null, size: stat.size ?? null };
    dirty = false;
    conflict = false;
    byId('conflict').hidden = true;
    setSaveStatus('已重新加载', 'ok');
    renderPreview(text);
  } catch (error) {
    setSaveStatus(`重新加载失败：${errorText(error)}`, 'error');
  }
}

/* ---------- 新建笔记 ---------- */

function openNewNoteDialog(): void {
  const dialog = byId<HTMLDialogElement>('new-note-dialog');
  const input = byId<HTMLInputElement>('new-note-name');
  const error = byId('new-note-error');
  input.value = '';
  error.textContent = '';
  delete error.dataset.kind;
  dialog.showModal();
  input.focus();
}

function closeNewNoteDialog(): void {
  byId<HTMLDialogElement>('new-note-dialog').close();
}

async function submitNewNote(): Promise<void> {
  if (!vault) return;
  const input = byId<HTMLInputElement>('new-note-name');
  const error = byId('new-note-error');
  const name = input.value.trim().replace(/\.md$/i, '');

  error.dataset.kind = 'error';
  if (!name) {
    error.textContent = '先给笔记起个名字';
    return;
  }
  if (name.length > 100) {
    error.textContent = '名称不能超过 100 个字符';
    return;
  }
  if (/[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') {
    error.textContent = '名称不能包含 \\ / : * ? " < > |';
    return;
  }

  if (dirty) {
    const saved = await saveNow();
    if (!saved) {
      error.textContent = '当前笔记还有修改没保存，先处理保存再新建';
      return;
    }
  }

  const rel = `${name}.md`;
  try {
    await vault.create(rel);
  } catch (createError) {
    const text = errorText(createError);
    error.textContent = text.includes('item_with_same_name_exists')
      ? '已有同名笔记'
      : `创建失败：${text}`;
    return;
  }

  closeNewNoteDialog();
  await refreshTree();
  await openNote(rel);
}

/* ---------- 视图模式 ---------- */

function readMode(): Mode {
  const value = localStorage.getItem(MODE_KEY);
  return value === 'source' || value === 'split' || value === 'preview' ? value : 'split';
}

function applyMode(mode: Mode): void {
  byId('doc-body').dataset.mode = mode;
  localStorage.setItem(MODE_KEY, mode);
  for (const button of byId('modes').querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  editor?.view?.requestMeasure();
}

/* ---------- 诊断与退出 ---------- */

async function runUsage(puter: Puter): Promise<void> {
  const button = byId<HTMLButtonElement>('usage');
  const result = byId('usage-result');
  button.disabled = true;
  result.hidden = false;
  result.textContent = '查询中…';
  try {
    const appID = puter.appID ?? '';
    if (!appID) throw new Error('页面没有拿到 puter.appID');
    result.textContent = JSON.stringify(await puter.auth.getDetailedAppUsage(appID), null, 2);
  } catch (error) {
    result.textContent = `失败：${errorText(error)}`;
  } finally {
    button.disabled = false;
  }
}

async function signOut(puter: Puter): Promise<void> {
  try {
    if (dirty) await saveNow();
    await puter.auth.signOut();
  } catch (error) {
    setSaveStatus(`退出失败：${errorText(error)}`, 'error');
    return;
  }
  location.reload();
}

void start();
