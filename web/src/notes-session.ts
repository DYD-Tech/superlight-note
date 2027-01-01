import { getLocale, t, type I18nKey } from './i18n';
import { BacklinkIndex, wikiResolver } from './backlinks';
import { errorText } from './error-text';
import type { NoteStore, VaultItem } from './vault';
import type { EditorHandle } from './editor';
import type { WelcomePreview } from './welcome-preview';
import { NoteSaveState } from './note-session-core';
import { displayName, entryName, nameFromTitle, parentPath, titleFromDoc, validateEntryName } from './note-name';

export const LAST_NOTE_KEY = 'superlight-note.last-note';
const SAVE_DELAY_MS = 1000;

export type SyncState = 'idle' | 'running' | 'done' | 'error';
export type StatusKind = '' | 'saving' | 'ok' | 'error';

export interface OpenNote {
  raw?: string;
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
 * 不直接碰 NoteStore 或编辑器。
 */
export class NotesSession {
  private editor: EditorHandle | null = null;
  private current: OpenNote | null = null;
  private items: VaultItem[] = [];
  private dirty = false;
  private readonly saveState = new NoteSaveState();
  private libraryId = 0;
  get localLibraryId() { return this.vault?.local ? this.libraryId : 0; }
  private openRequest = 0;
  private renaming = false;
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
  private vault: NoteStore | null;
  private preview: WelcomePreview | null;
  private backlinksEnabled = false;
  private backlinkIndex: BacklinkIndex | null = null;
  private wikiTargets: ((text: string) => string[]) | null = null;
  private readonly openBacklink = (path: string): void => { void this.open(path); };

  constructor(source: NoteStore | WelcomePreview) {
    this.vault = 'welcome' in source ? null : source;
    this.preview = 'welcome' in source ? source : null;
  }

  get currentMarkdown() {
    if (!this.current || !this.editor) return null;
    return { rel:this.current.rel, text:this.editor.getDoc(),raw:this.current.raw,dirty:this.dirty };
  }

  private get lastKey() {
    return this.vault?.local ? LAST_NOTE_KEY + '.device' : LAST_NOTE_KEY;
  }

  private remember(rel?:string) {
    if(this.vault?.external)return;
    try { if(rel) localStorage.setItem(this.lastKey,rel); else localStorage.removeItem(this.lastKey) } catch { /* optional preference */ }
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
  enterLibrary(vault: NoteStore, items: VaultItem[]): void {
    if(this.vault!==vault)this.vault?.close?.();
    this.backlinkIndex?.cancel();
    this.backlinkIndex = null;
    this.libraryId++;
    this.syncError = '';
    this.vault = vault;
    this.preview = null;
    this.openRequest += 1;
    this.saveState.reset('');
    this.dirty = false;
    this.conflict = false;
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

  disconnectCloud(): void {
    if (!this.vault || this.vault.local || this.vault.external) return;
    this.vault.close?.();
    window.clearTimeout(this.saveTimer);
    this.backlinkIndex?.cancel();
    this.backlinkIndex = null;
    this.vault = null;
    this.openRequest++;
    this.libraryId++;
    this.saveState.reset('');
    this.items = [];
    this.navEpoch++;
    this.syncState = 'idle';
    if (!this.dirty) this.closeCurrent();
    this.setStatus(this.dirty ? 'disconnectedDraft' : 'disconnected', 'error');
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
          ? this.vault?.local ? '' : t('synced')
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
    this.dirty = !!this.saveState.pending || this.saveState.isDirty(this.editor?.getDoc() ?? '');
    if (!this.vault) {
      this.dirty = true;
      this.setStatus('disconnectedDraft', 'error');
      return;
    }
    this.setStatus(this.dirty ? 'unsaved' : '');
    this.scheduleSave();
  }

  private scheduleSave(): void {
    window.clearTimeout(this.saveTimer);
    if (this.dirty && !this.saveState.pending && !this.conflict && !this.renaming) {
      this.saveTimer = window.setTimeout(() => void this.saveNow(), SAVE_DELAY_MS);
    }
  }

  leaveEditorAction(): 'wait' | 'confirm' | 'leave' {
    if (this.renaming) return 'wait';
    return this.current && this.editor && !this.preview
      ? this.saveState.leaveAction(this.editor.getDoc())
      : 'leave';
  }

  discardEdits(): boolean {
    if (!this.editor || this.saveState.pending || this.renaming) return false;
    window.clearTimeout(this.saveTimer);
    this.suppressEditorChange = true;
    this.editor.setDoc(this.saveState.baseline);
    this.suppressEditorChange = false;
    this.dirty = false;
    this.conflict = false;
    this.setStatus('');
    return true;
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
      const vault=this.vault;
      const items=await vault.list();
      if(vault!==this.vault)return null;
      this.items = items;
      this.refreshBacklinks(true);
      return null;
    } catch (error) {
      return errorText(error);
    }
  }

  async open(rel: string): Promise<void> {
    const request = ++this.openRequest;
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
    if (!this.vault || !this.editor || this.renaming) return;
    if (this.dirty || this.saveState.pending) {
      const saved = await this.saveNow();
      if (!saved) {
        this.setStatus('switchBlocked', 'error');
        return;
      }
    }

    try {
      const vault=this.vault;
      const entry=await vault.readEntry?.(rel);
      const text=entry?.text??await vault.read(rel);
      const stat=entry?.stat??await vault.stat(rel);
      if(vault!==this.vault)return;
      if (request !== this.openRequest) return;
      if (this.dirty || this.saveState.pending || this.renaming) {
        this.setStatus('switchBlocked', 'error');
        return;
      }
      this.suppressEditorChange = true;
      this.editor.setDoc(text);
      this.suppressEditorChange = false;

      this.current = { rel, raw:entry?.raw, modified: stat.modified ?? null, size: stat.size ?? null };
      this.backlinkIndex?.remember(rel, text);
      this.refreshBacklinks();
      this.saveState.reset(this.editor.getDoc());
      this.dirty = false;
      this.conflict = false;
      this.statusKey = '';
      this.statusVars = {};
      this.statusKind = '';
      this.updateDocumentTitle();
      this.remember(rel);
      this.editor.view?.requestMeasure();
      this.navEpoch += 1;
      this.emit();
    } catch (error) {
      if (request === this.openRequest) this.setStatus('openFailed', 'error', { error: errorText(error) });
    }
  }

  closeCurrent(): void {
    this.openRequest += 1;
    this.saveState.reset('');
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
    this.remember();
    this.statusKey = '';
    this.statusVars = {};
    this.statusKind = '';
    this.navEpoch += 1;
    this.emit();
  }

  async saveNow(options: { force?: boolean } = {}): Promise<boolean> {
    if (!this.vault || !this.editor || !this.current || this.renaming) return false;
    if (this.conflict && !options.force) return false;
    const current = this.current;
    const rel = current.rel;
    const attempt = this.saveState.begin(rel, this.editor.getDoc());
    if (!attempt) return false;
    window.clearTimeout(this.saveTimer);

    try {
      if (!options.force && !this.vault.local && current.raw===undefined) {
        const stat = await this.vault.stat(rel);
        if (this.saveState.pending !== attempt) return false;
        const modified = stat.modified ?? null;
        const size = stat.size ?? null;
        const changedElsewhere =
          (modified !== null && current.modified !== null && modified !== current.modified) ||
          (size !== null && current.size !== null && size !== current.size);
        if (changedElsewhere) {
          this.conflict = true;
          this.setStatus('conflict', 'error');
          return false;
        }
      }

      this.setStatus('saving', 'saving');
      if (this.saveState.pending !== attempt) return false;
      const item = await this.vault.write(rel, attempt.text,current.raw);
      if (this.saveState.pending !== attempt) return false;
      const renamed = await this.nameNewNote(rel, attempt.text);
      if (!this.saveState.settle(attempt, true)) return false;
      const savedRel = renamed?.rel ?? rel;
      const metadata = renamed?.item ?? item;
      this.backlinkIndex?.remember(savedRel, attempt.text);
      this.current = { rel: savedRel, raw:item.raw, modified: metadata.modified ?? null, size: metadata.size ?? null };
      if (renamed) {
        this.updateDocumentTitle();
        this.remember(savedRel);
        void this.loadItems().then(() => this.emitNav());
      }
      this.dirty = this.saveState.isDirty(this.editor.getDoc());
      this.conflict = false;
      if (this.dirty) {
        this.setStatus('unsaved');
        this.scheduleSave();
      } else {
        this.setStatus('saved', 'ok');
      }
      return !this.dirty;
    } catch (error) {
      if (this.saveState.pending === attempt && error instanceof Error &&
          (error.name === 'CloudConflict' || (this.vault?.local&&(error.name === 'LocalConflict' || error.name === 'NotFoundError')))) {
        this.conflict = true;
      }
      if (this.saveState.pending === attempt) this.setStatus('saveFailed', 'error', { error: errorText(error) });
      return false;
    } finally {
      if (this.saveState.settle(attempt, false)) {
        this.dirty = this.saveState.isDirty(this.editor.getDoc());
        this.emitDoc();
      }
    }
  }

  async reloadCurrent(): Promise<void> {
    if (!this.vault || !this.editor || !this.current) return;
    if (this.saveState.pending || this.renaming) return;
    const current = this.current;
    const rel = current.rel;
    const before = this.editor.getDoc();
    try {
      const vault=this.vault;
      const entry=await vault.readEntry?.(rel);
      const text=entry?.text??await vault.read(rel);
      const stat=entry?.stat??await vault.stat(rel);
      if(vault!==this.vault)return;
      if (this.current !== current || this.saveState.pending || this.renaming || this.editor.getDoc() !== before) return;
      window.clearTimeout(this.saveTimer);
      this.suppressEditorChange = true;
      this.editor.setDoc(text);
      this.suppressEditorChange = false;
      this.current = { rel, raw:entry?.raw, modified: stat.modified ?? null, size: stat.size ?? null };
      this.backlinkIndex?.remember(rel, text);
      this.refreshBacklinks();
      this.dirty = false;
      this.conflict = false;
      this.saveState.reset(this.editor.getDoc());
      this.setStatus('reloaded', 'ok');
    } catch (error) {
      this.setStatus('reloadFailed', 'error', { error: errorText(error) });
    }
  }

  private async nameNewNote(rel: string, text: string): Promise<Awaited<ReturnType<NoteStore['rename']>> | null> {
    const title = nameFromTitle(titleFromDoc(text) ?? '');
    const previousTitle = titleFromDoc(this.saveState.baseline);
    if (!this.vault || this.vault.external || !title || previousTitle || !/^(?:无标题|Untitled)(?: \(\d+\))?\.md$/i.test(entryName(rel))) return null;
    for (let number = 1; number <= 100; number += 1) {
      const suffix = number === 1 ? '' : ` (${number})`;
      const name = `${title.slice(0, 100 - suffix.length).trimEnd()}${suffix}.md`;
      if (entryName(rel) === name) return null;
      try {
        return await this.vault.rename(rel, name);
      } catch (error) {
        if (!errorText(error).includes('item_with_same_name_exists')) return null;
      }
    }
    return null;
  }

  async createNote(dir = ''): Promise<{ ok: true; rel: string } | { ok: false; message: string }> {
    if (!this.vault) return { ok: false, message: t('signIn') };
    if (this.leaveEditorAction() !== 'leave' && !await this.saveNow()) {
      return { ok: false, message: t('unsavedCreate') };
    }

    const baseName = t('untitledNote');
    for (let number = 1; number <= 100; number += 1) {
      const name = number === 1 ? baseName : `${baseName} (${number})`;
      const rel = `${dir ? dir + '/' : ''}${name}.md`;
      try {
        await this.vault.create(rel, '');
      } catch (error) {
        const text = errorText(error);
        if (text.includes('item_with_same_name_exists')) continue;
        return { ok: false, message: t('createFailed', { error: text }) };
      }
      await this.loadItems();
      await this.open(rel);
      if (this.current?.rel === rel) this.editor?.placeEmptyTitleCaret(true);
      return { ok: true, rel };
    }
    return { ok: false, message: t('noteExists') };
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
    if (touchesCurrent && (this.dirty || this.saveState.pending)) {
      const saved = await this.saveNow();
      if (!saved) return { ok: false, message: t('unsavedRename') };
    }

    if (this.renaming) return { ok: false, message: t('unsavedRename') };
    this.renaming = true;
    try {
      let renamed: Awaited<ReturnType<NoteStore['rename']>>;
      try {
        renamed = await this.vault.rename(rel, newName);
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
          const previous = this.current;
          const stat = previous.rel === rel ? renamed.item : await this.vault.stat(nextCurrent).catch(() => null);
          if (this.current === previous) {
            this.current = { rel: nextCurrent, raw:previous.raw, modified: stat?.modified ?? null, size: stat?.size ?? null };
            this.updateDocumentTitle();
            this.remember(nextCurrent);
          }
        }
      }

      await this.loadItems();
      this.emit();
      return { ok: true, rel: nextRel };
    } finally {
      this.renaming = false;
      this.scheduleSave();
      this.emitDoc();
    }
  }

  /**
   * 格式栏「用标题作为文件名」：打开同一套重命名窗，输入框预填洗过的标题。
   * 用户点确认才改名，避免误点；未保存时由 rename() 先落盘。
   */
  openTitleAsName(
    openRename: (
      name: string,
      kind: 'note' | 'folder',
      submit: (name: string) => Promise<{ ok: true } | { ok: false; message: string }>,
    ) => void,
  ): void {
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
    const rel = this.current.rel;
    openRename(name, 'note', (next) => this.rename(rel, next));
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
