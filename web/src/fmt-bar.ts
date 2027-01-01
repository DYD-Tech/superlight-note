import { t, type I18nKey } from './i18n';

/* 格式栏：桌面排在正文顶栏里，窄屏整条落到屏幕底部（位置由 style.css 决定，这里只有一套按钮）。
 *
 * 格式按钮不改文本：一律调编辑器的 toggleFmt，加粗／斜体／标题／引用那套包裹与行前缀逻辑
 * 在 bundle 里（superlight-markdown-editor/src/index.js 的 toggleFormat），桌面与手机共用，
 * 宿主只负责排布、激活态、溢出收纳和软键盘弹起时的位置。
 *
 * 栏尾三枚一次性动作——撤销、重做、用标题作为文件名——和格式按钮同一套排布与收纳：
 * 放不下时一起收进「更多」，不单独钉住。撤销/重做调 bundle 的 undo/redo，
 * 能不能按由 bundle 回传的历史栈状态决定，宿主不自己判断。
 */

interface FmtItem {
  /** 传给 toggleFmt 的格式名。 */
  kind: string;
  /** 提示文字的 i18n 键，同时作为无障碍名。 */
  labelKey: I18nKey;
  /** 按钮内容：字形或内联 SVG。 */
  glyph: string;
}

/* 24 viewBox、描边 currentColor，与顶栏侧栏图标同一种画法。 */
const ICON_CODE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 7.5 5 12l4.5 4.5M14.5 7.5 19 12l-4.5 4.5"/></svg>';
const ICON_LINK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5a4.5 4.5 0 0 0 6.8.5l2.2-2.2a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2"/><path d="M14 10.5a4.5 4.5 0 0 0-6.8-.5L5 12.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/></svg>';
const ICON_QUOTE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 5.5v13M10.5 9h8M10.5 12.5h8M10.5 16h5"/></svg>';
const ICON_LIST =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6.5h9M9.5 12h9M9.5 17.5h9"/><path d="M5 6.5h.01M5 12h.01M5 17.5h.01"/></svg>';
const ICON_TASK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>';
const ICON_UNDO =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>';
const ICON_REDO =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/></svg>';
const ICON_RENAME = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M17 5.5H3.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2H17"/>
  <path d="M18.5 3.5H23m-2.25 0v17m-2.25 0H23"/>
  <path stroke-width="1.25" d="M6.8 10.4v5.2m0-2.6c0-1.45-.7-2.6-1.7-2.6S3.4 11.55 3.4 13s.7 2.6 1.7 2.6 1.7-1.15 1.7-2.6Z
    M8.9 8.4v7.2m0-2.6c0-1.45.7-2.6 1.7-2.6s1.7 1.15 1.7 2.6-.7 2.6-1.7 2.6-1.7-1.15-1.7-2.6Z
    M17 11.05c-.3-.42-.7-.65-1.25-.65-1.05 0-1.85 1.15-1.85 2.6s.8 2.6 1.85 2.6c.55 0 .95-.25 1.25-.65"/>
</svg>`;

/* 顺序按作用范围分两段：先行内（粗体…链接），再整行（标题…待办）。 */
const ITEMS: FmtItem[] = [
  { kind: 'bold', labelKey: 'fmtBold', glyph: '<b>B</b>' },
  { kind: 'italic', labelKey: 'fmtItalic', glyph: '<i>I</i>' },
  { kind: 'strike', labelKey: 'fmtStrike', glyph: '<s>S</s>' },
  { kind: 'highlight', labelKey: 'fmtHighlight', glyph: '<span class="fmt-mark">a</span>' },
  { kind: 'code', labelKey: 'fmtCode', glyph: ICON_CODE },
  { kind: 'link', labelKey: 'fmtLink', glyph: ICON_LINK },
  { kind: 'heading', labelKey: 'fmtHeading', glyph: 'H<span class="fmt-lvl"></span>' },
  { kind: 'quote', labelKey: 'fmtQuote', glyph: ICON_QUOTE },
  { kind: 'list', labelKey: 'fmtList', glyph: ICON_LIST },
  { kind: 'task', labelKey: 'fmtTask', glyph: ICON_TASK },
  { kind: 'lineNumbers', labelKey: 'fmtLineNumbers', glyph: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 6 2-1v5m-2 0h4m-4 4a2 2 0 0 1 4 0c0 2-4 2.5-4 5h4m4-12h8m-8 5h8m-8 5h8"/></svg>' },
];

/* 栏尾三枚一次性动作（不点亮、不切状态）：撤销、重做、用标题作为文件名。 */
const ACTIONS: FmtItem[] = [
  { kind: 'undo', labelKey: 'fmtUndo', glyph: ICON_UNDO },
  { kind: 'redo', labelKey: 'fmtRedo', glyph: ICON_REDO },
  { kind: 'rename', labelKey: 'fmtRename', glyph: ICON_RENAME },
];

export interface FmtState {
  [key: string]: boolean | number;
}

export interface HistoryState {
  undo: boolean;
  redo: boolean;
}

/** 栏尾三枚一次性动作，由宿主转给编辑器/笔记逻辑；与格式按钮不同，它们不是开关，没有点亮态。 */
export interface FmtBarActions {
  undo(): void;
  redo(): void;
  /** 由宿主处理「用标题作为文件名」。 */
  rename(): void;
}

export interface FmtBarHandle {
  /** 有没有打开笔记：没打开时整条栏不出现，正文也不给它留位。 */
  setEnabled(on: boolean): void;
  /** 编辑器在光标或内容变化时回传的当前格式，用来点亮按钮。 */
  setFormats(fmt: FmtState): void;
  /** 撤销/重做栈的状态，用来把按钮置灰。 */
  setHistory(state: HistoryState): void;
  /** 语言切换后重写按钮提示。 */
  refreshLabels(): void;
}

export function createFmtBar(bar: HTMLElement, toggle: (kind: string) => void, actions: FmtBarActions): FmtBarHandle {
  const narrow = window.matchMedia('(max-width: 800px)');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('format'));
  const row = document.createElement('div');
  row.className = 'fmt-row';
  const menu = document.createElement('div');
  menu.className = 'fmt-menu note-panel note-menu note-format-menu';
  menu.hidden = true;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'fmt-btn fmt-more';
  more.tabIndex = -1;
  more.textContent = '⋯';
  more.title = t('moreFormat');
  more.setAttribute('aria-label', t('moreFormat'));
  more.setAttribute('aria-expanded', 'false');
  more.hidden = true;

  /* 行内一份、弹层一份，都从同一张清单（格式 10 枚＋动作 3 枚）生成，按顺序一一对应；
     收纳只切 hidden，不搬 DOM 节点，免得两处状态对不上。 */
  const rowButtons: HTMLButtonElement[] = [];
  const menuButtons: HTMLButtonElement[] = [];

  const runAction = (kind: string): void => {
    if (kind === 'undo') actions.undo();
    else if (kind === 'redo') actions.redo();
    else actions.rename();
  };

  const makeButton = (item: FmtItem, act: boolean): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fmt-btn';
    if (act) {
      btn.dataset.act = item.kind;
      /* 撤销/重做没有可退的步骤时置灰（初始就是灰的）；改名只要栏在就能用。 */
      if (item.kind !== 'rename') btn.disabled = true;
    } else {
      btn.dataset.fmt = item.kind;
      btn.setAttribute('aria-pressed', 'false');
    }
    btn.tabIndex = -1;
    btn.title = t(item.labelKey);
    btn.setAttribute('aria-label', t(item.labelKey));
    btn.innerHTML = item.glyph;
    /* 抬手的 click 照常执行；按下时的焦点由整条栏上的 pointerdown/mousedown 拦住。 */
    btn.addEventListener('click', () => {
      if (act) runAction(item.kind);
      else toggle(item.kind);
      closeMenu();
    });
    return btn;
  };

  for (const item of [...ITEMS, ...ACTIONS]) {
    const act = ACTIONS.includes(item);
    const inRow = makeButton(item, act);
    const inMenu = makeButton(item, act);
    rowButtons.push(inRow);
    menuButtons.push(inMenu);
    row.append(inRow);
    menu.append(inMenu);
  }

  bar.append(row, more, menu);

  /* 按下时拦住按钮抢焦点（pointerdown + mousedown），编辑器继续拿着焦点，输入法才不会收。
     只靠 click 后再 focus() 已经晚了。按钮 tabIndex=-1。见安卓踩坑 §136。 */
  const keepEditorForFmt = (event: MouseEvent | PointerEvent): void => {
    if ('button' in event && event.button != null && event.button !== 0) return;
    event.preventDefault();
  };
  bar.addEventListener('pointerdown', keepEditorForFmt);
  bar.addEventListener('mousedown', keepEditorForFmt);

  let open = false;
  function availableRow(): HTMLButtonElement[] {
    return [...rowButtons, more].filter(btn => !btn.hidden && !btn.disabled);
  }
  function availableMenu(): HTMLButtonElement[] {
    return open ? menuButtons.filter(btn => !btn.hidden && !btn.disabled) : [];
  }
  function syncTabStop(): void {
    const row = availableRow();
    const focused = document.activeElement as HTMLButtonElement;
    const stop = row.includes(focused) ? focused : row.find(btn => btn.tabIndex === 0) ?? row[0];
    for (const btn of [...rowButtons, ...menuButtons, more]) btn.tabIndex = btn === stop ? 0 : -1;
  }
  bar.addEventListener('focusin', syncTabStop);
  bar.addEventListener('keydown', (event) => {
    const target = event.target as HTMLButtonElement;
    const menuActive = menu.contains(target);
    const items = menuActive ? availableMenu() : availableRow();
    if (!items.includes(target)) return;
    if (event.key === 'Tab' && menuActive) {
      closeMenu();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = items.indexOf(target);
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = event.key === 'Home' ? items[0] : event.key === 'End' ? items.at(-1)
      : items[(index + delta + items.length) % items.length];
    next?.focus();
  });

  function syncMenu(): void {
    bar.classList.toggle('fmt-open', open);
    menu.hidden = !open;
    more.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function closeMenu(): void {
    if (!open) return;
    if (menu.contains(document.activeElement)) (more.hidden ? availableRow()[0] : more)?.focus();
    open = false;
    syncMenu();
    syncTabStop();
  }

  more.addEventListener('click', (event) => {
    if (open) closeMenu();
    else {
      open = true;
      syncMenu();
      if (event.detail === 0) availableMenu()[0]?.focus();
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (open && !bar.contains(event.target as Node)) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (open && event.key === 'Escape') {
      if (bar.contains(document.activeElement)) event.preventDefault();
      closeMenu();
    }
  });

  /** 窄屏一条放不下时，把排不下的收进「更多」。宽屏这条栏宽度由内容决定，永远排得下。 */
  function layout(): void {
    for (const btn of rowButtons) btn.hidden = false;
    if (!narrow.matches) {
      more.hidden = true;
      closeMenu();
      syncTabStop();
      return;
    }
    /* 先让「更多」占位再量行宽：row 是 flex:1，这时它的宽度就是行内按钮真正可用的宽度。 */
    more.hidden = false;
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
    let used = 0;
    let fit = 0;
    for (const btn of rowButtons) {
      const next = used + (fit ? gap : 0) + btn.offsetWidth;
      if (next > row.clientWidth) break;
      used = next;
      fit += 1;
    }
    const overflow = rowButtons.slice(fit);
    for (const btn of overflow) btn.hidden = true;
    menuButtons.forEach((btn, index) => {
      btn.hidden = index < fit;
    });
    more.hidden = overflow.length === 0;
    if (more.hidden) closeMenu();
    syncTabStop();
  }

  new ResizeObserver(() => layout()).observe(bar);
  narrow.addEventListener('change', layout);
  layout();

  /* 软键盘：安卓 Chrome 靠 viewport 的 interactive-widget=resizes-content 直接缩布局视口，
     这时下面算出来是 0；iOS Safari 不缩布局视口，就用视觉视口把底栏顶上去。 */
  const viewport = window.visualViewport;
  const syncKeyboard = (): void => {
    const kb = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
    document.documentElement.style.setProperty('--kb', `${Math.round(kb)}px`);
  };
  viewport?.addEventListener('resize', syncKeyboard);
  viewport?.addEventListener('scroll', syncKeyboard);
  syncKeyboard();

  return {
    setEnabled(on: boolean) {
      bar.hidden = !on;
      if (!on) closeMenu();
      else layout();
    },
    setFormats(fmt: FmtState) {
      for (const item of ITEMS) {
        const active = fmt[item.kind] === true;
        for (const btn of [...rowButtons, ...menuButtons]) {
          if (btn.dataset.fmt !== item.kind) continue;
          btn.classList.toggle('sel', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }
      const level = typeof fmt.headingLevel === 'number' ? fmt.headingLevel : 0;
      for (const btn of [...rowButtons, ...menuButtons]) {
        if (btn.dataset.fmt !== 'heading') continue;
        const mark = btn.querySelector('.fmt-lvl');
        if (mark) mark.textContent = level > 0 ? String(level) : '';
      }
    },
    setHistory(state: HistoryState) {
      for (const btn of [...rowButtons, ...menuButtons]) {
        const disabled = btn.dataset.act === 'undo' ? !state.undo : btn.dataset.act === 'redo' ? !state.redo : false;
        if (disabled && document.activeElement === btn) (availableRow().find(item => item !== btn))?.focus();
        btn.disabled = disabled;
      }
      syncTabStop();
    },
    refreshLabels() {
      bar.setAttribute('aria-label', t('format'));
      more.title = t('moreFormat');
      more.setAttribute('aria-label', t('moreFormat'));
      const catalog = [...ITEMS, ...ACTIONS];
      for (const btn of [...rowButtons, ...menuButtons]) {
        const kind = btn.dataset.fmt || btn.dataset.act;
        const item = catalog.find((entry) => entry.kind === kind);
        if (!item) continue;
        const label = t(item.labelKey);
        btn.title = label;
        btn.setAttribute('aria-label', label);
      }
    },
  };
}
