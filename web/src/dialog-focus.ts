/** The modal already supplies native inert/background, Escape and focus restoration.
 * Keep Tab cycling inside our dialog, rather than letting it escape to browser chrome.
 * Only currently visible, enabled sequential controls participate.
 */
export function containDialogTab(dialog: HTMLDialogElement): void {
  containOverlayTab(dialog, () => dialog.open);
}

/** The touch-card host supplies inert siblings and explicit focus restoration. */
export function containOverlayTab(dialog: HTMLElement, isOpen: () => boolean): void {
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.defaultPrevented || !isOpen()) return;
    const controls = [...dialog.querySelectorAll<HTMLElement>(
      'button, input:not([type=hidden]), select, textarea, a[href], [tabindex]',
    )].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled')
      && !el.closest('[hidden], [inert]') && el.getClientRects().length > 0
      && getComputedStyle(el).visibility === 'visible');
    const first = controls[0];
    const last = controls[controls.length - 1];
    const current = document.activeElement;
    if (!first) {
      event.preventDefault();
      return;
    }
    if (!controls.includes(current as HTMLElement) || (event.shiftKey ? current === first : current === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
}
