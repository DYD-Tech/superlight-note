import { t } from './i18n';
import type { SyncState } from './notes-session';

export type LibraryAction = (action: () => void) => () => void;

export function checkBox(): HTMLSpanElement {
  const box = document.createElement('span');
  box.className = 'chk';
  box.innerHTML =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19L21 7l-1.41-1.41L9 16.17z"/></svg>';
  return box;
}

export function paintSyncButton(
  button: HTMLButtonElement,
  state: SyncState,
  live: HTMLElement,
  text: string,
): void {
  button.classList.toggle('syncing', state === 'running');
  button.classList.toggle('sync-ok', state === 'done');
  button.classList.toggle('sync-error', state === 'error');
  button.disabled = state === 'running';
  const title =
    state === 'running'
      ? t('syncing')
      : state === 'done'
        ? t('synced')
        : state === 'error'
          ? t('syncFailed')
          : t('syncNotes');
  button.title = title;
  button.setAttribute('aria-label', state === 'error' ? t('syncFailed') : t('syncNotes'));
  live.textContent = state === 'done' || state === 'error' ? text : '';
}
