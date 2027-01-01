import { bindLongPress, bindMenuHover } from './note-long-press';
import { byId } from './dom';
import { containOverlayTab } from './dialog-focus';
import { t } from './i18n';
import { compareNoteNames } from './note-sort';
import { displayName, entryName, parentPath } from './note-name';
import type { Dialogs } from './dialogs';
import { checkBox, paintSyncButton, type LibraryAction } from './nav-shared';
import type { NotesSession } from './notes-session';
import type { VaultItem } from './vault';

const FOLDER_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.17 6l2 2H20v10H4V6h5.17M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>';
const NOTE_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 16h8v2H8zm0-4h8v2H8zm6-10H6c-1.1 0-2 .9-2 2v16c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11z"/></svg>';
const CHEVRON_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.59 16.59L13.17 12L8.59 7.41L10 6l6 6l-6 6l-1.41-1.41z"/></svg>';
const OPEN_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg>';
const RENAME_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
const NOTE_ADD_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 14h-3v3h-2v-3H8v-2h3v-3h2v3h3v2zm-3-7V3.5L18.5 9H13z"/></svg>';
const FOLDER_ADD_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 6h-8l-2-2H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2zm-1 8h-3v3h-2v-3H11v-2h3V9h2v3h3v2z"/></svg>';
const TRASH_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7z"/></svg>';

export interface MobileNav {
  /** 当前是否盖在编辑页上面（列表在前）。 */
  listOpen: boolean;
  showList(): void;
  hideList(): void;
  takeEditorFocusRequest(): boolean;
  exitOverlay(): boolean;
  onSurface(fn: () => void): void;
}

/** 手机端导航壳：全屏列表，点进文件夹，打开笔记后整页交给编辑页。 */
export function mountMobileNav(
  session: NotesSession,
  dialogs: Dialogs,
  libraryAction: LibraryAction = (action) => action,
  syncLocal:()=>boolean=()=>false,
): MobileNav {
  let cwd = '';
  let libraryId = session.localLibraryId;
  let wasPreview = session.previewing;
  let searching = false;
  let searchQuery = '';
  let selecting = false;
  const selected = new Set<string>();
  let listOpen = true;
  let editorFocusRequested = false;
  let sheetCleanup: (() => void) | null = null;
  const surface = new Set<() => void>();
  const live = byId('sync-live');
  const search = byId<HTMLInputElement>('list-search');
  const sheet = byId('list-sheet');
  containOverlayTab(sheet, () => !sheet.hidden);
  const sheetMark = byId('list-sheet-mark');
  const sheetTitle = byId('list-sheet-title');
  const sheetActions = byId('list-sheet-actions');
  bindMenuHover(sheetActions);

  const nav: MobileNav = {
    get listOpen() {
      return listOpen;
    },
    showList() {
      listOpen = true;
      for (const fn of surface) fn();
    },
    hideList() {
      listOpen = false;
      closeSheet();
      for (const fn of surface) fn();
    },
    takeEditorFocusRequest() {
      const requested = editorFocusRequested;
      editorFocusRequested = false;
      return requested;
    },
    exitOverlay() {
      if (sheet.hidden === false) {
        closeSheet();
        return true;
      }
      if (selecting) {
        setSelecting(false);
        return true;
      }
      if (searching) {
        setSearching(false);
        return true;
      }
      if (cwd) {
        cwd = parentPath(cwd);
        render();
        return true;
      }
      return false;
    },
    onSurface(fn: () => void) {
      surface.add(fn);
    },
  };

  byId('list-back').addEventListener('click', () => {
    nav.exitOverlay();
    paintChrome();
    render();
  });
  byId('list-search-btn').addEventListener('click', () => setSearching(true));
  search.addEventListener('input', () => {
    searchQuery = search.value.trim();
    render();
  });
  byId('list-sync').addEventListener('click', libraryAction(() => {
    if(syncLocal())return;
    if (session.requestSync() === 'ask-retry') {
      dialogs.ask(t('syncFailed'), session.syncErrorCause(), t('retry'), () => void session.sync());
    }
  }));
  byId('list-folder').addEventListener('click', libraryAction(() => dialogs.newFolder(cwd)));
  byId('list-select').addEventListener('click', libraryAction(() => setSelecting(!selecting)));
  byId('list-select-all').addEventListener('click', toggleSelectAll);
  byId('list-delete').addEventListener('click', askMultiDelete);
  byId('list-create').addEventListener('click', libraryAction(() => dialogs.newNote(cwd)));
  byId('list-title').addEventListener('click', () => {
    if (!cwd || searching || selecting) return;
    showJumpSheet();
  });
  sheet.querySelector('.list-sheet-mask')!.addEventListener('click', closeSheet);

  function setSearching(on: boolean): void {
    searching = on;
    if (!on) {
      searchQuery = '';
      search.value = '';
    } else {
      selecting = false;
      selected.clear();
    }
    paintChrome();
    render();
    if (on) search.focus();
  }

  function setSelecting(on: boolean): void {
    selecting = on;
    selected.clear();
    if (on) {
      searching = false;
      searchQuery = '';
      search.value = '';
    }
    paintChrome();
    render();
  }

  function visibleItems(): VaultItem[] {
    const { items } = session.snapshot();
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return items.filter((item) => {
        const label = item.isDir ? item.name : displayName(item.name);
        if (!label.toLowerCase().includes(q)) return false;
        return item.isDir || /\.md$/i.test(item.name);
      });
    }
    return items.filter((item) => parentPath(item.rel) === cwd && (item.isDir || /\.md$/i.test(item.name)));
  }

  function toggleSelectAll(): void {
    const all = visibleItems();
    const allSelected = all.length > 0 && all.every((item) => selected.has(item.rel));
    if (allSelected) selected.clear();
    else all.forEach((item) => selected.add(item.rel));
    paintChrome();
    render();
  }

  function toggleSelected(rel: string): void {
    if (selected.has(rel)) selected.delete(rel);
    else selected.add(rel);
    paintChrome();
    render();
  }

  function askMultiDelete(): void {
    if (selected.size === 0) return;
    const rels = [...selected];
    dialogs.ask(t('deleteN', { n: rels.length }), t('deleteFolderHint'), t('delete'), () => void runDelete(rels), true);
  }

  async function runDelete(rels: string[]): Promise<void> {
    const result = await session.deleteRels(rels);
    if (!result.ok) {
      const unsaved = result.reason === 'unsaved';
      dialogs.ask(t('deleteFailed'), result.message, unsaved ? t('gotIt') : t('retry'), () => {
        if (!unsaved) void runDelete(rels);
      });
      return;
    }
    setSelecting(false);
  }

  function paintChrome(): void {
    const root = byId('nav-mobile');
    root.classList.toggle('searching', searching);
    root.classList.toggle('selecting', selecting);
    const overlay = searching || selecting;
    const atRoot = cwd === '' && !overlay;
    const back = byId('list-back');
    back.hidden = atRoot;
    const closeMode = overlay;
    back.querySelector('.list-back-icon')!.toggleAttribute('hidden', closeMode);
    back.querySelector('.list-close-icon')!.toggleAttribute('hidden', !closeMode);
    back.setAttribute('aria-label', closeMode ? t('close') : t('back'));

    byId('list-sync').hidden = overlay;
    byId('list-folder').hidden = overlay;
    byId('list-search-btn').hidden = overlay;
    byId('list-select').hidden = overlay;
    byId('list-select').setAttribute('aria-pressed', selecting ? 'true' : 'false');
    const all = visibleItems();
    const allSelected = all.length > 0 && all.every((item) => selected.has(item.rel));
    const selectAll = byId<HTMLButtonElement>('list-select-all');
    selectAll.hidden = !selecting;
    selectAll.textContent = allSelected ? t('deselectAll') : t('selectAll');
    byId('list-delete').hidden = !selecting || selected.size === 0;
    byId('list-create').hidden = overlay;

    if (searching) return;
    const title = byId('list-title');
    title.textContent = cwd ? displayName(entryName(cwd)) : t('notes');
    title.title = cwd ? t('jumpTo') : '';
  }

  function folderCaption(rel: string, items: VaultItem[]): string {
    const kids = items.filter((item) => parentPath(item.rel) === rel);
    const files = kids.filter((item) => !item.isDir && /\.md$/i.test(item.name)).length;
    const folders = kids.filter((item) => item.isDir).length;
    if (files === 0 && folders === 0) return t('emptyFolderCaption');
    const parts: string[] = [];
    if (files) parts.push(t('nNotes', { n: files }));
    if (folders) parts.push(t('nFolders', { n: folders }));
    return parts.join(' · ');
  }

  function render(): void {
    const active = document.activeElement;
    const rel = active instanceof HTMLElement && active.matches(":focus-visible") && byId('list-body').contains(active)
      ? active.dataset.rel : null;
    renderContent();
    if (rel != null && listOpen && !editorFocusRequested && document.activeElement === document.body) {
      const rows = [...byId('list-body').querySelectorAll<HTMLElement>('button[data-rel]')];
      const target = rows.find(el => el.dataset.rel === rel) ?? rows[0] ??
        (!byId('list-back').hidden ? byId('list-back') : byId('list-search-btn'));
      if (!target.closest('[hidden], [inert]') && target.getClientRects().length) target.focus();
    }
  }

  function renderContent(): void {
    if (libraryId !== session.localLibraryId || (wasPreview && !session.previewing)) {
      libraryId = session.localLibraryId;
      selected.clear();
      selecting = false;
      closeSheet();
      cwd = '';
      searching = false;
      searchQuery = '';
      search.value = '';
    }
    wasPreview = session.previewing;
    const { items, syncState, syncText } = session.snapshot();
    if (session.previewing && cwd && !items.some((item) => item.isDir && item.rel === cwd)) cwd = '';
    if (cwd && !items.some((item) => item.isDir && item.rel === cwd)) {
      while (cwd && !items.some((item) => item.isDir && item.rel === cwd)) cwd = parentPath(cwd);
    }
    paintSyncButton(byId<HTMLButtonElement>('list-sync'), session.localLibraryId?'idle':syncState, live, session.localLibraryId?'':syncText);
    paintChrome();

    const body = byId('list-body');
    body.replaceChildren();

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const hits = items
        .filter((item) => {
          const label = item.isDir ? item.name : displayName(item.name);
          if (!label.toLowerCase().includes(q)) return false;
          return item.isDir || /\.md$/i.test(item.name);
        })
        .sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          const an = a.isDir ? a.name : displayName(a.name);
          const bn = b.isDir ? b.name : displayName(b.name);
          return compareNoteNames(an, bn, a.rel, b.rel);
        });
      const folders = hits.filter((item) => item.isDir);
      const files = hits.filter((item) => !item.isDir);
      if (folders.length === 0 && files.length === 0) {
        body.append(emptyLine(t('noMatches')));
        return;
      }
      if (folders.length) body.append(card(folders.map((folder, i) => folderRow(folder, items, i < folders.length - 1))));
      if (files.length) body.append(card(files.map((file, i) => noteRow(file, i < files.length - 1))));
      return;
    }

    const folders = items
      .filter((item) => item.isDir && parentPath(item.rel) === cwd)
      .sort((a, b) => compareNoteNames(a.name, b.name, a.rel, b.rel));
    const files = items
      .filter((item) => !item.isDir && /\.md$/i.test(item.name) && parentPath(item.rel) === cwd)
      .sort((a, b) => compareNoteNames(displayName(a.name), displayName(b.name), a.rel, b.rel));

    if (folders.length === 0 && files.length === 0) {
      body.append(emptyLine(cwd ? t('emptyFolderCaption') : t('emptyMobile')));
      return;
    }

    if (folders.length) body.append(card(folders.map((folder, i) => folderRow(folder, items, i < folders.length - 1))));
    if (files.length) body.append(card(files.map((file, i) => noteRow(file, i < files.length - 1))));
  }

  function emptyLine(text: string): HTMLParagraphElement {
    const message = document.createElement('p');
    message.className = 'list-empty';
    message.textContent = text;
    return message;
  }

  function card(rows: HTMLElement[]): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'list-card';
    wrap.append(...rows);
    return wrap;
  }

  function folderRow(folder: VaultItem, items: VaultItem[], divide: boolean): HTMLButtonElement {
    const button = rowButton();
    button.classList.add('folder');
    button.dataset.rel = folder.rel;
    if (divide) button.classList.add('divide');
    if (selecting) {
      button.setAttribute('aria-pressed', selected.has(folder.rel) ? 'true' : 'false');
      button.append(checkBox(), copy(folder.name, folderCaption(folder.rel, items)));
      button.addEventListener('click', () => {
        toggleSelected(folder.rel);
      });
      return button;
    }
    button.append(mark(FOLDER_ICON, 'folder'), copy(folder.name, folderCaption(folder.rel, items)), chevron());
    button.addEventListener('click', () => {
      cwd = folder.rel;
      paintChrome();
      render();
    });
    bindLongPress(button, () => showItemSheet(folder));
    bindContextKey(button, folder);
    return button;
  }

  function requestOpen(rel: string): void {
    editorFocusRequested = document.activeElement?.matches(":focus-visible") ?? false;
    void session.open(rel);
  }

  function noteRow(file: VaultItem, divide: boolean): HTMLButtonElement {
    const button = rowButton();
    button.dataset.rel = file.rel;
    if (divide) button.classList.add('divide');
    if (selecting) {
      button.setAttribute('aria-pressed', selected.has(file.rel) ? 'true' : 'false');
      button.append(checkBox(), copy(displayName(file.name)));
      button.addEventListener('click', () => {
        toggleSelected(file.rel);
      });
      return button;
    }
    button.append(mark(NOTE_ICON, 'note'), copy(displayName(file.name)));
    button.addEventListener('click', () => {
      requestOpen(file.rel);
    });
    bindLongPress(button, () => showItemSheet(file));
    bindContextKey(button, file);
    return button;
  }

  function rowButton(): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-row';
    return button;
  }

  function mark(svg: string, kind: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = `list-mark ${kind}`;
    span.innerHTML = svg;
    return span;
  }

  function copy(name: string, sub?: string): HTMLSpanElement {
    const col = document.createElement('span');
    col.className = 'list-copy';
    const title = document.createElement('span');
    title.className = 'list-name';
    title.textContent = name;
    col.append(title);
    if (sub) {
      const caption = document.createElement('span');
      caption.className = 'list-sub';
      caption.textContent = sub;
      col.append(caption);
    }
    return col;
  }

  function chevron(): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = 'list-chev';
    span.innerHTML = CHEVRON_ICON;
    return span;
  }

  function bindContextKey(button: HTMLButtonElement, item: VaultItem): void {
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        showItemSheet(item);
      }
    });
  }

  function closeSheet(): void {
    sheet.hidden = true;
    if (sheetCleanup) {
      sheetCleanup();
      sheetCleanup = null;
    }
    sheetActions.replaceChildren();
  }

  function openSheet(title: string, kind: 'folder' | 'note', rows: Array<{
    label: string;
    icon: string;
    action: () => void;
    danger?: boolean;
  }>): void {
    closeSheet();
    sheetMark.className = `list-sheet-mark ${kind}`;
    sheetMark.innerHTML = kind === 'folder' ? FOLDER_ICON : NOTE_ICON;
    sheetTitle.textContent = title;
    for (const row of rows) {
      const button = document.createElement('button');
      button.type = 'button';
      if (row.danger) button.classList.add('danger');
      const icon = document.createElement('span');
      icon.className = 'sic';
      icon.innerHTML = row.icon;
      const label = document.createElement('span');
      label.textContent = row.label;
      button.append(icon, label);
      button.addEventListener('click', () => {
        closeSheet();
        row.action();
      });
      sheetActions.append(button);
    }
    revealSheet();
  }

  function revealSheet(restore?: () => void): void {
    const trigger = document.activeElement;
    const changed: HTMLElement[] = [];
    // The touch sheet is a custom modal. Inert everything outside its ancestor path.
    for (let node: HTMLElement | null = sheet; node?.parentElement; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          changed.push(sibling);
        }
      }
      if (node.parentElement === document.body) break;
    }
    sheet.hidden = false;
    (sheet.querySelector<HTMLElement>('.picker-cancel') ?? sheetTitle).focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSheet();
      }
    };
    document.addEventListener('keydown', onKey);
    sheetCleanup = () => {
      document.removeEventListener('keydown', onKey);
      for (const element of changed) element.inert = false;
      restore?.();
      if (trigger instanceof HTMLElement && trigger.isConnected && !trigger.closest('[hidden], [inert]')) trigger.focus();
    };
  }

  function showJumpSheet(): void {
    const parts = cwd.split('/').filter(Boolean);
    if (parts.length === 0) return;
    closeSheet();
    const menu = sheet.querySelector('.list-sheet-card')!;
    const picker = document.createElement('div');
    picker.className = 'note-panel note-dialog note-picker';
    picker.setAttribute('role', 'dialog');
    picker.setAttribute('aria-modal', 'true');
    picker.setAttribute('aria-labelledby', 'jump-title');
    picker.innerHTML = `
      <div class="picker-head">
        <button type="button" class="ibtn picker-cancel" aria-label="${t('close')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg>
        </button>
        <div class="picker-title" id="jump-title">${t('jumpTo')}</div>
      </div>
      <div class="picker-hero">
        <span class="mIco">${FOLDER_ICON}</span>
        <div class="mCol"><div class="mName"></div><div class="mSub">${t('currentLocation')}</div></div>
      </div>
      <div class="mDivider"></div><div class="picker-list"></div>`;
    picker.querySelector('.mName')!.textContent = parts[parts.length - 1];
    picker.querySelector('.picker-cancel')!.addEventListener('click', closeSheet);
    const list = picker.querySelector('.picker-list')!;
    [t('notes'), ...parts.slice(0, -1)].forEach((name, depth) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'mvRow';
      row.innerHTML = `<span class="mvIco">${FOLDER_ICON}</span><span class="mvName"></span><span class="mvChev">${CHEVRON_ICON}</span>`;
      row.querySelector('.mvName')!.textContent = name;
      row.addEventListener('click', () => {
        closeSheet();
        cwd = parts.slice(0, depth).join('/');
        paintChrome();
        render();
      });
      list.append(row);
    });
    menu.replaceWith(picker);
    revealSheet(() => picker.replaceWith(menu));
  }

  function showItemSheet(item: VaultItem): void {
    if (searching || selecting) return;
    if (item.isDir) {
      openSheet(item.name, 'folder', [
        {
          label: t('enterFolder'),
          icon: FOLDER_ICON,
          action: () => {
            cwd = item.rel;
            paintChrome();
            render();
          },
        },
        {
          label: t('newNote'),
          icon: NOTE_ADD_ICON,
          action: libraryAction(() => dialogs.newNote(item.rel)),
        },
        {
          label: t('newFolder'),
          icon: FOLDER_ADD_ICON,
          action: libraryAction(() => dialogs.newFolder(item.rel)),
        },
        {
          label: t('rename'),
          icon: RENAME_ICON,
          action: libraryAction(() => askRename(item)),
        },
        {
          label: t('delete'),
          icon: TRASH_ICON,
          danger: true,
          action: libraryAction(() => askDelete(item)),
        },
      ]);
      return;
    }
    openSheet(displayName(item.name), 'note', [
      {
        label: t('open'),
        icon: OPEN_ICON,
        action: () => requestOpen(item.rel),
      },
      {
        label: t('rename'),
        icon: RENAME_ICON,
        action: libraryAction(() => askRename(item)),
      },
      {
        label: t('delete'),
        icon: TRASH_ICON,
        danger: true,
        action: libraryAction(() => askDelete(item)),
      },
    ]);
  }

  function askRename(item: VaultItem): void {
    const kind = item.isDir ? 'folder' : 'note';
    dialogs.rename(item.name, kind, async (name) => session.rename(item.rel, name));
  }

  function askDelete(item: VaultItem): void {
    const title = t('deleteNamed', { name: item.isDir ? item.name : displayName(item.name) });
    const text = item.isDir ? t('deleteFolderHint') : '';
    dialogs.ask(title, text, t('delete'), () => void runDelete([item.rel]), true);
  }

  session.subscribe(render, 'nav');

  return nav;
}
