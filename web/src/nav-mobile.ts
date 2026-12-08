import { byId } from './dom';
import { collatorLocale, t } from './i18n';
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

export interface MobileNav {
  /** 当前是否盖在编辑页上面（列表在前）。 */
  listOpen: boolean;
  showList(): void;
  hideList(): void;
  exitOverlay(): boolean;
  onSurface(fn: () => void): void;
}

/** 手机端导航壳：全屏列表，点进文件夹，打开笔记后整页交给编辑页。 */
export function mountMobileNav(
  session: NotesSession,
  dialogs: Dialogs,
  libraryAction: LibraryAction = (action) => action,
): MobileNav {
  let cwd = '';
  let wasPreview = session.previewing;
  let searching = false;
  let searchQuery = '';
  let selecting = false;
  const selected = new Set<string>();
  let listOpen = true;
  const surface = new Set<() => void>();
  const live = byId('sync-live');
  const search = byId<HTMLInputElement>('list-search');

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
      for (const fn of surface) fn();
    },
    exitOverlay() {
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
    cwd = parentPath(cwd);
    render();
    paintChrome();
  });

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
      return items.filter(
        (item) => !item.isDir && /\.md$/i.test(item.name) && displayName(item.name).toLowerCase().includes(q),
      );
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
    dialogs.ask(t('deleteN', { n: rels.length }), t('deleteFolderHint'), t('delete'), () => void runDelete(rels));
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
    const atRoot = cwd === '' && !searching;
    byId('list-back').hidden = atRoot && !selecting;
    byId('list-search-btn').hidden = searching || selecting;
    byId('list-sync').hidden = selecting;
    byId('list-folder').hidden = selecting || searching;
    byId('list-select').hidden = searching;
    byId('list-select').setAttribute('aria-pressed', selecting ? 'true' : 'false');
    const all = visibleItems();
    const allSelected = all.length > 0 && all.every((item) => selected.has(item.rel));
    const selectAll = byId<HTMLButtonElement>('list-select-all');
    selectAll.hidden = !selecting;
    selectAll.textContent = allSelected ? t('deselectAll') : t('selectAll');
    byId('list-delete').hidden = !selecting || selected.size === 0;
    byId('list-create').hidden = selecting || searching;

    if (searching) return;
    const title = byId('list-title');
    title.textContent = cwd ? displayName(entryName(cwd)) : t('notes');
    title.title = cwd ? t('goUp') : '';
  }

  function folderCaption(rel: string, items: VaultItem[]): string {
    const kids = items.filter((item) => parentPath(item.rel) === rel);
    const files = kids.filter((item) => !item.isDir && /\.md$/i.test(item.name)).length;
    const folders = kids.filter((item) => item.isDir).length;
    if (files === 0 && folders === 0) return t('emptyFolderCaption');
    const parts: string[] = [];
    if (folders) parts.push(t('nFolders', { n: folders }));
    if (files) parts.push(t('nNotes', { n: files }));
    return parts.join(' · ');
  }

  function render(): void {
    if (wasPreview && !session.previewing) {
      searching = false;
      searchQuery = '';
      search.value = '';
    }
    wasPreview = session.previewing;
    const { items, currentRel, syncState, syncText } = session.snapshot();
    paintSyncButton(byId<HTMLButtonElement>('list-sync'), syncState, live, syncText);
    paintChrome();

    const body = byId('list-body');
    body.replaceChildren();

    if (searchQuery) {
      const hits = items
        .filter((item) => !item.isDir && /\.md$/i.test(item.name))
        .filter((file) => displayName(file.name).toLowerCase().includes(searchQuery.toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name, collatorLocale()));
      if (hits.length === 0) {
        body.append(emptyLine(t('noMatches')));
        return;
      }
      body.append(card(hits.map((file) => noteRow(file, currentRel))));
      return;
    }

    const folders = items
      .filter((item) => item.isDir && parentPath(item.rel) === cwd)
      .sort((a, b) => a.name.localeCompare(b.name, collatorLocale()));
    const files = items
      .filter((item) => !item.isDir && /\.md$/i.test(item.name) && parentPath(item.rel) === cwd)
      .sort((a, b) => a.name.localeCompare(b.name, collatorLocale()));

    if (folders.length === 0 && files.length === 0) {
      body.append(emptyLine(cwd ? t('emptyFolder') : t('emptyMobile')));
      return;
    }

    if (folders.length) body.append(card(folders.map((folder) => folderRow(folder, items))));
    if (files.length) body.append(card(files.map((file) => noteRow(file, currentRel))));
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

  function folderRow(folder: VaultItem, items: VaultItem[]): HTMLButtonElement {
    const button = rowButton();
    button.classList.add('folder');
    if (selecting) {
      button.setAttribute('aria-pressed', selected.has(folder.rel) ? 'true' : 'false');
      button.append(checkBox(), copy(folder.name, folderCaption(folder.rel, items)));
      button.addEventListener('click', () => toggleSelected(folder.rel));
      return button;
    }
    button.append(mark(FOLDER_ICON, 'folder'), copy(folder.name, folderCaption(folder.rel, items)), chevron());
    button.addEventListener('click', () => {
      cwd = folder.rel;
      paintChrome();
      render();
    });
    return button;
  }

  function noteRow(file: VaultItem, currentRel: string | null): HTMLButtonElement {
    const button = rowButton();
    button.dataset.rel = file.rel;
    if (!selecting && currentRel === file.rel) button.setAttribute('aria-current', 'true');
    if (selecting) {
      button.setAttribute('aria-pressed', selected.has(file.rel) ? 'true' : 'false');
      button.append(checkBox(), copy(displayName(file.name)));
      button.addEventListener('click', () => toggleSelected(file.rel));
      return button;
    }
    button.append(mark(NOTE_ICON, 'note'), copy(displayName(file.name)));
    button.addEventListener('click', () => void session.open(file.rel));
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

  session.subscribe(render, 'nav');

  return nav;
}
