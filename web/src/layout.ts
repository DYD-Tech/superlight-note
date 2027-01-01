import { byId } from './dom';
import type { DesktopNav } from './nav-desktop';
import type { MobileNav } from './nav-mobile';
import type { NotesSession } from './notes-session';

/** 与格式栏、编辑页窄屏断点同一条线：跨过时换导航壳，不改编辑页本身。 */
const NAV_MOBILE = '(max-width: 800px)';

export interface Layout {
  mobile: boolean;
  sync(): void;
}

/**
 * 网页同时挂两套导航壳，按窗宽只用一套。
 * 以后电脑端浏览器只接桌面壳，手机端只接列表壳，不必再走这一层切换。
 */
export function mountLayout(session: NotesSession, desktop: DesktopNav, mobile: MobileNav, confirmLeave: (action: () => void) => void): Layout {
  const query = window.matchMedia(NAV_MOBILE);
  let lastEpoch = session.snapshot().navEpoch;
  let listRequested = false;
  if (query.matches && session.snapshot().currentRel) mobile.hideList();

  const layout: Layout = {
    get mobile() {
      return query.matches;
    },
    sync,
  };

  function sync(): void {
    const isMobile = query.matches;
    const previousFocus = document.activeElement;
    session.setBacklinksEnabled(!isMobile);
    const listOpen = isMobile && mobile.listOpen;
    const app = byId('app');
    app.classList.toggle('shell-mobile', isMobile);
    app.classList.toggle('shell-desktop', !isMobile);
    app.classList.toggle('list-open', listOpen);
    app.classList.toggle('sidebar-collapsed', !isMobile && desktop.collapsed);

    byId('nav-mobile').hidden = !listOpen;
    byId('editor-page').hidden = listOpen;
    byId('sidebar').toggleAttribute('inert', isMobile || desktop.collapsed);
    byId<HTMLButtonElement>('sidebar-expand').hidden = isMobile || !desktop.collapsed;
    byId<HTMLButtonElement>('nav-back').hidden = !isMobile || listOpen || !session.snapshot().currentRel;

    // Layout transitions can remove the element that initiated them. Transfer
    // only that invalidated focus; don't steal a live editor or dialog focus.
    const requestedEditorFocus = isMobile && !listOpen && mobile.takeEditorFocusRequest();
    const currentFocus = document.activeElement;
    const lostRequestedFocus = requestedEditorFocus && (!currentFocus || currentFocus === document.body ||
      currentFocus.closest('[hidden], [inert]'));
    if (lostRequestedFocus || previousFocus instanceof HTMLElement && previousFocus.isConnected && app.contains(previousFocus) &&
        (previousFocus.closest('[hidden], [inert]') || !previousFocus.getClientRects().length)) {
      const current = session.snapshot().currentRel;
      const currentRow = current && listOpen
        ? byId('list-body').querySelector<HTMLElement>('[data-rel="' + CSS.escape(current) + '"]') : null;
      const candidates = listOpen ? [currentRow, byId('list-back'), byId('list-search-btn'), byId('list-create')] :
        isMobile ? [byId('nav-back')] : [byId(desktop.collapsed ? 'sidebar-expand' : 'sidebar-collapse')];
      candidates.find(el => el && !el.closest('[hidden], [inert]') && el.getClientRects().length)?.focus({preventScroll:true});
    }
  }

  session.subscribe(() => {
    const snap = session.snapshot();
    if (snap.navEpoch !== lastEpoch) {
      lastEpoch = snap.navEpoch;
      listRequested = false;
      if (snap.currentRel) mobile.hideList();
      else mobile.showList();
    }
    sync();
  }, 'nav');

  desktop.onLayout(sync);
  mobile.onSurface(sync);
  query.addEventListener('change', () => {
    if (query.matches) {
      if (session.snapshot().currentRel) mobile.hideList();
      else mobile.showList();
    } else {
      mobile.showList();
    }
    sync();
  });

  byId('sidebar-expand').addEventListener('click', () => desktop.setCollapsed(false));
  function requestList(): void {
    const action = session.leaveEditorAction();
    listRequested = action === 'wait';
    if (action === 'leave') mobile.showList();
    if (action === 'confirm') confirmLeave(() => mobile.showList());
  }

  session.subscribe(() => {
    if (listRequested && query.matches && session.leaveEditorAction() !== 'wait') requestList();
  }, 'doc');

  byId('nav-back').addEventListener('click', requestList);

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (document.querySelector('dialog[open]')) return;
      if (query.matches) {
        if (mobile.exitOverlay()) {
          sync();
          return;
        }
        if (!mobile.listOpen && session.snapshot().currentRel) {
          requestList();
          return;
        }
        return;
      }
      if (desktop.exitSelect()) return;
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === '\\') {
      if (query.matches) return;
      event.preventDefault();
      desktop.toggleCollapsed();
    }
  });

  sync();
  return layout;
}
