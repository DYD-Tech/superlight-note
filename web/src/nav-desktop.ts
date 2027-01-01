import { byId } from './dom';
import { t } from './i18n';
import { compareNoteNames } from './note-sort';
import { displayName } from './note-name';
import type { Dialogs } from './dialogs';
import { checkBox, paintSyncButton, type LibraryAction } from './nav-shared';
import type { NotesSession } from './notes-session';
import type { VaultItem } from './vault';

const SIDEBAR_KEY = 'superlight-note.sidebar-collapsed';
const EXPANDED_KEY = 'superlight-note.tree-expanded';

interface TreeNode {
  rel: string;
  name: string;
  isDir: boolean;
  children: TreeNode[];
}

export interface DesktopNav {
  collapsed: boolean;
  setCollapsed(on: boolean): void;
  toggleCollapsed(): void;
  onLayout(fn: () => void): void;
  exitSelect(): boolean;
}

/** 电脑端导航壳：Notion 风常驻侧栏。不负责窄屏，窄屏时由布局藏掉整棵树。 */
export function mountDesktopNav(
  session: NotesSession,
  dialogs: Dialogs,
  libraryAction: LibraryAction = (action) => action,
  syncLocal:()=>boolean=()=>false,
): DesktopNav {
  let collapsed = localStorage.getItem(SIDEBAR_KEY) === '1';
  let libraryId = session.localLibraryId;
  let wasPreview = session.previewing;
  let searchQuery = '';
  let selecting = false;
  const selected = new Set<string>();
  const expanded = loadExpanded();
  function persistExpanded(): void {
    if (!session.localLibraryId) saveExpanded(expanded);
  }
  const previewExpanded = new Set<string>();
  const visibleExpanded = () => session.previewing ? previewExpanded : expanded;
  let lastEnsuredRel: string | null = null;
  let menuEl: HTMLDivElement | null = null;
  let menuRow: HTMLElement | null = null;
  let menuAnchor: HTMLElement | null = null;
  let menuReturnFocus: HTMLElement | null = null;
  let menuCleanup: (() => void) | null = null;
  const live = byId('sync-live');
  const search = byId<HTMLInputElement>('tree-search');
  const listeners = new Set<() => void>();

  const nav: DesktopNav = {
    get collapsed() {
      return collapsed;
    },
    setCollapsed(on: boolean) {
      collapsed = on;
      localStorage.setItem(SIDEBAR_KEY, on ? '1' : '0');
      for (const fn of listeners) fn();
    },
    toggleCollapsed() {
      nav.setCollapsed(!collapsed);
    },
    onLayout(fn: () => void) {
      listeners.add(fn);
    },
    exitSelect() {
      if (!selecting) return false;
      setSelecting(false);
      return true;
    },
  };

  byId('sidebar-collapse').addEventListener('click', () => nav.toggleCollapsed());
  byId('new-note').addEventListener('click', libraryAction(() => dialogs.newNote()));
  byId('sync-tree').addEventListener('click', libraryAction(() => {
    if(syncLocal())return;
    if (session.requestSync() === 'ask-retry') {
      dialogs.ask(t('syncFailed'), session.syncErrorCause(), t('retry'), () => void session.sync());
    }
  }));
  byId('new-folder').addEventListener('click', libraryAction(() => dialogs.newFolder()));
  byId('select-notes').addEventListener('click', libraryAction(() => setSelecting(!selecting)));
  byId('select-all').addEventListener('click', toggleSelectAll);
  byId('delete-selected').addEventListener('click', askMultiDelete);
  search.addEventListener('input', () => {
    searchQuery = search.value.trim();
    renderTree();
  });

  function setSelecting(on: boolean): void {
    closeMenu();
    selecting = on;
    selected.clear();
    if (on) {
      search.value = '';
      searchQuery = '';
    }
    search.hidden = on;
    byId('select-notes').setAttribute('aria-pressed', on ? 'true' : 'false');
    syncToolsVisibility();
    updateSelectTools();
    renderTree();
  }

  function syncToolsVisibility(): void {
    const searching = searchQuery !== '';
    byId('new-note').hidden = selecting || searching;
    byId('sync-tree').hidden = selecting;
    byId('new-folder').hidden = selecting;
    byId('select-notes').hidden = searching;
  }

  function selectableItems(): VaultItem[] {
    return session.snapshot().items.filter((item) => item.isDir || /\.md$/i.test(item.name));
  }

  function updateSelectTools(): void {
    const all = selectableItems();
    const allSelected = all.length > 0 && all.every((item) => selected.has(item.rel));
    const selectAll = byId<HTMLButtonElement>('select-all');
    selectAll.hidden = !selecting;
    selectAll.textContent = allSelected ? t('deselectAll') : t('selectAll');
    byId('delete-selected').hidden = !selecting || selected.size === 0;
  }

  function toggleSelectAll(): void {
    const all = selectableItems();
    const allSelected = all.length > 0 && all.every((item) => selected.has(item.rel));
    if (allSelected) selected.clear();
    else all.forEach((item) => selected.add(item.rel));
    renderTree();
    updateSelectTools();
  }

  function toggleSelected(rel: string): void {
    if (selected.has(rel)) selected.delete(rel);
    else selected.add(rel);
    renderTree();
    updateSelectTools();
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

  function showTreeMessage(text: string): void {
    const tree = byId('tree');
    tree.replaceChildren();
    const message = document.createElement('p');
    message.className = 'tree-empty';
    message.textContent = text;
    tree.append(message);
  }

  function renderTree(): void {
    closeMenu();
    const active = document.activeElement;
    const row = active instanceof HTMLElement && active.matches(":focus-visible") ? active.closest('.tree-row') : null;
    const rel = row?.querySelector<HTMLElement>('.tree-page')?.dataset.rel;
    const action = active?.matches('.tree-more') ? '.tree-more' : active?.matches('.tree-chevron') ? 'button.tree-chevron' : '.tree-page';
    renderTreeContent();
    if (rel != null && document.activeElement === document.body) {
      const pages = [...byId('tree').querySelectorAll<HTMLElement>('.tree-page')];
      const match = pages.find(el=>el.dataset.rel === rel);
      const target = match?.closest('.tree-row')?.querySelector<HTMLElement>(action) ?? match ?? pages[0] ?? search;
      if (!target.closest('[hidden], [inert]') && target.getClientRects().length) target.focus();
    }
  }

  function renderTreeContent(): void {
    if (libraryId !== session.localLibraryId || (wasPreview && !session.previewing)) {
      libraryId = session.localLibraryId;
      selected.clear();
      selecting = false;
      if (libraryId) expanded.clear();
      lastEnsuredRel = null;
      search.hidden = false;
      byId('select-notes').setAttribute('aria-pressed', 'false');
      search.value = '';
      searchQuery = '';
    }
    wasPreview = session.previewing;
    const tree = byId('tree');
    tree.replaceChildren();
    const { items, currentRel, syncState, syncText } = session.snapshot();
    syncToolsVisibility();
    paintSyncButton(byId<HTMLButtonElement>('sync-tree'), session.localLibraryId?'idle':syncState, live, session.localLibraryId?'':syncText);
    updateSelectTools();

    const files = items.filter((item) => !item.isDir && /\.md$/i.test(item.name));
    const query = searchQuery.toLowerCase();

    if (query) {
      const hits = files
        .filter((file) => displayName(file.name).toLowerCase().includes(query))
        .sort((a, b) => compareNoteNames(displayName(a.name), displayName(b.name), a.rel, b.rel));
      if (hits.length === 0) {
        showTreeMessage(t('noMatches'));
        return;
      }
      for (const file of hits) {
        tree.append(treeRow({ rel: file.rel, name: displayName(file.name), isDir: false, children: [] }, 0, currentRel));
      }
      return;
    }

    const roots = buildTree(items);
    if (!session.previewing) pruneExpanded(roots);
    if (files.length === 0 && roots.length === 0) {
      showTreeMessage(t('emptyTree'));
      return;
    }

    if (currentRel !== lastEnsuredRel) {
      lastEnsuredRel = currentRel;
      if (currentRel) {
        ensureAncestors(currentRel, visibleExpanded());
        if (!session.previewing) persistExpanded();
      }
    }

    appendTree(tree, roots, 0, currentRel);
  }

  function appendTree(tree: HTMLElement, nodes: TreeNode[], depth: number, currentRel: string | null): void {
    for (const node of nodes) {
      tree.append(treeRow(node, depth, currentRel));
      if (node.isDir && node.children.length > 0 && visibleExpanded().has(node.rel)) {
        appendTree(tree, node.children, depth + 1, currentRel);
      }
    }
  }

  function toggleExpand(rel: string): void {
    const folders = visibleExpanded();
    if (folders.has(rel)) folders.delete(rel);
    else folders.add(rel);
    if (!session.previewing) persistExpanded();
    renderTree();
  }

  function treeRow(node: TreeNode, depth: number, currentRel: string | null): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'tree-row';
    row.style.paddingLeft = `${8 + depth * 16}px`;
    const hasKids = node.isDir && node.children.length > 0;
    const open = hasKids && visibleExpanded().has(node.rel);

    if (hasKids) {
      const chev = chevronButton(open);
      chev.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleExpand(node.rel);
      });
      row.append(chev);
    } else {
      row.append(chevronSpacer());
    }

    const page = document.createElement('button');
    page.type = 'button';
    page.className = 'tree-page';
    page.title = node.rel;
    page.dataset.rel = node.rel;

    if (selecting) {
      page.setAttribute('aria-pressed', selected.has(node.rel) ? 'true' : 'false');
      page.append(checkBox(), kindIcon(node.isDir), titleSpan(node.name));
      page.addEventListener('click', () => toggleSelected(node.rel));
      row.append(page);
      return row;
    }

    if (!node.isDir && currentRel === node.rel) {
      row.classList.add('active');
      page.setAttribute('aria-current', 'true');
    }
    page.append(kindIcon(node.isDir), titleSpan(node.name));
    if (node.isDir) {
      page.addEventListener('click', () => {
        if (hasKids) toggleExpand(node.rel);
      });
    } else {
      page.addEventListener('click', () => void session.open(node.rel));
    }

    // 访客欢迎页也显示三点/右键菜单；需要笔记库的操作走 libraryAction 打开登录。
    const more = moreButton();
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      if (menuEl && menuRow === more.closest('.tree-row')) {
        closeMenu();
        return;
      }
      openMenu(more, node);
    });

    more.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      openMenu(more, node);
      if (event.key === 'ArrowUp') menuEl?.querySelector<HTMLButtonElement>('button:last-child')?.focus();
    });
    row.append(page, more);
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openMenu(more, node, { x: event.clientX, y: event.clientY }, page);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        openMenu(more, node, undefined, document.activeElement === more ? more : page);
      }
    });
    return row;
  }

  function expandDir(rel: string): void {
    expanded.add(rel);
    persistExpanded();
  }

  function remapExpanded(from: string, to: string): void {
    if (from === to) return;
    const next = new Set<string>();
    for (const key of expanded) {
      if (key === from) next.add(to);
      else if (key.startsWith(`${from}/`)) next.add(`${to}${key.slice(from.length)}`);
      else next.add(key);
    }
    expanded.clear();
    for (const key of next) expanded.add(key);
    persistExpanded();
  }

  function closeMenu(restoreFocus = true): void {
    if (restoreFocus && menuEl?.contains(document.activeElement) && menuReturnFocus?.isConnected) menuReturnFocus.focus();
    menuReturnFocus = null;
    menuAnchor?.setAttribute('aria-expanded', 'false');
    menuAnchor = null;
    if (menuCleanup) {
      menuCleanup();
      menuCleanup = null;
    }
    menuEl?.remove();
    menuEl = null;
    menuRow?.classList.remove('menu-open');
    menuRow = null;
  }

  function openMenu(anchor: HTMLElement, node: TreeNode, point?: { x: number; y: number }, returnFocus = anchor): void {
    closeMenu();
    const menu = document.createElement('div');
    menu.className = 'tree-menu note-panel note-menu note-menu-anchor note-menu-actions';
    menu.setAttribute('role', 'menu');

    const add = (label: string, action: () => void, danger = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.tabIndex = -1;
      button.textContent = label;
      if (danger) button.classList.add('danger');
      button.addEventListener('click', () => {
        closeMenu();
        action();
      });
      menu.append(button);
    };
    const sep = () => {
      const line = document.createElement('hr');
      menu.append(line);
    };

    if (node.isDir) {
      add(t('newNote'), libraryAction(() => {
        expandDir(node.rel);
        dialogs.newNote(node.rel);
      }));
      add(t('newFolder'), libraryAction(() => {
        expandDir(node.rel);
        dialogs.newFolder(node.rel);
      }));
      sep();
      add(t('rename'), libraryAction(() => askRename(node)));
      add(t('copyWiki'), () => void copyWiki(node));
      sep();
      add(t('delete'), libraryAction(() => askDelete(node)), true);
    } else {
      add(t('open'), () => void session.open(node.rel));
      sep();
      add(t('copyWiki'), () => void copyWiki(node));
      sep();
      add(t('rename'), libraryAction(() => askRename(node)));
      add(t('delete'), libraryAction(() => askDelete(node)), true);
    }

    document.body.append(menu);
    const box = anchor.getBoundingClientRect();
    const originX = point ? point.x : box.right + 4;
    const originY = point ? point.y : box.top;
    const gutter = 8;
    const left = Math.max(gutter, Math.min(originX, innerWidth - menu.offsetWidth - gutter));
    const above = originY - menu.offsetHeight;
    const preferredTop = originY + menu.offsetHeight > innerHeight - gutter ? above : originY;
    const top = Math.max(gutter, Math.min(preferredTop, innerHeight - menu.offsetHeight - gutter));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    menuEl = menu;
    menuAnchor = anchor;
    menuReturnFocus = returnFocus;
    anchor.setAttribute('aria-expanded', 'true');
    menuRow = anchor.closest('.tree-row');
    menuRow?.classList.add('menu-open');

    const onDocDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menu.contains(target) || anchor.contains(target)) return;
      closeMenu(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (!menu.contains(document.activeElement) && document.activeElement !== anchor)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : index < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
        return;
      }
      if (event.key === 'Tab') closeMenu();
    };
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey);
    menuCleanup = () => {
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onKey);
    };
    menu.querySelector('button')?.focus();
  }

  function askRename(node: TreeNode): void {
    const kind = node.isDir ? 'folder' : 'note';
    dialogs.rename(node.name, kind, async (name) => {
      const nextRel = siblingRel(node.rel, name, node.isDir);
      if (node.isDir) remapExpanded(node.rel, nextRel);
      const result = await session.rename(node.rel, name);
      if (!result.ok && node.isDir) remapExpanded(nextRel, node.rel);
      return result;
    });
  }

  function askDelete(node: TreeNode): void {
    const title = t('deleteNamed', { name: node.name });
    const text = node.isDir ? t('deleteFolderHint') : '';
    dialogs.ask(title, text, t('delete'), () => {
      void (async () => {
        const result = await session.deleteRels([node.rel]);
        if (!result.ok) {
          const unsaved = result.reason === 'unsaved';
          dialogs.ask(t('deleteFailed'), result.message, unsaved ? t('gotIt') : t('retry'), () => {
            if (!unsaved) void session.deleteRels([node.rel]);
          });
        }
      })();
    }, true);
  }

  async function copyWiki(node: TreeNode): Promise<void> {
    const wiki = node.isDir ? node.rel : displayName(node.rel);
    try {
      await navigator.clipboard.writeText(`[[${wiki}]]`);
    } catch {
      dialogs.ask(t('copyFailed'), t('copyFailedHint'), t('gotIt'), () => undefined);
    }
  }

  function pruneExpanded(roots: TreeNode[]): void {
    const dirs = new Set<string>();
    const walk = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (node.isDir) {
          dirs.add(node.rel);
          walk(node.children);
        }
      }
    };
    walk(roots);
    let changed = false;
    for (const rel of [...expanded]) {
      if (!dirs.has(rel)) {
        expanded.delete(rel);
        changed = true;
      }
    }
    if (changed) persistExpanded();
  }

  session.subscribe(renderTree, 'nav');
  return nav;
}

function loadExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function saveExpanded(expanded: Set<string>): void {
  localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded]));
}

function parentRel(rel: string): string {
  const slash = rel.lastIndexOf('/');
  return slash === -1 ? '' : rel.slice(0, slash);
}

function ensureAncestors(rel: string, expanded: Set<string>): void {
  let at = parentRel(rel);
  while (at) {
    expanded.add(at);
    at = parentRel(at);
  }
}

function buildTree(items: VaultItem[]): TreeNode[] {
  const files = items.filter((item) => !item.isDir && /\.md$/i.test(item.name));
  const dirMap = new Map<string, VaultItem>();
  for (const item of items) if (item.isDir) dirMap.set(item.rel, item);
  for (const file of files) {
    let at = parentRel(file.rel);
    while (at) {
      if (!dirMap.has(at)) {
        dirMap.set(at, { rel: at, name: at.slice(at.lastIndexOf('/') + 1), isDir: true });
      }
      at = parentRel(at);
    }
  }

  const nodes = new Map<string, TreeNode>();
  const ensure = (rel: string, name: string, isDir: boolean): TreeNode => {
    let node = nodes.get(rel);
    if (!node) {
      node = { rel, name, isDir, children: [] };
      nodes.set(rel, node);
    }
    return node;
  };

  for (const dir of dirMap.values()) ensure(dir.rel, dir.name, true);
  for (const file of files) ensure(file.rel, displayName(file.name), false);

  const roots: TreeNode[] = [];
  for (const node of [...nodes.values()]) {
    const parent = parentRel(node.rel);
    if (!parent) roots.push(node);
    else nodes.get(parent)?.children.push(node);
  }

  const sortAll = (list: TreeNode[]) => {
    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return compareNoteNames(a.name, b.name, a.rel, b.rel);
    });
    for (const node of list) sortAll(node.children);
  };
  sortAll(roots);
  return roots;
}

function chevronButton(open: boolean): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tree-chevron';
  button.setAttribute('aria-label', open ? t('collapse') : t('expand'));
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', open ? 'tree-chevron-icon open' : 'tree-chevron-icon');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M6 4.5l4 3.5-4 3.5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.5');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  icon.append(path);
  button.append(icon);
  return button;
}

function chevronSpacer(): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'tree-chevron spacer';
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function kindIcon(isDir: boolean): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = isDir ? 'tree-kind-icon folder' : 'tree-kind-icon page';
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function titleSpan(name: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'tree-title';
  span.textContent = name;
  return span;
}

function moreButton(): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tree-more';
  button.title = t('more');
  button.setAttribute('aria-label', t('more'));
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  icon.setAttribute('aria-hidden', 'true');
  for (const cx of ['3.5', '8', '12.5']) {
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', '8');
    dot.setAttribute('r', '1.25');
    dot.setAttribute('fill', 'currentColor');
    icon.append(dot);
  }
  button.append(icon);
  return button;
}

function siblingRel(rel: string, rawName: string, isDir: boolean): string {
  const name = isDir ? rawName.trim() : `${rawName.trim().replace(/\.md$/i, '')}.md`;
  const parent = parentRel(rel);
  return parent ? `${parent}/${name}` : name;
}
