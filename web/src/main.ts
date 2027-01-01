import './style.css';
import './nav-mobile.css';
import './note-overlays.css';
import { applyStaticI18n, onLocaleChange, t } from './i18n';
import { errorText } from './error-text';
import { loadPuter, type Puter } from './puter';
import { Vault } from './vault';
import { byId } from './dom';
import { LAST_NOTE_KEY, NotesSession } from './notes-session';
import { mountEditorPage } from './editor-page';
import { mountDialogs } from './dialogs';
import { mountDesktopNav } from './nav-desktop';
import { mountMobileNav } from './nav-mobile';
import type { LibraryAction } from './nav-shared';
import { mountLayout } from './layout';
import { mountWebFooters } from './account-chrome';
import { mountWebAuth } from './web-auth';
import { initWebLocale } from './web-locale';
import { createWelcomePreview } from './welcome-preview';

function start(): void {
  initWebLocale();
  document.title = t('appName');
  applyStaticI18n();
  void boot();
}

async function boot(): Promise<void> {
  const bootStatus = byId('boot');
  try {
    await mount();
    bootStatus.hidden = true;
  } catch (error) {
    bootStatus.hidden = false;
    bootStatus.dataset.kind = 'error';
    bootStatus.textContent = t('loadFailed', { error: errorText(error) });
  }
}

async function mount(): Promise<void> {
  const session = new NotesSession(createWelcomePreview());
  let disconnected = false;
  window.addEventListener('sl-puter-disconnected', () => { disconnected = true; });
  const auth = mountWebAuth(openLibrary);
  function showSignIn() {
    if (!disconnected) return auth.show();
    if (session.snapshot().dirty) session.notifyError('disconnectedDraft');
    else location.reload();
  }
  const libraryAction: LibraryAction = (action) => () => {
    if (session.previewing) showSignIn();
    else action();
  };
  const dialogs = mountDialogs(session);
  await mountEditorPage(
    session,
    libraryAction(() => session.openTitleAsName(dialogs.rename)),
  );
  let local: import("./local-library").LibraryMenu | undefined;
  const syncLocal=()=>{if(!local)return false;local.sync();return true};
  const desktop = mountDesktopNav(session, dialogs, libraryAction, syncLocal);
  const mobile = mountMobileNav(session, dialogs, libraryAction, syncLocal);
  mountLayout(session, desktop, mobile, dialogs.confirmLeaveEditor);

  const footers = mountWebFooters([byId('sidebar'), byId('nav-mobile')], session, showSignIn, byId('editor-actions'), () => local);

  async function openLibrary(puter: Puter, isMock = false): Promise<void> {
    const vault = new Vault(puter,isMock);
    await vault.ensure();
    const items = await vault.list();
    if (disconnected) {vault.close();throw Error('identity')}
    session.enterLibrary(vault, items);
    footers.showAccount(puter, isMock);

    let lastNote: string | null = null;
    try {
      lastNote = localStorage.getItem(LAST_NOTE_KEY);
    } catch {
      /* 无本地偏好也可打开笔记库。 */
    }
    if (lastNote && items.some((item) => item.rel === lastNote && !item.isDir)) await session.open(lastNote);
  }

  onLocaleChange(() => {
    applyStaticI18n();
    session.refreshLocale();
  });

  window.addEventListener('beforeunload', (event) => {
    if (!session.snapshot().dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void session.saveNow();
    }
  });

  const route = new URLSearchParams(location.search);
  if (route.get('local') === '1') {
    document.documentElement.dataset.local = 'true';
    local = await (await import('./local-library')).localLibrary(session, dialogs, () => footers.refresh());
    footers.refresh();
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/app/local-sw.js').catch(() => {
        console.warn('Offline launch unavailable');
      });
    }
  } else if (import.meta.env.DEV && route.has('mock')) {
    const { installMockPuter } = await import('./mock');
    installMockPuter();
    await openLibrary(await loadPuter(), true);
  } else if (route.get('try') !== '1') {
    auth.start(route.get('signin') === '1');
  }
  byId('app').hidden = false;
}

start();
