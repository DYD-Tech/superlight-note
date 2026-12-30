/** One press belongs to the original list row, even when a menu covers it. */
export function bindLongPress(row: HTMLElement, open: () => void): void {
  let timer = 0;
  let pointer: number | null = null;
  let consumed = false;
  let x = 0, y = 0;

  function cancelPending(): void {
    window.clearTimeout(timer);
    timer = 0;
  }

  row.addEventListener('pointerdown', event => {
    cancelPending();
    if (!event.isPrimary || event.button !== 0) return;
    pointer = event.pointerId;
    consumed = false;
    x = event.clientX;
    y = event.clientY;
    timer = window.setTimeout(() => {
      timer = 0;
      if (!row.isConnected) return;
      consumed = true;
      open();
    }, 500);
  });
  row.addEventListener('pointermove', event => {
    if (timer && pointer === event.pointerId &&
        (Math.abs(event.clientX - x) > 8 || Math.abs(event.clientY - y) > 8)) cancelPending();
  });
  const end = (event: PointerEvent) => {
    if (pointer === event.pointerId) cancelPending();
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', end);
  row.addEventListener('pointerleave', end);
  row.addEventListener('lostpointercapture', end);

  // Compatibility mouse events after touchend can hit the newly opened menu.
  // Cancel only the completed long press. Touch scrolling and ordinary taps stay native.
  row.addEventListener('touchend', event => {
    if (consumed && event.cancelable) event.preventDefault();
  }, { passive: false });
  // A mouse or pen click may still target the row. Keyboard clicks have detail zero.
  row.addEventListener('click', event => {
    if (!consumed || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

/** A touch WebView can retain :hover after release even without compatibility mouse events.
 * Only a hovering pointer moving over an existing action can select its hover feedback. */
export function bindMenuHover(actions: HTMLElement): void {
  let current: HTMLElement | null = null;
  function select(next: HTMLElement | null): void {
    if (next === current) return;
    current?.removeAttribute('data-hovered');
    current = next;
    current?.setAttribute('data-hovered', '');
  }
  const clear = () => select(null);
  actions.addEventListener('pointermove', event => {
    if (event.buttons || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) {
      clear();
      return;
    }
    const target = event.target;
    select(target instanceof Element ? target.closest<HTMLElement>('button:enabled') : null);
  });
  actions.addEventListener('pointerleave', clear);
  actions.addEventListener('pointerdown', clear);
  actions.addEventListener('pointercancel', clear);
}
