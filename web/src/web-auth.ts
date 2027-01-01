import signInHtml from './web-sign-in.html?raw';
import { containDialogTab } from './dialog-focus';
import { applyStaticI18n, onLocaleChange, t, type I18nKey } from './i18n';
import { loadPuter, type Puter } from './puter';

type AuthStatus = 'loginLoading' | 'loginUnavailable' | 'signingIn' | 'signInCanceled'
  | 'signInBlocked' | 'signInFailed' | 'openingLibrary' | 'openLibraryFailed';

export function mountWebAuth(openLibrary: (puter: Puter) => Promise<void>): {
  show(): void;
  start(openSignIn?: boolean): void;
} {
  const template = document.createElement('template');
  template.innerHTML = signInHtml;
  const dialog = template.content.querySelector('dialog')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('#sign-in-confirm')!;
  const status = dialog.querySelector<HTMLElement>('#sign-in-status')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#sign-in-cancel')!;
  const title = dialog.querySelector<HTMLElement>('#sign-in-title')!;
  containDialogTab(dialog);
  applyStaticI18n(dialog);
  document.body.append(dialog);
  let puter: Puter | null = null;
  let busy = false;
  let explicitlyOpened = false;
  let message: AuthStatus | null = null;

  function paint(): void {
    let label: I18nKey = 'signInWithPuter';
    const failed = message === 'loginUnavailable' || message === 'signInBlocked'
      || message === 'signInFailed' || message === 'openLibraryFailed';
    if (failed) label = 'retry';
    confirm.textContent = t(label);
    // Do not strand keyboard focus on a control that is becoming disabled.
    if (busy && document.activeElement === confirm) cancel.focus();
    confirm.disabled = busy;
    status.textContent = message ? t(message) : '';
    status.dataset.kind = failed ? 'error' : '';
  }

  function openDialog(automatic: boolean): void {
    if (dialog.open) return;
    title.autofocus = automatic;
    cancel.autofocus = !automatic;
    paint();
    dialog.showModal();
    if (!puter && !busy) void prepare();
  }

  function show(): void {
    // A manual request (even while startup is loading) must not be replaced or
    // reopened by the automatic entry after the user dismisses it.
    explicitlyOpened = true;
    openDialog(false);
  }

  async function enter(ready: Puter): Promise<void> {
    message = 'openingLibrary';
    paint();
    try {
      await openLibrary(ready);
    } catch {
      message = 'openLibraryFailed';
      return;
    }
    message = null;
    dialog.close();
  }

  async function prepare(openSignIn = false): Promise<void> {
    if (busy) return;
    busy = true;
    message = 'loginLoading';
    paint();
    try {
      puter = await loadPuter();
      message = null;
      if (puter.auth.isSignedIn()) await enter(puter);
      else if (openSignIn && !explicitlyOpened) openDialog(true);
    } catch {
      puter = null;
      message = 'loginUnavailable';
      if (openSignIn && !explicitlyOpened) openDialog(true);
    } finally {
      busy = false;
      paint();
    }
  }

  async function signIn(ready: Puter): Promise<void> {
    busy = true;
    try {
      if (!ready.auth.isSignedIn()) {
        message = 'signingIn';
        paint();
        // 直接从按钮点击调用，保留浏览器允许打开弹窗的用户手势。
        await ready.auth.signIn();
      }
      await enter(ready);
    } catch (error) {
      const code = error && typeof error === 'object' && 'error' in error ? error.error : error;
      if (code === 'auth_window_closed') message = 'signInCanceled';
      else if (code === 'popup_blocked') message = 'signInBlocked';
      else message = 'signInFailed';
    } finally {
      busy = false;
      paint();
    }
  }

  confirm.addEventListener('click', () => {
    if (busy) return;
    if (puter) void signIn(puter);
    else void prepare();
  });
  onLocaleChange(paint);
  return { show, start: (openSignIn) => void prepare(openSignIn) };
}
