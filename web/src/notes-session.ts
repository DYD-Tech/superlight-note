import { getLocale, t, type I18nKey } from './i18n';
import { BacklinkIndex, wikiResolver } from './backlinks';
import { errorText } from './error-text';
import type { Vault, VaultItem } from './vault';
import type { EditorHandle } from './editor';
import type { WelcomePreview } from './welcome-preview';
import { displayName, nameFromTitle, parentPath, titleFromDoc, validateEntryName } from './note-name';

export const LAST_NOTE_KEY = 'superlight-note.last-note';
const SAVE_DELAY_MS = 1000;

export type SyncState = 'idle' | 'running' | 'done' | 'error';
export type StatusKind = '' | 'saving' | 'ok' | 'error';

export interface OpenNote {
  rel: string;
  modified: number | null;
  size: number | null;
}

export interface SessionSnapshot {
  items: VaultItem[];
  currentRel: string | null;
  dirty: boolean;
  conflict: boolean;
  syncState: SyncState;
  syncText: string;
  statusText: string;
  statusKind: StatusKind;
  /** 打开或关掉一篇时加一，导航壳用来决定要不要切到编辑页；保存、打字不会变。 */
  navEpoch: number;
}

/**
 * 笔记会话：打开、保存、目录、同步。导航壳和编辑页都只跟这一层说话，
 * 不直接碰 Vault 或编辑器。
 */
export class NotesSession {
  private editor: EditorHandle | null = null;
  private current: OpenNote | null = null;
  private items: VaultItem[] = [];
  private dirty = false;
  private saving = false;
  private conflict = false;
  private suppressEditorChange = false;
  private saveTimer: number | undefined;
  private syncState: SyncState = 'idle';
  private syncError = '';
  private statusKey: I18nKey | '' = '';
  private statusVars: Record<string, string | number> = {};
  private statusKind: StatusKind = '';
  private navEpoch = 0;
  private readonly docListeners = new Set<() => void>();
  private readonly navListeners = new Set<() => void>();
  private vault: Vault | null;
  private preview: WelcomePreview | null;
  private backlinksEnabled = false;
  private backlinkIndex: BacklinkIndex | null = null;
  private wikiTargets: ((text: string) => string[]) | null = null;
  private readonly openBacklink = (path: string): void => { void this.open(path); };

  constructor(source: Vault | WelcomePreview) {
    this.vault = 'welcome' in source ? null : source;
    this.preview = 'welcome' in source ? source : null;
  }

  get previewing(): boolean {
    return this.preview !== null;
  }

  bindEditor(editor: EditorHandle, wikiTargets: (text: string) => string[]): void {
    this.editor = editor;
    this.wikiTargets = wikiTargets;
    if (this.preview) this.showWelcome();
  }

  setBacklinksEnabled(enabled: boolean): void {
    if (this.backlinksEnabled === enabled) return;
    this.backlinksEnabled = enabled;
    if (enabled) this.refreshBacklinks();
    else {
      this.backlinkIndex?.cancel();
      this.backlinkIndex = null;
      this.editor?.setBacklinks([], this.openBacklink);
    }
  }

  private refreshBacklinks(rescan = false): void {
    if (!this.backlinksEnabled || !this.wikiTargets) return;
    if (this.preview && this.current) {
      const currentRel = this.current.rel;
      const index = new BacklinkIndex(this.wikiTargets);
      for (const { rel, isDir } of this.items) {
        const text = isDir || rel === currentRel ? undefined : this.preview.read(rel);
        if (text !== undefined) index.remember(rel, text);
      }
      this.editor?.setBacklinks(index.incoming(currentRel, this.items), this.openBacklink);
      return;
    }

    const vault = this.vault;
    if (!vault || (!this.current && !this.backlinkIndex)) return;
    const shouldScan = rescan || !this.backlinkIndex;
    const index = this.backlinkIndex ??= new BacklinkIndex(this.wikiTargets);
    if (this.current) this.editor?.setBacklinks(index.incoming(this.current.rel, this.items), this.openBacklink);
    if (shouldScan) {
      void index.scan(this.items, (path) => vault.read(path)).then(() => {
        if (this.backlinkIndex === index) this.refreshBacklinks();
      });
    }
  }

  /** 只有云端列表加载成功才离开欢迎页。这里不读写最近笔记的记录。 */
  enterLibrary(vault: Vault, items: VaultItem[]): void {
    this.backlinkIndex?.cancel();
    this.backlinkIndex = null;
    this.vault = vault;
    this.preview = null;
    this.items = items;
    this.syncState = 'done';
    this.current = null;
    this.statusKey = '';
    this.statusKind = '';
    this.suppressEditorChange = true;
    this.editor?.setDoc('');
    this.suppressEditorChange = false;
    this.updateDocumentTitle();
    this.navEpoch += 1;
    this.emit();
  }

  private showWelcome(): void {
    if (!this.preview || !this.editor) return;
    const locale = getLocale();
    this.items = this.preview.items(locale);
    if (!this.current || !this.items.some(({ rel }) => rel === this.current?.rel)) {
      this.openPreview(this.preview.welcome(locale));
    }
  }

  private openPreview(rel: string): void {
    const text = this.items.some((item) => !item.isDir && item.rel === rel) ? this.preview?.read(rel) : undefined;
    if (text === undefined || !this.editor) {
      this.setStatus('wikiMissing', 'error', { name: displayName(rel) });
      return;
    }
    this.current = { rel, modified: null, size: null };
    this.suppressEditorChange = true;
    this.editor.setDoc(text);
    this.suppressEditorChange = false;
    this.statusKey = '';
    this.statusKind = '';
    this.updateDocumentTitle();
    this.navEpoch += 1;
    this.refreshBacklinks();
    this.editor.view?.scrollDOM.scrollTo(0, 0);
    this.editor.view?.requestMeasure();
  }

  snapshot(): SessionSnapshot {
    return {
      items: this.items,
      currentRel: this.current?.rel ?? null,
      dirty: this.dirty,
      conflict: this.conflict,
      syncState: this.syncState,
      syncText:
        this.syncState === 'done'
          ? t('synced')
          : this.syncState === 'error'
            ? t('syncFailedDetail', { error: this.syncError })
            : '',
      statusText: this.statusKey ? t(this.statusKey, this.statusVars) : this.preview ? t('previewHint') : '',
      statusKind: this.statusKind,
      navEpoch: this.navEpoch,
    };
  }

  private updateDocumentTitle(): void {
    const app = t('appName');
    document.title = this.current ? `${displayName(this.current.rel)} · ${app}` : app;
  }

  /** doc＝保存状态/冲突/正文是否打开；nav＝目录、当前篇、同步。打字只触 doc，不重画列表。 */
  subscribe(fn: () => void, topic: 'doc' | 'nav' | 'all' = 'all'): () => void {
    if (topic !== 'nav') this.docListeners.add(fn);
    if (topic !== 'doc') this.navListeners.add(fn);
    fn();
    return () => {
      this.docListeners.delete(fn);
      this.navListeners.delete(fn);
    };
  }

  private emitDoc(): void {
    for (const fn of this.docListeners) fn();
  }

  private emitNav(): void {
    for (const fn of this.navListeners) fn();
  }

  private emit(): void {
    this.emitDoc();
    this.emitNav();
  }

  private setStatus(key: I18nKey | '', kind: StatusKind = '', vars: Record<string, string | number> = {}): void {
    this.statusKey = key;
    this.statusVars = vars;
    this.statusKind = kind;
    this.emitDoc();
  }

  notifyError(key: I18nKey, vars?: Record<string, string | number>): void {
    this.setStatus(key, 'error', vars);
  }

  /** 语言切换后按新语言重画状态和列表。 */
  refreshLocale(): void {
    if (this.preview) this.showWelcome();
    else this.refreshBacklinks();
    this.updateDocumentTitle();
    this.emit();
  }

  onEditorChange(): void {
    if (this.suppressEditorChange || !this.current) return;
    if (this.preview && this.editor) {
      this.preview.edit(this.current.rel, this.editor.getDoc());
      if (this.statusKey) this.setStatus('');
      return;
    }
    this.dirty = true;
    this.setStatus('unsaved');
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.saveNow(), SAVE_DELAY_MS);
  }

  /** 失败点钮看原因、按「重试」再跑一轮。导航壳自己弹窗。 */
  requestSync(): 'run' | 'ask-retry' {
    if (this.syncState === 'error' && this.syncError) return 'ask-retry';
    void this.sync();
    return 'run';
  }

  syncErrorCause(): string {
    return this.syncError;
  }

  async sync(): Promise<void> {
    if (!this.vault || this.syncState === 'running') return;
    this.syncState = 'running';
    this.syncError = '';
    this.emit();
    const error = await this.loadItems();
    if (error === null) {
      this.syncState = 'done';
      this.syncError = '';
    } else {
      this.syncState = 'error';
      this.syncError = error;
    }
    this.emit();
  }

  private async loadItems(): Promise<string | null> {
    if (!this.vault) return null;
    try {
      this.items = await this.vault.list();
      this.refreshBacklinks(true);
      return null;
    } catch (error) {
      return errorText(error);
    }
  }

  async open(rel: string): Promise<void> {
    if (this.current?.rel === rel) {
      this.navEpoch += 1;
      this.emit();
      return;
    }
    if (this.preview) {
      this.openPreview(rel);
      this.emit();
      return;
    }
    if (!this.vault || !this.editor) return;
    if (this.dirty) {
      const saved = await this.saveNow();
      if (!saved) {
        this.setStatus('switchBlocked', 'error');
        return;
      }
    }

    try {
      const text = await this.vault.read(rel);
      const stat = await this.vault.stat(rel);
      this.suppressEditorChange = true;
      this.editor.setDoc(text);
      this.suppressEditorChange = false;

      this.current = { rel, modified: stat.modified ?? null, size: stat.size ?? null };
      this.backlinkIndex?.remember(rel, text);
      this.refreshBacklinks();
      this.dirty = false;
      this.conflict = false;
      this.statusKey = '';
      this.statusVars = {};
      this.statusKind = '';
      this.updateDocumentTitle();
      localStorage.setItem(LAST_NOTE_KEY, rel);
      this.editor.view?.requestMeasure();
      this.navEpoch += 1;
      this.emit();
    } catch (error) {
      this.setStatus('openFailed', 'error', { error: errorText(error) });
    }
  }

  closeCurrent(): void {
    this.current = null;
    this.dirty = false;
    this.conflict = false;
    window.clearTimeout(this.saveTimer);
    if (this.editor) {
      this.suppressEditorChange = true;
      this.editor.setDoc('');
      this.suppressEditorChange = false;
    }
    this.updateDocumentTitle();
    localStorage.removeItem(LAST_NOTE_KEY);
    this.statusKey = '';
    this.statusVars = {};
    this.statusKind = '';
    this.navEpoch += 1;
    this.emit();
  }

  async saveNow(options: { force?: boolean } = {}): Promise<boolean> {
    if (!this.vault || !this.editor || !this.current) return false;
    if (this.saving) return false;
    if (this.conflict && !options.force) return false;
    window.clearTimeout(this.saveTimer);
    this.saving = true;
    const rel = this.current.rel;

    try {
      if (!options.force) {
        const stat = await this.vault.stat(rel);
        const modified = stat.modified ?? null;
        const size = stat.size ?? null;
        const changedElsewhere =
          (modified !== null && this.current.modified !== null && modified !== this.current.modified) ||
          (size !== null && this.current.size !== null && size !== this.current.size);
        if (changedElsewhere) {
          this.conflict = true;
          this.saving = false;
          this.setStatus('conflict', 'error');
          return false;
        }
      }

      this.setStatus('saving', 'saving');
      const text = this.editor.getDoc();
      const item = await this.vault.write(rel, text);
      this.backlinkIndex?.remember(rel, text);
      this.current = { rel, modified: item.modified ?? null, size: item.size ?? null };
      this.dirty = false;
      this.conflict = false;
      this.setStatus('saved', 'ok');
      return true;
    } catch (error) {
      this.setStatus('saveFailed', 'error', { error: errorText(error) });
      return false;
    } finally {
      this.saving = false;
    }
  }

  async reloadCurrent(): Promise<void> {
    if (!this.vault || !this.editor || !this.current) return;
    const rel = this.current.rel;
    try {
      const text = await this.vault.read(rel);
      const stat = await this.vault.stat(rel);
      this.suppressEditorChange = true;
      this.editor.setDoc(text);
      this.suppressEditorChange = false;
      this.current = { rel, modified: stat.modified ?? null, size: stat.size ?? null };
      this.backlinkIndex?.remember(rel, text);
      this.refreshBacklinks();
      this.dirty = false;
      this.conflict = false;
      this.setStatus('reloaded', 'ok');
    } catch (error) {
      this.setStatus('reloadFailed', 'error', { error: errorText(error) });
    }
  }

  /** 通过返回新笔记路径；失败返回要写在对话框里的那句。dir 是相对笔记根的父目录，桌面侧栏默认根。 */
  async createNote(
    rawName: string,
    dir = '',
  ): Promise<{ ok: true; rel: string } | { ok: false; message: string }> {
    if (!this.vault) return { ok: false, message: t('signIn') };
    const message = validateEntryName(rawName, 'note');
    if (message) return { ok: false, message };
    const name = rawName.trim().replace(/\.md$/i, '');

    if (this.dirty) {
      const saved = await this.saveNow();
      if (!saved) return { ok: false, message: t('unsavedCreate') };
    }

    const rel = dir ? `${dir}/${name}.md` : `${name}.md`;
    try {
      await this.vault.create(rel, `# ${name}\n`);
    } catch (createError) {
      const text = errorText(createError);
      return {
        ok: false,
        message: text.includes('item_with_same_name_exists') ? t('noteExists') : t('createFailed', { error: text }),
      };
    }

    await this.loadItems();
    this.emit();
    await this.open(rel);
    return { ok: true, rel };
  }

  async createFolder(rawName: string, dir = ''): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.vault) return { ok: false, message: t('signIn') };
    const message = validateEntryName(rawName, 'folder');
    if (message) return { ok: false, message };
    const name = rawName.trim();
    const rel = dir ? `${dir}/${name}` : name;
    try {
      await this.vault.mkdir(rel);
    } catch (mkdirError) {
      const text = errorText(mkdirError);
      return {
        ok: false,
        message: text.includes('item_with_same_name_exists') ? t('folderExists') : t('createFailed', { error: text }),
      };
    }
    await this.loadItems();
    this.emit();
    return { ok: true };
  }

  async deleteRels(
    rels: string[],
  ): Promise<{ ok: true } | { ok: false; message: string; reason?: 'unsaved' }> {
    const vault = this.vault;
    if (!vault) return { ok: false, message: t('signIn') };
    const dirs = rels.filter((rel) => this.items.some((item) => item.isDir && item.rel === rel));
    const targets = rels.filter((rel) => !dirs.some((dir) => rel !== dir && rel.startsWith(`${dir}/`)));
    const removesCurrent =
      this.current !== null &&
      (targets.includes(this.current.rel) || dirs.some((dir) => this.current!.rel.startsWith(`${dir}/`)));

    if (this.dirty && removesCurrent) {
      const saved = await this.saveNow();
      if (!saved) return { ok: false, message: t('unsavedDelete'), reason: 'unsaved' };
    }

    try {
      await Promise.all(targets.map((rel) => vault.delete(rel)));
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }

    if (removesCurrent) this.closeCurrent();
    await this.loadItems();
    this.emit();
    return { ok: true };
  }

  /** 改名只换这一段名字，不换目录。笔记带 `.md`，文件夹不带。 */
  async rename(
    rel: string,
    rawName: string,
  ): Promise<{ ok: true; rel: string } | { ok: false; message: string }> {
    if (!this.vault) return { ok: false, message: t('signIn') };
    const item = this.items.find((entry) => entry.rel === rel);
    if (!item) return { ok: false, message: t('notFound') };
    const kind = item.isDir ? 'folder' : 'note';
    const message = validateEntryName(rawName, kind);
    if (message) return { ok: false, message };
    const name = kind === 'note' ? rawName.trim().replace(/\.md$/i, '') : rawName.trim();
    const newName = kind === 'note' ? `${name}.md` : name;
    const nextRel = parentPath(rel) ? `${parentPath(rel)}/${newName}` : newName;
    if (nextRel === rel) return { ok: true, rel };

    const touchesCurrent =
      this.current !== null && (this.current.rel === rel || this.current.rel.startsWith(`${rel}/`));
    if (this.dirty && touchesCurrent) {
      const saved = await this.saveNow();
      if (!saved) return { ok: false, message: t('unsavedRename') };
    }

    try {
      await this.vault.rename(rel, newName);
    } catch (error) {
      const text = errorText(error);
      return {
        ok: false,
        message: text.includes('item_with_same_name_exists')
          ? kind === 'note'
            ? t('noteExists')
            : t('folderExists')
          : t('renameFailed', { error: text }),
      };
    }

    if (this.current) {
      let nextCurrent = this.current.rel;
      if (this.current.rel === rel) nextCurrent = nextRel;
      else if (item.isDir && this.current.rel.startsWith(`${rel}/`)) {
        nextCurrent = `${nextRel}${this.current.rel.slice(rel.length)}`;
      }
      if (nextCurrent !== this.current.rel) {
        this.current = { ...this.current, rel: nextCurrent };
        this.updateDocumentTitle();
        localStorage.setItem(LAST_NOTE_KEY, nextCurrent);
      }
    }

    await this.loadItems();
    this.emit();
    return { ok: true, rel: nextRel };
  }

  async applyTitleAsName(): Promise<void> {
    if (!this.vault || !this.editor || !this.current) return;
    const title = titleFromDoc(this.editor.getDoc());
    if (title === null) {
      this.setStatus('needHeading', 'error');
      return;
    }
    const name = nameFromTitle(title);
    if (!name) {
      this.setStatus('badTitleName', 'error');
      return;
    }
    const dir = this.current.rel.includes('/') ? this.current.rel.slice(0, this.current.rel.lastIndexOf('/') + 1) : '';
    const rel = `${dir}${name}.md`;
    if (rel === this.current.rel) {
      this.setStatus('nameMatches', 'ok');
      return;
    }
    if (this.dirty) {
      const saved = await this.saveNow();
      if (!saved) {
        this.setStatus('saveBeforeRename', 'error');
        return;
      }
    }

    try {
      const previousRel = this.current.rel;
      const nextName = `${name}.md`;
      const renamed = await this.vault.rename(previousRel, nextName);
      this.current = {
        rel: renamed.rel,
        modified: renamed.item.modified ?? null,
        size: renamed.item.size ?? null,
      };
      this.updateDocumentTitle();
      localStorage.setItem(LAST_NOTE_KEY, renamed.rel);
      this.items = this.items.map((item) =>
        item.rel === previousRel ? { ...item, rel: renamed.rel, name: nextName } : item,
      );
      await this.loadItems();
      this.setStatus('renamedTo', 'ok', { name });
      this.emitNav();
    } catch (error) {
      const text = errorText(error);
      this.setStatus(
        text.includes('item_with_same_name_exists') ? 'existsName' : 'renameFailed',
        'error',
        text.includes('item_with_same_name_exists') ? { name } : { error: text },
      );
    }
  }

  onOpenLink(target: { href: string | null; wiki: string | null }): void {
    if (target.wiki) {
      void this.openWiki(target.wiki);
      return;
    }
    const href = (target.href ?? '').trim();
    if (!href || href.startsWith('#')) return;
    if (/^(?:https?:|mailto:)/i.test(href)) {
      window.open(href, '_blank', 'noopener');
      return;
    }
    if (/\.md$/i.test(href.replace(/[?#].*$/, ''))) {
      if (!this.current) return;
      const rel = resolveNoteRel(this.current.rel, href);
      if (rel && !rel.startsWith('../')) void this.open(rel);
      else this.setStatus('linkOutside', 'error');
      return;
    }
    window.open(href, '_blank', 'noopener');
  }

  private async openWiki(name: string): Promise<void> {
    const items = this.items.length > 0 ? this.items : (await this.vault?.list()) ?? [];
    const hit = wikiResolver(items)(name);
    if (hit && this.current?.rel !== hit) await this.open(hit);
    else if (!hit) this.setStatus('wikiMissing', 'error', { name: name.trim() });
  }
}

/** 笔记正文里的相对地址按当前这篇笔记所在目录解析，并限制在笔记根目录内。 */
export function resolveNoteRel(baseRel: string, target: string): string {
  const clean = target.replace(/[?#].*$/, '');
  const dir = parentPath(baseRel);
  const out: string[] = dir ? dir.split('/') : [];
  for (const part of decodeURIComponent(clean).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}
