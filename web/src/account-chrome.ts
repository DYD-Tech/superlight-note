import type { LibraryMenu } from './local-library';
import './web-footer.css';
import footerHtml from './web-footer.html?raw';
import { applyStaticI18n, getLocale, onLocaleChange, t, type Locale } from './i18n';
import { errorText } from './error-text';
import type { Puter } from './puter';
import type { NotesSession } from './notes-session';
import { selectWebLocale } from './web-locale';

let openMenu: HTMLElement | null = null;
let openAnchor: HTMLElement | null = null;
let menuCleanup: (() => void) | null = null;

/** 独立网页版按需挂载，不要求桌面、手机两套导航都存在。 */
export function mountWebFooters(
  hosts: readonly HTMLElement[],
  session: NotesSession,
  showSignIn: () => void,
  editorActions: HTMLElement,
  library?: () => LibraryMenu | undefined,
): { refresh(): void; showAccount(puter: Puter, isMock: boolean): void } {
  let account: { puter: Puter; isMock: boolean; name: string } | null = null;
  const template = document.createElement('template');
  template.innerHTML = footerHtml;

  const editorSignIn = document.createElement('button');
  editorSignIn.type = 'button';
  editorSignIn.className = 'web-doc-sign-in';
  editorSignIn.setAttribute('aria-haspopup', 'dialog');
  editorSignIn.setAttribute('aria-controls', 'sign-in-dialog');
  const editorSignInChip = document.createElement('span');
  editorSignInChip.className = 'web-doc-sign-in-chip';
  const editorSignInIcon = template.content.querySelector('.who-avatar svg')!.cloneNode(true) as SVGElement;
  editorSignInIcon.setAttribute('aria-hidden', 'true');
  const editorSignInLabel = document.createElement('span');
  editorSignInChip.append(editorSignInIcon, editorSignInLabel);
  editorSignIn.append(editorSignInChip);
  editorSignIn.addEventListener('click', showSignIn);
  editorActions.append(editorSignIn);

  const footers = hosts.map((host) => {
    const footer = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const button = footer.querySelector<HTMLButtonElement>('.who')!;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const source = library?.();
      if (source) {
        if (openAnchor === button) return closeMenus();
        closeMenus();
        const menu = document.createElement('div');
        menu.className = 'tree-menu note-panel note-menu note-menu-anchor note-menu-actions local-menu';
        menu.setAttribute('role', 'menu');
        const tip = document.createElement('p');
        tip.textContent = source.tip();
        menu.append(tip);
        for (const [label, action] of source.items()) {
          menu.append(menuItem(label, () => { closeMenus(); action(); }));
        }
        showMenu(menu, button, 'left');
      } else if (!account) {
        closeMenus();
        showSignIn();
      } else if (openAnchor === button) {
        closeMenus();
      } else {
        openAccountMenu(button, session, account.puter);
      }
    });
    wireMenuTrigger(button);
    wireLang(footer.querySelector<HTMLButtonElement>('.lang-trigger')!);
    applyStaticI18n(footer);
    host.append(footer);
    return {
      button,
      label: footer.querySelector<HTMLElement>('.who-label')!,
      initial: footer.querySelector<HTMLElement>('.who-initial')!,
      signInIcon: footer.querySelector<SVGElement>('.who-avatar svg')!,
    };
  });

  function paintAccounts(): void {
    const source = library?.();
    const label = source ? source.label() : account
      ? account.isMock ? (getLocale() === 'zh' ? '本地模拟' : 'Local mock') : account.name || t('signedIn')
      : t('signIn');
    editorSignIn.hidden = !!source || account !== null;
    editorSignInLabel.textContent = t('signIn');
    for (const footer of footers) {
      footer.button.toggleAttribute('data-guest', !source && !account);
      footer.button.setAttribute('aria-haspopup', source || account ? 'menu' : 'dialog');
      footer.button.title = source ? label : account ? t('currentAccount') : t('signIn');
      footer.label.textContent = label;
      footer.initial.textContent = source || account ? label.charAt(0).toUpperCase() : '';
      footer.signInIcon.toggleAttribute('hidden', !!source || account !== null);
    }
  }
  window.addEventListener('sl-puter-disconnected', () => {
    if (library?.() || !account || account.isMock) return;
    account = null;
    closeMenus();
    session.disconnectCloud();
    paintAccounts();
  });
  paintAccounts();
  onLocaleChange(() => {
    closeMenus();
    paintAccounts();
  });
  return {
    refresh: paintAccounts,
    showAccount(puter, isMock) {
      const current = { puter, isMock, name: '' };
      account = current;
      paintAccounts();
      if (!isMock) {
        void readAccountName(puter).then((name) => {
          current.name = name;
          if (account === current) paintAccounts();
        });
      }
    },
  };
}

async function readAccountName(puter: Puter): Promise<string> {
  try {
    const user = await puter.auth.getUser();
    return user.username?.trim() || user.email?.trim() || '';
  } catch {
    return '';
  }
}

function wireMenuTrigger(button: HTMLButtonElement): void {
  button.addEventListener('keydown', (event) => {
    if (button.getAttribute('aria-haspopup') !== 'menu' || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (openAnchor !== button) button.click();
    if (openMenu) {
      const items = menuItems(openMenu);
      focusMenuItem(openMenu, event.key === 'ArrowUp' ? items.at(-1) : items[0]);
    }
  });
}

function wireLang(button: HTMLButtonElement): void {
  wireMenuTrigger(button);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (openAnchor === button) {
      closeMenus();
      return;
    }
    openLangMenu(button);
  });
}

function openAccountMenu(anchor: HTMLButtonElement, session: NotesSession, puter: Puter): void {
  closeMenus();
  const menu = document.createElement('div');
  menu.className = 'tree-menu note-panel note-menu note-menu-anchor note-menu-actions';
  menu.setAttribute('role', 'menu');

  menu.append(
    menuItem(getLocale() === 'zh' ? '打开本地笔记' : 'Open local notes', () => {
      closeMenus();
      window.open('/app/?local=1&lang=' + getLocale(), '_blank', 'noopener');
    }),
    menuItem(t('signOut'), () => {
      closeMenus();
      void signOut(session, puter);
    }),
      menuItem(getLocale() === 'zh' ? '笔记同步' : 'Note sync', () => {
        closeMenus();
        window.open('/sync/?lang=' + getLocale(), '_blank', 'noopener,noreferrer');
      }),
    menuItem(getLocale() === 'zh' ? '笔记迁移预览' : 'Migration preview', () => {
      closeMenus();
      window.open('/preview/?lang=' + getLocale(), '_blank', 'noopener,noreferrer');
    }),
    menuItem(t('diagnostics'), () => showDiagnostics(menu, anchor, puter), 'diagnostics'),
  );

  showMenu(menu, anchor, 'left');
}

function showDiagnostics(menu: HTMLElement, anchor: HTMLButtonElement, puter: Puter): void {
  const items = [...menu.querySelectorAll('[data-kind]')];
  const diagBtn = items.find((el) => (el as HTMLElement).dataset.kind === 'diagnostics');
  const wasFocused = document.activeElement === diagBtn;
  diagBtn?.remove();

  const line = document.createElement('hr');
  const note = document.createElement('p');
  note.className = 'menu-note';
  note.textContent = t('appId', { id: puter.appID ?? t('appIdUnknown') });

  const usage = menuItem(t('usage'), () => undefined);
  usage.dataset.kind = 'usage';
  const result = document.createElement('pre');
  result.className = 'menu-result';
  result.hidden = true;

  usage.addEventListener('click', (event) => {
    event.stopPropagation();
    void runUsage(puter, usage, result);
  });

  usage.tabIndex = -1;
  menu.append(line, note, usage, result);
  if (wasFocused) focusMenuItem(menu, usage);
  placeMenu(menu, anchor, 'left');
}

async function runUsage(puter: Puter, button: HTMLButtonElement, result: HTMLElement): Promise<void> {
  if (document.activeElement === button && openMenu) {
    focusMenuItem(openMenu, menuItems(openMenu).find((item) => item !== button));
  }
  button.disabled = true;
  result.hidden = false;
  result.textContent = t('usageQuerying');
  try {
    const appID = puter.appID ?? '';
    if (!appID) throw new Error(t('usageNoAppId'));
    result.textContent = JSON.stringify(await puter.auth.getDetailedAppUsage(appID), null, 2);
  } catch (error) {
    result.textContent = t('usageFailed', { error: errorText(error) });
  } finally {
    button.disabled = false;
  }
}

function openLangMenu(anchor: HTMLButtonElement): void {
  closeMenus();
  const menu = document.createElement('div');
  menu.className = 'tree-menu lang-menu note-panel note-menu note-menu-anchor note-menu-actions';
  menu.setAttribute('role', 'menu');
  const current = getLocale();
  menu.append(langOption('zh', current), langOption('en', current));
  showMenu(menu, anchor, 'right');
}

function langOption(value: Locale, current: Locale): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'lang-option';
  button.setAttribute('role', 'menuitemradio');
  button.setAttribute('aria-checked', value === current ? 'true' : 'false');
  button.textContent = value === 'zh' ? t('langZh') : t('langEn');
  button.addEventListener('click', () => {
    closeMenus();
    selectWebLocale(value);
  });
  return button;
}

function menuItem(label: string, action: () => void, kind?: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'menuitem');
  button.textContent = label;
  if (kind) button.dataset.kind = kind;
  button.addEventListener('click', action);
  return button;
}

function menuItems(menu: HTMLElement): HTMLButtonElement[] {
  return [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
}

function focusMenuItem(menu: HTMLElement, item?: HTMLButtonElement): void {
  for (const button of menu.querySelectorAll('button')) button.tabIndex = -1;
  item?.focus();
}

function showMenu(menu: HTMLElement, anchor: HTMLButtonElement, align: 'left' | 'right'): void {
  document.body.append(menu);
  placeMenu(menu, anchor, align);
  openMenu = menu;
  openAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');

  const onDocDown = (event: MouseEvent) => {
    const target = event.target as Node;
    if (menu.contains(target) || anchor.contains(target)) return;
    closeMenus(false);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || (!menu.contains(document.activeElement) && document.activeElement !== anchor)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenus();
      anchor.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const items = menuItems(menu);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : index < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      focusMenuItem(menu, items[next]);
    }
    if (event.key === 'Tab') {
      closeMenus();
      anchor.focus();
    }
  };
  document.addEventListener('mousedown', onDocDown, true);
  document.addEventListener('keydown', onKey);
  menuCleanup = () => {
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey);
  };
  focusMenuItem(menu, menuItems(menu)[0]);
}

function placeMenu(menu: HTMLElement, anchor: HTMLElement, align: 'left' | 'right'): void {
  const box = anchor.getBoundingClientRect();
  const gap = 7;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let left = align === 'left' ? box.left : box.right - width;
  left = Math.max(4, Math.min(left, window.innerWidth - width - 4));
  let top = box.top - gap - height;
  if (top < 4) top = Math.min(box.bottom + gap, window.innerHeight - height - 4);
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(4, top)}px`;
}

function closeMenus(restoreFocus = true): void {
  if (restoreFocus && openMenu?.contains(document.activeElement)) openAnchor?.focus();
  if (menuCleanup) {
    menuCleanup();
    menuCleanup = null;
  }
  openMenu?.remove();
  openMenu = null;
  openAnchor?.setAttribute('aria-expanded', 'false');
  openAnchor = null;
}

async function signOut(session: NotesSession, puter: Puter): Promise<void> {
  try {
    if (session.snapshot().dirty && !(await session.saveNow())) return;
    await puter.auth.signOut();
  } catch (error) {
    session.notifyError('signOutFailed', { error: errorText(error) });
    return;
  }
  location.reload();
}
