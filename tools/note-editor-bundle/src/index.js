import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, Decoration, ViewPlugin, WidgetType } from "@codemirror/view";
import { EditorState, Compartment, ChangeSet, Prec, StateEffect, StateField, Transaction } from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo as redoCommand,
  redoDepth,
  undo as undoCommand,
  undoDepth,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { GFM } from "@lezer/markdown";
import { matchFrontMatter, PropertiesWidget, propertiesTheme, yamlProperties } from "./front-matter.js";
import { lineReordering } from "./line-reorder.js";
import { noteMdParser } from "./markdown-parse.js";

/**
 * 纯文本模式带语法高亮的扩展名族。只有 html/css/js（含 ts/json 所属族）四类：
 * 前三类的解析器本就随 lang-markdown 的内联 HTML 支持进了包；json 只多约 1.8 KB。
 * 其余扩展名没有语言包，保持纯等宽。
 */
function codeLanguage(format) {
  const L = (format || "").toLowerCase();
  if (L === "js" || L === "mjs" || L === "cjs" || L === "jsx") return javascript({ jsx: L === "jsx" });
  if (L === "ts" || L === "tsx") return javascript({ typescript: true, jsx: L === "tsx" });
  if (L === "json" || L === "jsonc" || L === "json5") return json();
  if (L === "html" || L === "htm" || L === "xhtml" || L === "vue") return html();
  if (L === "css" || L === "scss" || L === "less" || L === "sass") return css();
  return null;
}

/**
 * 空笔记在 Markdown 里要长得像 Notion：标题行和正文行分开。
 * `""` / `"\n"` / 只有一行空 `# ` → 归一成 `# \n`（空标题 + 空正文），下方向键才有第二行可去。
 * 已有正文、只是没写 `# ` 的笔记不改，仍用块级「无标题」占位。
 */
function ensureMarkdownScaffold(text) {
  const raw = text ?? "";
  if (raw === "" || raw === "\n") return "# \n";
  if (/^#(?!#)[ \t]*$/.test(raw)) return "# \n";
  return raw;
}

/**
 * 标题位（用户 2026-12-07 定：标题与文件名分开）。
 * 笔记标题＝正文第一块若是 ATX 一级标题（`# 文字`）；显示时不画 `#`，可以就地编辑。
 * 没有这一行时编辑器显示浅灰「无标题」占位——占位只是画面，不写进文件。
 * 空笔记应先经 ensureMarkdownScaffold 变成 `# \n`，此时是行内占位，标题与正文各一行。
 * 返回 `{ line, title, markEnd, empty }`：`line` 是标题位所在行（YAML 后可留空行），
 * `title` 表示这行确实是 `# ` 一级标题，`markEnd` 是 `#` 与其后空格结束的位置，
 * `empty` 表示标题行存在但没有文字。
 *
 * 只认 ATX：setext（文字下面画 ===）的画线行是独立一行，藏掉它会在标题下留一行空白，
 * 所以首块是 setext 一级标题时仍按普通一级标题渲染，标题位显示占位。
 */
function titleSlot(doc, fm) {
  let line = doc.lineAt(fm ? Math.min(fm.to, doc.length) : 0);
  while (fm?.fence === "---" && /^[ \t]*$/.test(line.text) && line.number < doc.lines) {
    line = doc.line(line.number + 1);
  }
  const open = /^#(?!#)(?:[ \t]+|$)/.exec(line.text);
  if (!open) {
    return { line, title: false, markEnd: line.from, empty: false };
  }
  let markEnd = line.from + open[0].length;
  while (markEnd < line.to && /[ \t]/.test(line.text[markEnd - line.from])) markEnd++;
  return { line, title: true, markEnd, empty: markEnd >= line.to };
}

function extractWikiLinks(src) {
  const out = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(src || ""))) {
    const inner = m[1];
    let id = null;
    let title = inner;
    const bar = inner.indexOf("|");
    if (bar > 0 && bar < inner.length - 1) {
      id = inner.slice(0, bar).trim();
      title = inner.slice(bar + 1).trim() || id;
    }
    out.push({ raw: inner, id, title, from: m.index, to: m.index + m[0].length });
  }
  return out;
}

// Index actual [[wiki]] links, not examples in code or text in the metadata block.
function wikiTargets(src) {
  const body = matchFrontMatter(src)?.body ?? src ?? "";
  const tree = noteMdParser.parse(body);
  const skip = [];
  tree.iterate({
    enter(node) {
      if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "InlineCode") {
        skip.push([node.from, node.to]);
      }
    },
  });
  const blocked = (from, to) => skip.some(([a, b]) => from < b && to > a);
  const targets = new Set();
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(body))) {
    if (blocked(m.index, m.index + m[0].length)) continue;
    targets.add(m[1]);
  }
  return [...targets];
}

/**
 * Syntax colors for source mode — never underline (defaultHighlightStyle underlines links).
 * Strikethrough uses line-through (删除线), not underline.
 * fallback:false so defaults cannot re-add underline.
 * Colors follow light/dark so markers stay readable on soft dark paper.
 */
function noteHighlightStyle(dark) {
  const mute = dark ? "#8b939e" : "#888888";
  const comment = dark ? "#7d8590" : "#6a737d";
  return HighlightStyle.define([
    { tag: tags.heading, fontWeight: "700", textDecoration: "none" },
    { tag: tags.heading1, fontWeight: "700", textDecoration: "none" },
    { tag: tags.heading2, fontWeight: "700", textDecoration: "none" },
    { tag: tags.heading3, fontWeight: "650", textDecoration: "none" },
    { tag: tags.heading4, fontWeight: "650", textDecoration: "none" },
    { tag: tags.heading5, fontWeight: "650", textDecoration: "none" },
    { tag: tags.heading6, fontWeight: "650", textDecoration: "none" },
    { tag: tags.strong, fontWeight: "700" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through", class: "cm-md-strike" },
    { tag: tags.link, textDecoration: "none", class: "cm-md-link" },
    { tag: tags.url, textDecoration: "none", class: "cm-md-link" },
    { tag: [tags.link, tags.url, tags.heading, tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], textDecoration: "none" },
    { tag: tags.monospace, fontFamily: "inherit" },
    { tag: tags.contentSeparator, color: mute },
    { tag: tags.meta, color: mute },
    { tag: tags.comment, color: comment, fontStyle: "italic" },
    { tag: tags.processingInstruction, color: mute },
  ]);
}

/** Code highlight for plain notepad — light paper uses the default, dark follows GitHub-ish colors. */
function codeHighlightStyle(dark) {
  if (!dark) return defaultHighlightStyle;
  return HighlightStyle.define([
    { tag: tags.comment, color: "#8b949e", fontStyle: "italic" },
    { tag: tags.lineComment, color: "#8b949e", fontStyle: "italic" },
    { tag: tags.blockComment, color: "#8b949e", fontStyle: "italic" },
    { tag: tags.docComment, color: "#8b949e", fontStyle: "italic" },
    { tag: tags.keyword, color: "#ff7b72" },
    { tag: tags.controlKeyword, color: "#ff7b72" },
    { tag: tags.operatorKeyword, color: "#ff7b72" },
    { tag: tags.moduleKeyword, color: "#ff7b72" },
    { tag: tags.definitionKeyword, color: "#ff7b72" },
    { tag: tags.string, color: "#a5d6ff" },
    { tag: tags.special(tags.string), color: "#a5d6ff" },
    { tag: tags.number, color: "#79c0ff" },
    { tag: tags.bool, color: "#ff7b72" },
    { tag: tags.null, color: "#ff7b72" },
    { tag: tags.operator, color: "#ff7b72" },
    { tag: tags.punctuation, color: "#c9d1d9" },
    { tag: tags.paren, color: "#c9d1d9" },
    { tag: tags.squareBracket, color: "#c9d1d9" },
    { tag: tags.brace, color: "#c9d1d9" },
    { tag: tags.name, color: "#e6edf3" },
    { tag: tags.variableName, color: "#e6edf3" },
    { tag: tags.propertyName, color: "#79c0ff" },
    { tag: tags.attributeName, color: "#79c0ff" },
    { tag: tags.className, color: "#ffa657" },
    { tag: tags.typeName, color: "#ffa657" },
    { tag: tags.namespace, color: "#ffa657" },
    { tag: tags.macroName, color: "#d2a8ff" },
    { tag: tags.function(tags.variableName), color: "#d2a8ff" },
    { tag: tags.definition(tags.variableName), color: "#ffa657" },
    { tag: tags.literal, color: "#a5d6ff" },
    { tag: tags.regexp, color: "#a5d6ff" },
    { tag: tags.meta, color: "#8b949e" },
    { tag: tags.invalid, color: "#ffa198" },
  ]);
}

function isDarkUi() {
  try {
    if (document.documentElement.getAttribute("data-theme") === "dark") return true;
    if (document.documentElement.getAttribute("data-theme") === "light") return false;
    const scheme = getComputedStyle(document.documentElement).colorScheme || "";
    if (scheme.includes("dark")) return true;
    if (scheme.includes("light")) return false;
  } catch { /* ignore */ }
  return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

/** Toggle the Nth task-list checkbox in markdown source (0-based). */
function toggleNthTask(src, index) {
  const text = src ?? "";
  let seen = 0;
  const re = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    if (seen === index) {
      const next = m[2] === " " ? "x" : " ";
      lines[i] = lines[i].replace(re, `$1[${next}]`);
      return lines.join("\n");
    }
    seen++;
  }
  return text;
}

function toggleTaskOnLine(view, lineFrom) {
  const line = view.state.doc.lineAt(lineFrom);
  const re = /\[([ xX])\]/;
  const m = re.exec(line.text);
  if (!m) return false;
  const from = line.from + m.index + 1;
  const next = m[1] === " " ? "x" : " ";
  view.dispatch({ changes: { from, to: from + 1, insert: next } });
  return true;
}

class TaskCheckboxWidget extends WidgetType {
  constructor(checked, lineFrom) {
    super();
    this.checked = checked;
    this.lineFrom = lineFrom;
  }

  eq(other) {
    return other.checked === this.checked && other.lineFrom === this.lineFrom;
  }

  toDOM(view) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "cm-md-task";
    box.title = "Toggle task";
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleTaskOnLine(view, this.lineFrom);
    });
    return box;
  }

  ignoreEvent() {
    return false;
  }
}

/** Inactive list lines show the preview's bullet/number instead of the raw mark. */
class ListMarkWidget extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }

  eq(other) {
    return other.text === this.text;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-li-mark";
    span.textContent = this.text;
    return span;
  }
}

/**
 * 点「无标题」：光标进标题位。还没有 `# ` 时先插入空标题行并留出正文行（`# \n`），
 * 这样标题和正文是两个位置——对标 Notion。不要只插 `# ` 不换行，否则正文没地方点。
 */
function focusTitlePlaceholder(view) {
  view.focus();
  const doc = view.state.doc;
  const slot = titleSlot(doc, matchFrontMatter(doc.toString()));
  if (!slot.title) {
    view.dispatch({
      changes: { from: slot.line.from, insert: "# \n" },
      selection: { anchor: slot.line.from + 2 },
      userEvent: "input",
    });
    return;
  }
  // 只有标题一行时补一个空正文行，避免下方向键跑到行尾画出异常大光标。
  if (slot.line.number >= doc.lines) {
    view.dispatch({
      changes: { from: slot.line.to, insert: "\n" },
      selection: { anchor: slot.markEnd },
      userEvent: "input",
    });
    return;
  }
  view.dispatch({ selection: { anchor: slot.markEnd } });
}

/**
 * 块级「无标题」占位：首行还不是 `# ` 时浮在正文上方（画面，不进文档）。
 * 空 `# ` 标题行改用 CSS ::before，不再挂行内 widget，避免光标把字挤开。
 * 点占位见 focusTitlePlaceholder。
 */
class TitlePlaceholderWidget extends WidgetType {
  constructor(pos) {
    super();
    this.pos = pos;
  }

  eq(other) {
    return other.pos === this.pos;
  }

  toDOM(view) {
    const el = document.createElement("div");
    el.className = "cm-md-title-ph cm-md-title-ph-block";
    el.textContent = "无标题";
    // 控件坐标不能映射回标题位；触屏用 pointerdown（勿再叠加 touchend，会连落两次）。
    const onDown = (event) => {
      if (event.button != null && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      focusTitlePlaceholder(view);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("mousedown", onDown);
    return el;
  }

  ignoreEvent() {
    return true;
  }
}

const noBacklinks = { items: [], open: null };
const setBacklinksEffect = StateEffect.define();
const backlinkData = StateField.define({
  create: () => noBacklinks,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setBacklinksEffect)) return effect.value;
    }
    return value;
  },
});

// Multiline replacements and block widgets must be supplied directly, not by a viewport plugin.
function frontMatterView(doc, documentKey, backlinks) {
  const fm = matchFrontMatter(doc.toString());
  const properties = fm?.fence === "---" ? yamlProperties(fm.yaml) : null;
  if (!properties && !backlinks.items.length) {
    return { fm, documentKey, backlinks, hasPanel: false, structured: false, decorations: Decoration.none, hidden: Decoration.none };
  }
  const slot = titleSlot(doc, fm);
  const bodyStart = slot.line.from;
  const conceal = properties
    ? Decoration.replace({ block: true, inclusiveStart: true, inclusiveEnd: false }).range(0, bodyStart)
    : null;
  const ranges = conceal ? [conceal] : [];
  if (!slot.title) {
    ranges.push(Decoration.widget({
      block: true, side: -2, widget: new TitlePlaceholderWidget(bodyStart),
    }).range(bodyStart));
  }
  ranges.push(Decoration.widget({
    block: true, side: slot.title ? 1 : -1,
    widget: new PropertiesWidget(properties ? fm : null, properties ?? [], documentKey, backlinks),
  }).range(slot.title ? slot.line.to : bodyStart));
  return {
    fm, documentKey, backlinks, hasPanel: true, structured: !!properties, editableStart: slot.markEnd,
    decorations: Decoration.set(ranges, true),
    hidden: conceal ? Decoration.set([conceal]) : Decoration.none,
  };
}

const frontMatterField = StateField.define({
  create: (state) => frontMatterView(state.doc, {}, state.field(backlinkData)),
  update(value, tr) {
    if (!tr.docChanged && !tr.effects.some((effect) => effect.is(setBacklinksEffect))) return value;
    const backlinks = tr.state.field(backlinkData);
    const reset = tr.annotation(Transaction.addToHistory) === false;
    return frontMatterView(tr.newDoc, reset ? {} : value.documentKey, backlinks);
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).hidden),
  ],
});

const keepCaretInBody = EditorState.transactionFilter.of((tr) => {
  const caret = tr.newSelection.main;
  const previous = tr.startState.field(frontMatterField, false);
  if (!caret.empty || !previous?.structured || caret.head >= previous.editableStart) return tr;
  const next = tr.state.field(frontMatterField, false);
  if (!next?.structured || caret.head >= next.editableStart) return tr;
  return [tr, { selection: { anchor: next.editableStart }, sequential: true }];
});

// An ordinary Backspace at the first visible line must not delete the folded YAML.
// Explicit whole-document selections still include it.
const protectFrontMatter = EditorState.changeFilter.of((tr) => {
  const info = tr.startState.field(frontMatterField, false);
  if (!info?.structured || !tr.startState.selection.main.empty || !tr.isUserEvent("delete")) return true;
  let allowed = true;
  tr.changes.iterChangedRanges((from, to) => {
    if (from < info.editableStart && to > from) allowed = false;
  });
  return allowed;
});

function liveMarkdown() {
  return [frontMatterField, keepCaretInBody, protectFrontMatter, livePreviewPlugin()];
}

/**
 * 非编辑行的图片：把 `![alt](url)` 整段换成真图。
 * 点图不再进编辑（用户 2026-12-07 定）：改为在图右上角亮出「编辑」按钮，点它才把手感送进这一行，
 * 于是照 live preview 的既有约定塌回源码，地址能直接改。图没加载出来时保留 alt，不显示地址或错误码。
 */
class ImageWidget extends WidgetType {
  constructor(src, alt, block, title, pos) {
    super();
    this.src = src;
    this.alt = alt;
    this.block = block;
    this.title = title;
    this.pos = pos;
  }

  eq(other) {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.block === this.block &&
      other.title === this.title &&
      other.pos === this.pos
    );
  }

  toDOM(view) {
    // 外套一层盒子：图挂了就藏起 <img>、就地写一枚只带 alt 的小牌。
    // 直接给 <img> 加错误类不行——浏览器画坏图时连「裂开的图标」一起画，压不掉。
    const box = document.createElement("span");
    box.className = this.block ? "cm-md-img-box cm-md-img-box-block" : "cm-md-img-box";
    const img = document.createElement("img");
    img.className = "cm-md-img";
    img.alt = this.alt;
    // 标题挂在盒子上而不只挂在 <img>：图挂了就变成一块灰牌，<img> 被 display:none，
    // tooltip 得留在一直存在的那个元素上才看得见。
    if (this.title) {
      box.title = this.title;
      img.title = this.title;
    }
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("load", () => view.requestMeasure());
    img.addEventListener("error", () => {
      box.classList.add("cm-md-img-error");
      box.append(document.createTextNode(this.alt || "图片未加载"));
      view.requestMeasure();
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "cm-md-img-edit";
    edit.textContent = "编辑";
    edit.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      view.focus();
      view.dispatch({ selection: { anchor: this.pos }, scrollIntoView: true });
    });
    box.append(img, edit);
    ensureImageGuard(view);
    img.src = this.src;
    return box;
  }

  // 图还没回来时先按这个高度占位，滚动条长度才不会在加载后跳一大截。
  get estimatedHeight() {
    return this.block ? 200 : 24;
  }

  // 事件归我们（见 ensureImageGuard），别让编辑器把光标送进这一行。
  ignoreEvent() {
    return true;
  }
}

/**
 * 「哪张图亮着编辑按钮」是画面状态，不进文档，也不进 CodeMirror 的 state：
 * 类名挂在盒子自己身上。监听必须挂在 window 而不是盒子上——控件 DOM 在装饰重建时会被复用，
 * 控件收不到「点到别处去了」这件事；一个编辑器实例只挂一次。
 */
const imageGuardViews = new WeakSet();

function clearImageSelection(view) {
  for (const box of view.dom.querySelectorAll(".cm-md-img-selected")) {
    box.classList.remove("cm-md-img-selected");
  }
}

function ensureImageGuard(view) {
  if (imageGuardViews.has(view)) return;
  imageGuardViews.add(view);
  window.addEventListener("mousedown", (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const box = target.closest(".cm-md-img-box");
    if (!box || !view.dom.contains(box)) {
      clearImageSelection(view);
      return;
    }
    // 挡住浏览器默认的光标落点：点图不该把光标送进那一行（触摸端合成出来的 mousedown 同样走到这里）。
    event.preventDefault();
    if (target.closest(".cm-md-img-edit")) return;
    const wasSelected = box.classList.contains("cm-md-img-selected");
    clearImageSelection(view);
    if (!wasSelected) box.classList.add("cm-md-img-selected");
  });
}

/**
 * 从 `![alt](url "标题")` 里取 alt、地址与标题。三种合法写法分开读：
 * 尖括号包地址（`(<…>)`，地址里可以有空格，`>` 要写成 `\>`）取到第一个未转义的 `>` 为止；
 * 裸地址取到第一个空格或 `)` 为止，后面的 `"标题"` 不属于地址；
 * 标题跟在地址后面，用一对引号包住（CommonMark 允许双引号、单引号，`\` 可转义），浏览器显示成悬停提示。
 * 取不到返回 null，整段保持源码样子——引用式 `![alt][ref]` 要跨节点查定义，这里不做。
 * 协议只放行图片能安全加载的那几种。
 */
function imageTarget(raw) {
  const bracket = /!\[([^\]]*)\]\(\s*<((?:\\.|[^>\\])*)>/.exec(raw);
  const m = bracket ?? /!\[([^\]]*)\]\(\s*([^)\s]+)/.exec(raw);
  if (!m) return null;
  const src = (bracket ? m[2].replace(/\\(.)/g, "$1") : m[2]).trim();
  if (!src || /^(?:javascript|vbscript|file):/i.test(src)) return null;
  if (/^data:/i.test(src) && !/^data:image\//i.test(src)) return null;
  // m[0] 停在地址末尾，所以从它后面找标题：允许可选空白，再要一对配对的引号。
  const quoted = /^\s+(["'])((?:\\.|(?!\1)[^\\])*)\1/.exec(raw.slice(m.index + m[0].length));
  return { src, alt: m[1], title: quoted ? quoted[2].replace(/\\(.)/g, "$1") : "" };
}

/**
 * 链接地址能不能点。脚本类协议（javascript: 等）与 data: 一律不给点，
 * 其余原样交给宿主：`#锚点`、`./另一篇.md`、`notes/a.md` 都是宿主说了算的相对地址。
 * 取不到地址（引用式 `[文字][ref]` 的定义没解析）返回 null，链接保持不可点。
 */
function clickableHref(raw) {
  const src = (raw || "").trim();
  if (!src || /^(?:javascript|vbscript|file|data):/i.test(src)) return null;
  return src;
}

/**
 * 取一段链接文本的目标地址，只读原文、不查语法树（iterate 回调里游标是复用的，
 * 用它再走子节点会把整棵树的遍历弄坏）。
 * `<https://…>` 整段就是地址；`[文字](地址 "标题")` 取最后一个 `](` 后面那段——
 * 用最后一个是因为链接套图片 `[![图](图片)](地址)` 时前一个 `](` 属于里面那枚图。
 * 引用式 `[文字][编号]` 没有 `](`，返回 null，保持不可点（要查定义才知道地址）。
 */
function linkHref(raw) {
  const angle = /^<((?:\\.|[^>\\])*)>$/.exec(raw);
  if (angle) return clickableHref(angle[1].replace(/\\(.)/g, "$1"));
  const at = raw.lastIndexOf("](");
  if (at < 0) return null;
  const rest = raw.slice(at + 2);
  const bracket = /^<((?:\\.|[^>\\])*)>/.exec(rest);
  const bare = /^([^)\s]*)/.exec(rest);
  return clickableHref(bracket ? bracket[1].replace(/\\(.)/g, "$1") : bare ? bare[1] : "");
}

/**
 * 表格行的切分：按未转义的竖线切成单元格段，返回段区间和竖线位置。
 * 首尾竖线在 GFM 里可省，切出来的空段各去掉一个；`\|` 不算分隔。
 */
function splitPipeRow(text) {
  const segs = [];
  const pipes = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text[i] === "|") {
      segs.push([start, i]);
      pipes.push(i);
      start = i + 1;
    }
  }
  segs.push([start, text.length]);
  if (segs.length > 1 && segs[0][0] === segs[0][1]) segs.shift();
  const last = segs[segs.length - 1];
  if (segs.length > 1 && last[0] === last[1]) segs.pop();
  return { segs, pipes };
}

/** 分隔行给出列数与对齐：`:--` 左、`--:` 右、`:-:` 中、`--` 默认。 */
function readDelimiter(text, segs) {
  const aligns = [];
  for (const [a, b] of segs) {
    const cell = text.slice(a, b).trim();
    if (!/^:?-+:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : "");
  }
  return aligns;
}

/**
 * 表格形状：每行段数等于分隔行列数，且分隔行是合法的 `---` 组合，才算形状规整的表。
 * 不规整返回 null（整表保持源码）。排版和方向键跨竖线共用这把门，
 * 两处判据必须一致，否则会出现「按源码显示的表却把竖线当隐形字符跳过」。
 */
function tableShape(doc, first, last) {
  if (last - first < 2) return null;
  const rows = [];
  for (let n = first; n <= last; n++) rows.push(doc.line(n));
  const parts = rows.map((line) => splitPipeRow(line.text));
  const cols = parts[1].segs.length;
  if (cols < 1 || parts.some((p) => p.segs.length !== cols)) return null;
  const aligns = readDelimiter(rows[1].text, parts[1].segs);
  if (!aligns) return null;
  return { rows, parts, cols, aligns };
}

const measureCanvas = typeof document === "undefined" ? null : document.createElement("canvas");

/**
 * 按像素量内容宽度（canvas），中文才量得准。字号跟单元格实际渲染的 14px，
 * 表头按 500 字重量，量出来才和渲染后一致。
 */
function makeMeasurer(family) {
  const ctx = measureCanvas && measureCanvas.getContext("2d");
  const cache = new Map();
  return (text, bold) => {
    if (!ctx) return text.length * 7;
    const key = (bold ? "b" : "n") + text;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = `${bold ? 500 : 400} 14px ${family}`;
      w = ctx.measureText(text).width;
      cache.set(key, w);
    }
    return w;
  };
}

/**
 * 源码模式里的表格排版：每行是 flex 容器，每个单元格是 flex 项，列宽整表共用一组值，
 * 所以逐行独立排版也能对齐；竖线不显示（零宽留着，见下面那段），分隔行收成零高（表头下那条线由下一行的上边线给）。
 * 光标所在的那一行（编辑行）不塌：flex 网格、边线、表头底色、列宽与其余行一致，
 * 只在格子的右边缘用 CSS 补一根画出来的 `|` 充当这一行的分割线（相邻格之间那根 1px 线让位给它），
 * 结构看得见也照样直接改。分割线不能改用真实竖线字符钉上去：光标矩形按字符画出的位置算，
 * 字符一旦钉到线上，光标走到它就跳到格子另一头，和文字之间拉出大空隙。
 * 分隔行是唯一的例外——光标落到它上面时整行还原成源码，那是改对齐（`:--`/`--:`）的入口。
 * 只有形状规整的表才排——每行段数必须等于分隔行列数、分隔行必须是合法的 --- 组合，
 * 否则整表保持源码。社区的 codemirror-live-markdown 用块级 widget + 点击编辑，
 * 这里不跟：widget 会让表格变成不可直接编辑的黑块，与本插件的行级模型冲突。
 */
function addTableDecorations(doc, view, from, to, active, deco) {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.max(from, to - 1)).number;
  const shape = tableShape(doc, first, last);
  if (!shape) return;
  const { rows, parts, cols, aligns } = shape;

  const measure = makeMeasurer(getComputedStyle(view.contentDOM).fontFamily);
  const CELL_INSET = 17; // 左右内边距 8+8 加一条 1px 边线
  const widths = [];
  for (let c = 0; c < cols; c++) {
    let w = 0;
    for (let r = 0; r < rows.length; r++) {
      if (r === 1) continue;
      const [a, b] = parts[r].segs[c];
      const text = rows[r].text.slice(a, b).trim();
      w = Math.max(w, measure(text, r === 0));
    }
    widths.push(Math.min(Math.max(w, 40), 400) + CELL_INSET);
  }

  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    const isActive = active.has(line.number);
    if (r === 1) {
      if (isActive) continue; // 分隔行还原成源码才改得动对齐；平时它压成零高
      deco.push(Decoration.line({ class: "cm-md-table-sep" }).range(line.from));
      deco.push(Decoration.replace({}).range(line.from, line.to));
      continue;
    }
    let cls = "cm-md-table-row";
    if (r === 0) cls += " cm-md-table-head";
    if (r === rows.length - 1) cls += " cm-md-table-last";
    if (isActive) cls += " cm-md-table-edit";
    deco.push(Decoration.line({ class: cls }).range(line.from));
    // 竖线不用 replace 抹掉，而是留着当零宽字符（`.cm-md-td-pipe`：颜色透明、字距抵掉宽度），
    // 分割线上的 `|` 由 CSS 画（见主题里的 `.cm-md-td::after`）。
    // 用 replace 的话，格子里末尾那个空格就成了行末空格被折叠掉，光标停在竖线前一个位置时
    // 浏览器给的矩形是整个格子的右边缘（比文字右边出去一大截），看着就像光标跳去下一格；
    // 竖线留着（不占宽）之后，空格不再是行末，光标就贴在文字边上。
    // 藏字形别用字号 0：光标矩形的高度跟着该位字符的字号走，字号 0 会把光标压成 0 高、看不见。
    for (const idx of parts[r].pipes) {
      deco.push(Decoration.mark({ class: "cm-md-td-pipe" }).range(line.from + idx, line.from + idx + 1));
    }
    const pipeSet = new Set(parts[r].pipes);
    for (let c = 0; c < cols; c++) {
      let [a, b] = parts[r].segs[c];
      // 单元格区间必须严格包住里面的行内标记，否则像 `|**x**|` 这种整格都是粗体的行，
      // 两个标记区间完全相同，排序后谁在外层不确定，flex 项就可能落到内层 span 上、列宽失效。
      // 每根竖线只归一个格子，格子区间之间不重叠（重叠会让右格的 span 嵌进左格里，列宽同样失效）。
      // 归属定在「竖线归它右边那一格」：光标矩形按字符画出的位置走，竖线夹在两格的文字中间，
      // 归左格时「过了竖线」那一步仍停在左格文字尾（实测 443，和竖线前一位同一个 x，看着像没动），
      // 归右格后这一步直接落到右格内容开头，一次按键就跨一格。行尾那根没有右格可归，留给末格，
      // 否则它成了行的直接子节点，多出一个匿名 flex 项、分走一列宽度。
      // 反向（向左跨竖线）这一侧归谁都会留一次空步，由 arrowSkipPipe 的方向键补掉。
      if (pipeSet.has(a - 1)) a -= 1;
      if (c === cols - 1 && pipeSet.has(b)) b += 1;
      let style = `flex:1 1 ${widths[c]}px`;
      if (aligns[c]) style += `;text-align:${aligns[c]}`;
      let cellCls = "cm-md-td";
      if (c === 0) cellCls += " cm-md-td-first";
      if (c === cols - 1) cellCls += " cm-md-td-last";
      deco.push(
        Decoration.mark({ class: cellCls, attributes: { style } }).range(line.from + a, line.from + b)
      );
    }
  }
}

/**
 * 表格行的竖线位置：这一行若属于「排成网格的表」，把竖线分成两类返回（文档绝对坐标）——
 * `opens` 是每格开头那根（归右格），`closes` 是行尾那根（归末格，可能没有）。
 * 规整判据与排版共用 tableShape；分隔行的竖线按源码显示，不参与。
 */
function gridPipesAt(state, pos) {
  const doc = state.doc;
  const line = doc.lineAt(pos);
  const tree = syntaxTree(state);
  let tableFrom = -1;
  let tableTo = -1;
  tree.iterate({
    from: line.from,
    to: Math.max(line.from, line.to - 1),
    enter(node) {
      if (node.name === "Table") {
        // iterate 回调里的 node 是复用的临时对象，出了回调它的位置就不可信，这里只留数字
        tableFrom = node.from;
        tableTo = node.to;
        return false;
      }
    },
  });
  if (tableFrom < 0) return { opens: [], closes: null };
  const shape = tableShape(
    doc,
    doc.lineAt(tableFrom).number,
    doc.lineAt(Math.max(tableFrom, tableTo - 1)).number
  );
  if (!shape) return { opens: [], closes: null };
  const r = line.number - shape.rows[0].number;
  if (r < 0 || r >= shape.rows.length || r === 1) return { opens: [], closes: null };
  const pipes = shape.parts[r].pipes.map((i) => line.from + i);
  const last = pipes[pipes.length - 1];
  const trailing = last !== undefined && last === line.to - 1 ? last : null;
  return { opens: trailing === null ? pipes : pipes.slice(0, -1), closes: trailing };
}

/**
 * 方向键跨竖线：格子里那根竖线是零宽隐形的（见 addTableDecorations），它左右两个位置画出来的
 * 光标矩形是同一个点，按一下看着像没动。跨到竖线上时就在同一方向再走一格：
 * 向左跨每格开头那根（实测 1080.5 → 1080.5 → 763.7，中间那步空）；
 * 向右只跨行尾那根（1110 → 1110 同理，跨过就出这一行）——格首那根不跨，
 * 向右走到它右侧已经落在这一格内容的开头，本来就该停在那儿（用户 2026-12-06 定的口径）。
 * 只在形状规整、真的排成网格的表里生效；分隔行的竖线是可见源码，也不跳。
 */
function arrowSkipPipe(view, dir, extend) {
  const { state } = view;
  const range = state.selection.main;
  if (state.selection.ranges.length > 1) return false;
  // 有选区时只接管「继续往外扩」这一头（head 朝远离 anchor 的方向走）；
  // 往回收的那一头按默认逐字退，别一退退两个字符
  if (!range.empty && (range.head - range.anchor) * dir < 0) return false;
  const line = state.doc.lineAt(range.head);
  const crossed = dir > 0 ? range.head : range.head - 1;
  if (crossed < line.from || crossed >= line.to) return false;
  const pipes = gridPipesAt(state, range.head);
  if (dir < 0 ? !pipes.opens.includes(crossed) : crossed !== pipes.closes) return false;
  let pos = range.head + 2 * dir;
  if (pos < line.from) pos = line.from;
  else if (pos > line.to) {
    if (line.number === state.doc.lines) return false;
    pos = state.doc.line(line.number + 1).from;
  }
  view.dispatch({
    selection: { anchor: extend ? range.anchor : pos, head: pos },
    scrollIntoView: true,
  });
  return true;
}

const gridArrowKeymap = Prec.high(
  keymap.of([
    { key: "ArrowRight", run: (view) => arrowSkipPipe(view, 1, false) },
    { key: "ArrowLeft", run: (view) => arrowSkipPipe(view, -1, false) },
    { key: "Shift-ArrowRight", run: (view) => arrowSkipPipe(view, 1, true) },
    { key: "Shift-ArrowLeft", run: (view) => arrowSkipPipe(view, -1, true) },
  ])
);

/**
 * Live preview: lines without the cursor render like the preview — markers are
 * replaced (hidden, or swapped for a list bullet), and `![alt](url)` is swapped
 * for the picture itself (see `ImageWidget`). The line holding the cursor
 * or selection keeps its raw markers, dimmed, so they stay editable. Fenced-code
 * fences stay visible. Well-formed tables are laid out as a grid
 * on every row, including the cursor row, where the dividers between adjacent
 * cells are drawn with CSS instead of the raw pipe characters (see
 * `addTableDecorations`).
 */
function livePreviewPlugin() {
  const heading = (level) => Decoration.line({ class: "cm-md-h" + level });
  const markDim = Decoration.mark({ class: "cm-md-mark" });
  const strong = Decoration.mark({ class: "cm-md-strong" });
  const em = Decoration.mark({ class: "cm-md-em" });
  const code = Decoration.mark({ class: "cm-md-code" });
  const strike = Decoration.mark({ class: "cm-md-strike" });
  const highlight = Decoration.mark({ class: "cm-md-highlight" });
  const link = Decoration.mark({ class: "cm-md-link" });
  // 有地址的链接把地址挂在 data-href 上，点击处理器按这个属性决定跳不跳；
  // CodeMirror 里不是真的 `<a>`，浏览器自己开不了，只能靠属性认。
  const linked = (href) =>
    href ? Decoration.mark({ class: "cm-md-link", attributes: { "data-href": href } }) : link;
  const quote = Decoration.line({ class: "cm-md-quote" });
  const taskLine = Decoration.line({ class: "cm-md-taskline" });
  // 勾选后的删除线只罩文字（mark），不挂在整行上：text-decoration 挂在行上会
  // 横穿勾选框和框前空格，看着像一条线压在方框下面。真 Notion 的删除线也在
  // 文字块上、勾选框是兄弟节点（rnx 的 .notion-to-do-body）。
  const taskDone = Decoration.mark({ class: "cm-md-taskdone" });
  const listLine = Decoration.line({ class: "cm-md-listline" });
  // 空行与分割线各给一个行类，尺寸由宿主页样式表按 Notion 的值定（R:793-799、R:764-769）。
  const blank = Decoration.line({ class: "cm-md-blank" });
  const rule = Decoration.line({ class: "cm-md-hr" });

  function build(view) {
    const deco = [];
    const tables = [];
    const doc = view.state.doc;
    const { fm, structured, hasPanel } = view.state.field(frontMatterField);
    const fmTo = fm ? fm.to : -1;
    const slot = titleSlot(doc, fm);

    const active = new Set();
    for (const range of view.state.selection.ranges) {
      const start = doc.lineAt(range.from).number;
      const end = doc.lineAt(range.to).number;
      for (let n = start; n <= end; n++) active.add(n);
    }

    const taskLines = new Set();
    for (let n = 1; n <= doc.lines; n++) {
      if (/^\s*[-*+]\s+\[[ xX]\]/.test(doc.line(n).text)) taskLines.add(n);
    }

    // Wiki ranges are resolved first: lezer parses [[x]] as a Link, but the
    // wiki decorator owns those brackets, so skip Link/LinkMark/URL inside.
    const wikis = [];
    for (const { from, to } of view.visibleRanges) {
      const chunk = doc.sliceString(from, to);
      const wikiRe = /\[\[([^\]]+)\]\]/g;
      let wm;
      while ((wm = wikiRe.exec(chunk))) {
        const a = from + wm.index;
        const b = a + wm[0].length;
        if (fmTo >= 0 && a < fmTo) continue;
        wikis.push({ a, b, inner: wm[1] });
      }
    }
    const inWiki = (from, to) => wikis.some((w) => from < w.b && to > w.a);

    const marker = (from, to, eatSpace = false) => {
      const line = doc.lineAt(from);
      if (active.has(line.number)) {
        deco.push(markDim.range(from, to));
        return;
      }
      // Heading and quote marks are followed by a space; hide it too so the
      // rendered line starts flush like the preview. Emphasis marks do not
      // need this: the text touching them is already flush.
      let end = to;
      if (eatSpace) {
        while (end < line.to && /[ \t]/.test(line.text[end - line.from])) end++;
      }
      deco.push(Decoration.replace({}).range(from, end));
    };

    if (!structured && fm && fm.to > fm.from) {
      deco.push(Decoration.mark({ class: "cm-md-frontmatter" }).range(fm.from, fm.to));
    }

    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from,
        to,
        enter(node) {
          if (fmTo >= 0 && node.from < fmTo) {
            // 跳过文首块里的节点，仍进入跨过分界的父节点（包括 Document）。
            if (node.to <= fmTo) return false;
            return;
          }

          const name = node.name;
          const parent = node.node.parent ? node.node.parent.name : "";
          const lineNo = doc.lineAt(node.from).number;
          const isActive = active.has(lineNo);
          if (name === "Table") {
            addTableDecorations(doc, view, node.from, node.to, active, tables);
            return;
          }
          if (name === "FencedCode") {            // Style the whole block like the preview's code box; when the
            // cursor is elsewhere the fence lines render empty (below).
            const start = doc.lineAt(node.from).number;
            const end = doc.lineAt(Math.max(node.from, node.to - 1)).number;
            for (let n = start; n <= end; n++) {
              let cls = "cm-md-preline";
              if (n === start) cls += " cm-md-pre-first";
              if (n === end) cls += " cm-md-pre-last";
              deco.push(Decoration.line({ class: cls }).range(doc.line(n).from));
            }
            return;
          }
          if (name === "CodeInfo") {
            if (isActive) deco.push(markDim.range(node.from, node.to));
            else deco.push(Decoration.replace({}).range(node.from, node.to));
            return;
          }
          // ATX（# 号）和 setext（文字下面画 === / ---）都要认：只认 ATX 的话，
          // setext 的下划线走下面 HeaderMark 那条被藏掉，标题行却没样式——看着就是「下划线没了」。
          const m = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
          if (m) {
            const level = +m[1];
            const headLine = doc.lineAt(node.from);
            // 标题位那一行不套 h1 的字号，改套标题样式（40px/700，见主题里的 .cm-md-title）。
            if (level === 1 && slot.title && headLine.number === slot.line.number) {
              deco.push(Decoration.line({ class: "cm-md-title" }).range(headLine.from));
            } else {
              deco.push(heading(level).range(headLine.from));
            }
            return;
          }
          if (name === "HeaderMark" || name === "QuoteMark") {
            if (name === "HeaderMark" && slot.title && doc.lineAt(node.from).number === slot.line.number) {
              // 标题的 `# ` 常驻隐藏（用户 2026-12-07 定：标题不显示 #），光标停在标题行也不露出来。
              // 与正文其它标记不同：其它标记只在光标离开该行时藏，标题位没有可露出的写法。
              const line = doc.lineAt(node.from);
              let end = node.to;
              while (end < line.to && /[ \t]/.test(line.text[end - line.from])) end++;
              deco.push(Decoration.replace({}).range(node.from, end));
              return;
            }
            marker(node.from, node.to, true);
            return;
          }
          if (name === "EmphasisMark" || name === "StrikethroughMark") {
            marker(node.from, node.to);
            return;
          }
          if (name === "TaskMarker") {
            const checked = /\[[xX]\]/.test(doc.sliceString(node.from, node.to));
            deco.push(
              Decoration.widget({
                widget: new TaskCheckboxWidget(checked, doc.lineAt(node.from).from),
                side: -1,
              }).range(node.from)
            );
            // 连 `[x]` 后面那个空格一起吃：不吃的话选框与文字之间会多出 4px，
            // 勾选后的删除线也会画进这段空格里。活动行仍走下方的 markDim 原样显示。
            marker(node.from, node.to, true);
            return;
          }
          if (name === "ListMark") {
            const text = doc.sliceString(node.from, node.to);
            if (isActive) {
              deco.push(markDim.range(node.from, node.to));
            } else if (taskLines.has(lineNo)) {
              // 任务行把符号后的空格一起收掉，选框才和列表符号落在同一条缩进线上。
              const line = doc.lineAt(node.from);
              let end = node.to;
              while (end < line.to && /[ \t]/.test(line.text[end - line.from])) end++;
              deco.push(Decoration.replace({}).range(node.from, end));
            } else {
              const label = /^[-*+]$/.test(text) ? "•" : text;
              // The space after the bullet is replaced too, so the widget's
              // own margin controls the bullet-to-text gap (same in preview).
              const line = doc.lineAt(node.from);
              let end = node.to;
              while (end < line.to && /[ \t]/.test(line.text[end - line.from])) end++;
              deco.push(
                Decoration.replace({ widget: new ListMarkWidget(label) }).range(node.from, end)
              );
            }
            return;
          }
          if (name === "CodeMark") {
            // Inline backticks hide; fenced fences hide when the block is
            // inactive so the block reads like the preview, and stay dimmed
            // while the cursor is on a fence line.
            if (parent === "FencedCode") {
              if (isActive) deco.push(markDim.range(node.from, node.to));
              else deco.push(Decoration.replace({}).range(node.from, node.to));
            } else {
              marker(node.from, node.to);
            }
            return;
          }
          if (name === "Image") {
            const raw = doc.sliceString(node.from, node.to);
            const target = imageTarget(raw);
            // 链接套图片 `[![图](i)](链接)` 不做 widget：两层替换区间会重叠，CodeMirror 不允许。
            // 光标在这一行时也走源码（子节点的既有样式），跟其它标记同一套约定。
            if (target && parent !== "Link" && !isActive) {
              const imageLine = doc.lineAt(node.from);
              const standalone = imageLine.text.trim() === raw.trim();
              deco.push(
                Decoration.replace({
                  widget: new ImageWidget(target.src, target.alt, standalone, target.title, node.from),
                }).range(node.from, node.to)
              );
              return false;
            }
            return;
          }
          if (name === "LinkMark") {
            if (inWiki(node.from, node.to)) return;
            if (parent === "Image") {
              deco.push(markDim.range(node.from, node.to));
              return;
            }
            marker(node.from, node.to);
            return;
          }
          if (name === "URL") {
            if (inWiki(node.from, node.to)) return;
            // 图片地址（`![alt](url)` 里那段）只是显示成链接色，不给点：点它是编辑图片的事。
            if (parent === "Image") deco.push(link.range(node.from, node.to));
            else if (parent === "Link") marker(node.from, node.to);
            else
              deco.push(
                linked(clickableHref(doc.sliceString(node.from, node.to))).range(node.from, node.to)
              );
            return;
          }
          if (name === "Link" || name === "Autolink") {
            if (inWiki(node.from, node.to)) return;
            deco.push(linked(linkHref(doc.sliceString(node.from, node.to))).range(node.from, node.to));
            return;
          }
          if (name === "LinkTitle") {
            // 标题（`[文字](地址 "悬停提示")` 那段）不是正文：非活动行连它前面那个分隔空格一起
            // 藏掉，否则渲染出来的链接后面挂着 `"悬停提示"`。光标在这一行时按源码显示。
            const space = doc.sliceString(node.from - 1, node.from) === " " ? node.from - 1 : node.from;
            marker(space, node.to);
            return;
          }
          if (name === "StrongEmphasis") {
            deco.push(strong.range(node.from, node.to));
            return;
          }
          if (name === "Emphasis") {
            deco.push(em.range(node.from, node.to));
            return;
          }
          if (name === "InlineCode") {
            deco.push(code.range(node.from, node.to));
            return;
          }
          if (name === "Strikethrough") {
            deco.push(strike.range(node.from, node.to));
            return;
          }
          if (name === "ListItem") {
            deco.push(listLine.range(doc.lineAt(node.from).from));
            return;
          }
          if (name === "Task") {
            const line = doc.lineAt(node.from);
            deco.push(taskLine.range(line.from));
            const tm = /^\s*[-*+]\s+\[([ xX])\]/.exec(line.text);
            if (tm && tm[1] !== " " && !active.has(line.number)) {
              // 从标记与空格之后开始罩删除线，勾选框不沾（见 taskDone 的注释）。
              let start = line.from + tm[0].length;
              while (start < line.to && /[ \t]/.test(line.text[start - line.from])) start++;
              if (start < line.to) deco.push(taskDone.range(start, line.to));
            }
            return;
          }
          if (name === "Blockquote") {
            const start = doc.lineAt(node.from).number;
            const end = doc.lineAt(node.to).number;
            for (let n = start; n <= end; n++) {
              deco.push(quote.range(doc.line(n).from));
            }
            return;
          }
          if (name === "HorizontalRule") {
            deco.push(rule.range(doc.lineAt(node.from).from));
          }
        },
      });

      // 空行单独一行（`line.from === line.to`）：Notion 的空白块只占 1rem 高（R:793-799），
      // 不跟着正文行高撑满，宿主页按 .cm-md-blank 收高度。
      for (let n = doc.lineAt(from).number; n <= doc.lineAt(Math.min(to, doc.length)).number; n++) {
        const line = doc.line(n);
        if (line.from === line.to) deco.push(blank.range(line.from));
      }

      // ==highlight== (Obsidian/pandoc-style; not in GFM / lezer markdown)
      const chunk = doc.sliceString(from, to);
      const markRe = /==([^=\n]+)==/g;
      let mm;
      while ((mm = markRe.exec(chunk))) {
        const a = from + mm.index;
        const b = a + mm[0].length;
        if (fmTo >= 0 && a < fmTo) {
          continue;
        }

        marker(a, a + 2);
        deco.push(highlight.range(a + 2, b - 2));
        marker(b - 2, b);
      }
    }

    // [[wiki]] / [[id|title]]
    for (const w of wikis) {
      marker(w.a, w.a + 2);
      deco.push(link.range(w.a + 2, w.b - 2));
      marker(w.b - 2, w.b);
      deco.push(
        Decoration.mark({
          class: "cm-md-wiki",
          attributes: { "data-wiki": w.inner },
        }).range(w.a, w.b)
      );
    }

    // 标题位占位（画面，不进文档）：
    // 空标题行用行 class + CSS ::before（绝对定位），光标进去不会把「无标题」挤开；
    // 首行不是 `# ` → 仍用块级 widget 浮在正文上方。
    if (slot.title) {
      if (slot.empty) {
        deco.push(Decoration.line({ class: "cm-md-title-empty" }).range(slot.line.from));
      }
    } else if (!hasPanel) {
      deco.push(
        Decoration.widget({ widget: new TitlePlaceholderWidget(slot.line.from), side: -1 }).range(slot.line.from)
      );
    }

    // 表格的装饰是一次性按整表推的，顺序和语法树遍历交错，得连它一起排序。
    return Decoration.set(tables.length ? deco.concat(tables) : deco, true);
  }

  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = build(view);
      }
      update(u) {
        if (u.docChanged || u.viewportChanged || u.selectionSet ||
            u.startState.field(frontMatterField).hasPanel !== u.state.field(frontMatterField).hasPanel) {
          this.decorations = build(u.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

/**
 * @param {HTMLElement} parent
 * @param {{ doc?: string, kind?: "markdown"|"plain", format?: string, lineReordering?: boolean,
 *           onChange?: (text: string) => void, onFormats?: (fmt: object) => void,
 *           onOpenLink?: (t: { href: string|null, wiki: string|null, from: number }) => void }} opts
 */
function createEditor(parent, opts = {}) {
  const liveComp = new Compartment();
  // 撤销记录装进隔间：换一篇文档时重配一次（先撤掉再装回），整份记录清空，
  // 上一篇的步骤不会退进这一篇。
  const historyComp = new Compartment();
  let onChange = opts.onChange || null;
  let onFormats = opts.onFormats || null;
  let onHistory = opts.onHistory || null;
  const kind = opts.kind === "plain" ? "plain" : "markdown";
  const isMd = kind === "markdown";
  // 一次鼠标按下的上下文，用来在 click 时分辨「点一下」和「按住拖动选字」。
  let linkGesture = null;

  function emitFormats(state) {
    if (onFormats) onFormats(isMd ? detectFormats(state) : {});
  }

  /** 撤销/重做栈里有没有东西，宿主按钮据此置灰；只随文档变化而变，选区动不影响。 */
  function emitHistory(state) {
    if (!onHistory) return;
    onHistory({ undo: undoDepth(state) > 0, redo: redoDepth(state) > 0 });
  }

  /** 命中的是哪段链接：地址挂在 data-href，wiki 挂在 data-wiki，二者取其一。 */
  function linkTargetAt(view, x, y) {
    const hit = document.elementFromPoint(x, y);
    const link = hit instanceof Element ? hit.closest("[data-href],[data-wiki]") : null;
    if (!link || !view.dom.contains(link)) return null;
    const href = link.getAttribute("data-href");
    const wiki = link.getAttribute("data-wiki");
    if (href == null && wiki == null) return null;
    return { href, wiki, from: view.posAtDOM(link, 0) };
  }

  /** 光标不在这段链接所在的那一行，才算「点链接」；正在编辑那一行时点击照常落光标。 */
  function idleLinkLine(view, g) {
    const line = view.state.doc.lineAt(g.target.from);
    return g.sel.from > line.to || g.sel.to < line.from;
  }

  function openLinkTarget(target) {
    if (typeof opts.onOpenLink === "function") {
      opts.onOpenLink(target);
      return;
    }
    // 宿主没接管时只处理能直接交给浏览器的地址；wiki 要查笔记在哪，编辑器自己不知道。
    if (target.href && /^(?:https?:|mailto:)/i.test(target.href)) {
      window.open(target.href, "_blank", "noopener");
    }
  }

  const dark = isDarkUi();
  const lang = isMd ? null : codeLanguage(opts.format);
  const themeFont = isMd
    ? {
        "&": {
          backgroundColor: "transparent",
          color: "var(--text)",
          fontFamily: "inherit",
        },
        // 手机上两处：点按不留灰色方块；关掉 WebView 的字号自动放大，否则正文会被按屏宽拉大。
        ".cm-content": {
          fontFamily: "inherit",
          caretColor: "var(--accent)",
          "-webkit-tap-highlight-color": "transparent",
          "-webkit-text-size-adjust": "100%",
        },
        // 编辑栏滚到自己的头尾就停住，不把滚动传给页面，否则安卓上能拽出下拉刷新。
        ".cm-scroller": { fontFamily: "inherit", overscrollBehaviorY: "contain" },
        ".cm-gutters": { backgroundColor: "transparent", color: "var(--dim)", border: "none" },
        ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--chip) 55%, transparent)" },
        // 链接与 wiki 的淡、下边框、过渡都在宿主页按 .notion-link 写（R:772-787），
        // 这里只留「能点」这一条，颜色跟正文一致。带地址的链接（data-href）才给手型；
        // 引用式 `[文字][编号]` 取不到地址、图片的地址那两处仍是正文光标，点了只落光标。
        ".cm-md-wiki": { color: "inherit", textDecoration: "none", cursor: "pointer" },
        ".cm-md-link[data-href]": { color: "inherit", textDecoration: "none", cursor: "pointer" },
        ".cm-md-frontmatter": { color: "var(--dim)", fontWeight: "400", fontSize: "1em", opacity: 0.92 },
        // 标题位：数值取 rnx 的 .notion-title（2.5em＝40px、行高 1.2、下边距 20px，R:478-484），
        // 字重跟参考仓覆盖的 700（I:884；2026-12-07 实测今日 notion.site 页标题也是 40px/700）。
        // 上边距不在这里给：正文画布顶部已按 48px 留白（R:616），标题就是那行的第一块。
        ".cm-line.cm-md-title": {
          fontSize: "40px",
          lineHeight: "1.2",
          fontWeight: "700",
          color: "var(--ink, var(--text))",
          paddingTop: "0",
          paddingBottom: "20px",
        },
        // 空标题行的「无标题」：绝对定位叠在行上，不占排版宽度，点进去光标不会把它挤走。
        ".cm-line.cm-md-title.cm-md-title-empty": { position: "relative" },
        ".cm-line.cm-md-title.cm-md-title-empty::before": {
          content: '"无标题"',
          position: "absolute",
          left: "0",
          top: "0",
          color: "var(--dim)",
          fontWeight: "700",
          pointerEvents: "none",
          userSelect: "none",
        },
        // 块级「无标题」占位（首行还不是 `# `）：仍是可点的控件。
        ".cm-md-title-ph": { color: "var(--dim)", cursor: "text" },
        ".cm-md-title-ph-block": {
          display: "block",
          fontSize: "40px",
          lineHeight: "1.2",
          fontWeight: "700",
          color: "var(--dim)",
          paddingTop: "0",
          paddingBottom: "0",
          marginBottom: "20px",
          cursor: "text",
        },
        // 源码模式的表格：数值取 rnx 的 .notion-simple-table（14px，R:3014-3019）与 td（8px 8px，R:3032-3036），
        // 格子里再叠一层正文块的 3px（R:919），于是竖向净留白 11px、横向 10px，和渲染视图一致。
        // 布局方式跟 Notion 自己的表格块同一套（行 flex + 单元格右边线，rnx styles.css:1672/:1677）。
        // 选择器多带一个 .cm-line：宿主页给 `.cm-line` 加了 3px 上下留白（两枚类），
        // 不带的话主题里两枚类的规则压不住它，行高会多出 6px。
        ".cm-line.cm-md-table-row": {
          display: "flex",
          flexWrap: "nowrap",
          alignItems: "stretch",
          padding: "3px 0",
          fontSize: "14px",
          lineHeight: "1.5",
        },
        ".cm-line.cm-md-table-row .cm-md-td": {
          boxSizing: "border-box",
          minWidth: "0",
          padding: "8px 10px",
          borderTop: "1px solid var(--line, rgba(135, 131, 120, 0.25))",
          borderLeft: "1px solid var(--line, rgba(135, 131, 120, 0.25))",
          overflowWrap: "break-word",
        },
        ".cm-line.cm-md-table-row .cm-md-td-last": {
          borderRight: "1px solid var(--line, rgba(135, 131, 120, 0.25))",
        },
        // 竖线字符留着但不显示也不占宽（做法见 addTableDecorations）。
        // 不能用 font-size:0：光标矩形的高度跟着这一位上字符的字号走，字号 0 时光标画成 0 高，
        // 跨竖线那一步光标就“看不见”了。字号留正常，颜色透明，再用 -1em 字距把字形自己的advance 抵掉，
        // 竖线 span 自己的宽度被夹成 0，不挤格子，也不影响后面的内容（字距只作用在这个 span 内部）。
        // 竖线 span 里面还套着一层语法高亮给的 span（自带灰色），只染外层遮不住字形，所以连直接子层一起压掉。
        ".cm-line.cm-md-table-row .cm-md-td-pipe, .cm-line.cm-md-table-row .cm-md-td-pipe > *": {
          color: "transparent",
          letterSpacing: "-1em",
        },
        ".cm-line.cm-md-table-head": { background: "var(--chip, rgba(135, 131, 120, 0.15))", fontWeight: "500" },
        ".cm-line.cm-md-table-last .cm-md-td": {
          borderBottom: "1px solid var(--line, rgba(135, 131, 120, 0.25))",
        },
        // 编辑行（光标所在那一行）：相邻格之间那根 1px 线让位给一个「画出来的」竖线。
        // 端头也一样透明——口径是「`|` 替代边线」，不在表格外框上开例外（用户 2026-12-06 定）。
        // 四枚类比上面那些三枚类的边框规则更 specific，颜色才改得动（不靠样式表的书写顺序）。
        ".cm-line.cm-md-table-row.cm-md-table-edit .cm-md-td": {
          position: "relative",
          borderRightColor: "transparent",
          borderLeftColor: "transparent",
        },
        // 分割线上的 `|` 由 CSS 画（content 里那个竖线），真实竖线字符仍按其它行的做法藏掉。
        // 每格只在自己右边缘画一根，加上首格开头那根，正好覆盖 cols+1 个边界；
        // 绝对定位不占行宽，垂直居中所以比 1px 边线短，看着像「这一行在编辑」的记号。
        // 之所以不用真实字符摆到线上：CM6 的光标矩形按字符画出来的位置算，
        // 字符一旦被钉到分割线，光标走到它上面就跳到格子另一头，和文字之间拉出大空隙。
        ".cm-line.cm-md-table-edit .cm-md-td::after": {
          content: '"|"',
          position: "absolute",
          right: "0",
          top: "50%",
          transform: "translateY(-50%)",
          opacity: "0.35",
        },
        ".cm-line.cm-md-table-edit .cm-md-td-first::before": {
          content: '"|"',
          position: "absolute",
          left: "0",
          top: "50%",
          transform: "translateY(-50%)",
          opacity: "0.35",
        },
        // 分隔行不占高度：表头下面那条线由首个数据行的上边线提供。
        ".cm-line.cm-md-table-sep": {
          height: "0",
          padding: "0",
          lineHeight: "0",
          fontSize: "0",
          overflow: "hidden",
        },
        // 图片（ImageWidget 的产物）。外层盒子管排版，<img> 只管图本身。
        // 尺寸照 Notion 的图块：`display:block` + 圆角 1px（rnx styles.css:1169-1172），
        // 上下留白不另加——每行本身已有 3px（同 rnx :152 `.notion > * { padding: 3px 0 }` 的块间距）。
        // 高度不夹：两份本地来源里正文图都没有 max-height（只有页封面 30vh，rnx :561-568），
        // 所以长图就按栏宽排成长条；Notion 客户端对超长截图另有「缩略＋点开看全图」，本机没有对应数值，暂不复刻。
        ".cm-md-img-box": {
          display: "inline-block",
          verticalAlign: "middle",
          maxWidth: "100%",
          position: "relative",
        },
        ".cm-md-img-box-block": { display: "block", margin: "0" },
        ".cm-md-img": { display: "block", maxWidth: "100%", height: "auto", borderRadius: "1px" },
        // Notion 的图全是块，没有「夹在一句话里」这一档，本地来源也就没有行内图的尺寸。
        // 这里按正文行高夹住（rnx :143-144 是 16px/1.5），免得一枚小图标把整行撑成半屏高。
        ".cm-md-img-box:not(.cm-md-img-box-block) .cm-md-img": { maxHeight: "1.5em" },
        // 行内图里那块图改成 inline-block：`.cm-md-img` 本身是 block，会把选中后亮出的「编辑」按钮挤到下一行去。
        ".cm-md-img-box:not(.cm-md-img-box-block):not(.cm-md-img-error) .cm-md-img": {
          display: "inline-block",
          verticalAlign: "middle",
        },
        // 加载失败：只留一块灰底小牌写 alt，不显示地址、不显示错误码（诊断信息进控制台，不进界面）。
        // 底色用正文行内代码那块灰（rnx :841），字是图注那档 14px（rnx :1175-1182），圆角跟图一致 1px。
        // 两枚类是为了压过 .cm-md-img-box-block 的 display:block——块级盒子宽度会填满整列，
        // 一张挂掉的图就撑成一条通栏灰带；这里要的是贴着 alt 文字的小框。
        ".cm-md-img-box.cm-md-img-error": {
          display: "inline-block",
          width: "auto",
          maxWidth: "100%",
          minWidth: "120px",
          padding: "6px 10px",
          boxSizing: "border-box",
          borderRadius: "1px",
          background: "var(--chip, rgba(135, 131, 120, 0.15))",
          color: "var(--dim)",
          fontSize: "0.875em",
        },
        ".cm-md-img-error .cm-md-img": { display: "none" },
        // 点图亮出的「编辑」按钮：浮层，绝对贴在图顶边之上、右边缘跟图对齐，不参与排版（图不会跟着跳）。
        // Notion 的图块没有「改源码」这个动作，这枚按钮是 markdown 编辑器要的自创件；能对标的是它的浮层语言：
        // 浅底 `--card` + `--line` 发丝边 + `--radius` 4px + `--card-shadow` 抬起 + `--hover` 悬停填灰，13px 不加重。
        // 两份本地参照（rnx 8.0.8、参考仓 index.css）里没有图片控件规则，今日 notion.site 公开页也量不到图块工具栏。
        ".cm-md-img-edit": {
          position: "absolute",
          bottom: "100%",
          right: "0",
          marginBottom: "4px",
          display: "none",
          padding: "3px 8px",
          border: "1px solid var(--line, #e6e5e3)",
          borderRadius: "var(--radius, 4px)",
          background: "var(--card, #fff)",
          color: "var(--text, #2c2c2b)",
          fontFamily: "inherit",
          fontSize: "13px",
          fontWeight: "400",
          lineHeight: "1.4",
          whiteSpace: "nowrap",
          boxShadow: "var(--card-shadow, 0 1px 3px rgba(15, 15, 15, 0.08))",
          cursor: "pointer",
        },
        ".cm-md-img-edit:hover": { background: "var(--hover, rgba(55, 53, 47, 0.06))" },
        ".cm-md-img-box.cm-md-img-selected .cm-md-img-edit": { display: "inline-block" },
        // 行内图夹在正文里，上方就是上一行的字，浮层会盖住它 ⇒ 仍走文档流贴在图右侧，字被推开的幅度就是「已选中」的反馈。
        ".cm-md-img-box:not(.cm-md-img-box-block):not(.cm-md-img-error) .cm-md-img-edit": {
          position: "static",
          bottom: "auto",
          right: "auto",
          marginBottom: "0",
          marginLeft: "4px",
          verticalAlign: "middle",
          padding: "2px 6px",
          fontSize: "12px",
        },
        // 手指端把任务方框抬到能按准的尺寸；正文里其它东西不动，免得排版跟着变。
        "@media (pointer: coarse)": {
          ".cm-md-task": { width: "22px", height: "22px" },
          ".cm-md-img-edit": { padding: "6px 10px", fontSize: "13px" },
          ".cm-md-img-box:not(.cm-md-img-box-block):not(.cm-md-img-error) .cm-md-img-edit": {
            padding: "3px 8px",
            fontSize: "12px",
          },
        },
      }
    : {
        "&": {
          backgroundColor: "transparent",
          color: "var(--text)",
          fontFamily: 'ui-monospace, "Cascadia Code", Consolas, monospace',
        },
        // 手机上两处：点按不留灰色方块；关掉 WebView 的字号自动放大，否则正文会被按屏宽拉大。
        ".cm-content": {
          fontFamily: "inherit",
          caretColor: "var(--accent)",
          "-webkit-tap-highlight-color": "transparent",
          "-webkit-text-size-adjust": "100%",
        },
        // 编辑栏滚到自己的头尾就停住，不把滚动传给页面，否则安卓上能拽出下拉刷新。
        ".cm-scroller": { fontFamily: "inherit", overscrollBehaviorY: "contain" },
        ".cm-gutters": { backgroundColor: "transparent", color: "var(--dim)", border: "none" },
        ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--chip) 55%, transparent)" },
      };

  const langExtensions = isMd
    ? [
        markdown({ extensions: [GFM] }),
        syntaxHighlighting(noteHighlightStyle(dark), { fallback: false }),
        backlinkData,
        liveComp.of(liveMarkdown()),
        EditorView.theme(propertiesTheme),
        opts.lineReordering ? lineReordering((doc) => {
          const slot = titleSlot(doc, matchFrontMatter(doc.toString()));
          return slot.line.number + (slot.title ? 1 : 0);
        }) : [],
        gridArrowKeymap,
      ]
    : lang
      ? [lang, syntaxHighlighting(codeHighlightStyle(dark), { fallback: false })]
      : [liveComp.of([])];

  const extensions = [
    lineNumbers(),
    drawSelection(),
    highlightActiveLine(),
    historyComp.of(history()),
    ...langExtensions,
    EditorView.theme(themeFont),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.lineWrapping,
    // 在标题位打字＝起标题（没有 `# ` 时画面显示「无标题」占位，占位不是文件内容）。
    // 只在光标停在标题位行首、那一行又不是 `# ` 时接住一个实在的字：
    // 那行本来就空 → 就地变成 `# 字`；那行是正文段落 → 在它上面另起一行标题，段落不动。
    EditorView.inputHandler.of((view, from, to, text) => {
      if (!isMd || /[\s]/.test(text)) return false;
      const state = view.state;
      const sel = state.selection.main;
      if (!sel.empty || from !== to || sel.head !== from) return false;
      const doc = state.doc;
      const slot = titleSlot(doc, matchFrontMatter(doc.toString()));
      if (slot.title || sel.head !== slot.line.from) return false;
      const insert = slot.line.length === 0 ? `# ${text}` : `# ${text}\n`;
      view.dispatch({
        changes: { from: slot.line.from, insert },
        selection: { anchor: slot.line.from + 2 + text.length },
      });
      return true;
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && onChange) onChange(u.state.doc.toString());
      if (isMd && (u.docChanged || u.selectionSet)) emitFormats(u.state);
      if (u.docChanged) emitHistory(u.state);
      // 删成空文档、或只剩一行空 `# ` 时立刻回到「空标题 + 空正文」，
      // 避免下方向键没有第二行、在行尾画出超大光标。
      if (isMd && u.docChanged) {
        const raw = u.state.doc.toString();
        if (raw === "" || raw === "\n" || /^#(?!#)[ \t]*$/.test(raw)) {
          queueMicrotask(() => {
            if (view.state.doc.toString() !== raw) return;
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: "# \n" },
              selection: { anchor: 2 },
              annotations: Transaction.addToHistory.of(false),
            });
          });
        }
      }
    }),
    EditorView.domEventHandlers({
      // 点链接直接跳（2026-12-07 定：没有单独的预览态，这个界面就是最终界面，先得像个成品能用）。
      // 要改链接时点同一行的别处，那一行塌回源码，这时点链接文字只落光标；
      // 所以光标已在这一行就不跳。Ctrl/Cmd+点不管在哪一行都跳，留着给编辑中也能开。
      // 按下时记下光标原位，确认这不是拉选（移动超过 6px）再放回去：
      // 不然跳走的同时那一行还被点成源码态，回来看着像坏了。
      mousedown(event, view) {
        linkGesture = {
          x: event.clientX,
          y: event.clientY,
          sel: view.state.selection.main,
          time: Date.now(),
          force: event.ctrlKey || event.metaKey,
          target:
            isMd && event.button === 0 && !event.altKey && !event.shiftKey
              ? linkTargetAt(view, event.clientX, event.clientY)
              : null,
        };
        return false;
      },
      // 手指按下先记下位置和光标：浏览器会在抬起时把插入点直接挪到点到的字上，
      // 事后再 dispatch 也拦不住，所以触摸这一路要在 touchend 里当场处理。
      touchstart(event, view) {
        const t = event.touches && event.touches[0];
        linkGesture =
          t && isMd
            ? {
                x: t.clientX,
                y: t.clientY,
                sel: view.state.selection.main,
                time: Date.now(),
                force: false,
                target: linkTargetAt(view, t.clientX, t.clientY),
              }
            : null;
        return false;
      },
      touchend(event, view) {
        const g = linkGesture;
        const t = event.changedTouches && event.changedTouches[0];
        linkGesture = null;
        if (!g || !g.target || !t) return false;
        if (Math.abs(t.clientX - g.x) > 6 || Math.abs(t.clientY - g.y) > 6) return false;
        if (Date.now() - g.time > 500) return false;
        if (!idleLinkLine(view, g)) return false;
        event.preventDefault();
        openLinkTarget(g.target);
        return true;
      },
      click(event, view) {
        const g = linkGesture;
        linkGesture = null;
        if (!g || !g.target) return false;
        if (Math.abs(event.clientX - g.x) > 6 || Math.abs(event.clientY - g.y) > 6) return false;
        if (!g.force && !idleLinkLine(view, g)) return false;
        if (!g.sel.eq(view.state.selection.main)) view.dispatch({ selection: g.sel });
        openLinkTarget(g.target);
        return true;
      },
    }),
  ];

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: isMd ? ensureMarkdownScaffold(opts.doc) : (opts.doc ?? ""),
      extensions,
    }),
  });

  function showVisibleCaret() {
    const info = view.state.field(frontMatterField, false);
    if (info?.structured && view.state.selection.main.head < info.editableStart) {
      view.dispatch({ selection: { anchor: info.editableStart } });
    }
  }
  showVisibleCaret();

  queueMicrotask(() => {
    emitFormats(view.state);
    emitHistory(view.state);
  });

  return {
    view,
    getDoc() {
      return view.state.doc.toString();
    },
    /**
     * 整篇换掉（开另一篇、外部改动后重载）。这不是用户的编辑动作：
     * 替换本身不进撤销记录，换完把整份记录清空，撤销/重做两枚按钮随之变灰。
     */
    setDoc(text) {
      const next = isMd ? ensureMarkdownScaffold(text) : (text ?? "");
      // 整篇替换不是用户编辑：暂时摘掉 onChange，避免空文件被 scaffold 成 `# \n` 时误报脏。
      const prevOnChange = onChange;
      onChange = null;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        effects: isMd ? setBacklinksEffect.of(noBacklinks) : [],
        annotations: Transaction.addToHistory.of(false),
      });
      view.dispatch({ effects: historyComp.reconfigure([]) });
      view.dispatch({ effects: historyComp.reconfigure([history()]) });
      onChange = prevOnChange;
      showVisibleCaret();
      emitHistory(view.state);
    },
    setBacklinks(items, open) {
      if (isMd) view.dispatch({ effects: setBacklinksEffect.of(items.length ? { items, open } : noBacklinks) });
    },
    setLive(on) {
      if (!isMd) return;
      view.dispatch({
        effects: liveComp.reconfigure(on ? liveMarkdown() : []),
      });
      if (on) showVisibleCaret();
    },
    getFormats() {
      return isMd ? detectFormats(view.state) : {};
    },
    /** Toggle a format on the main selection (add if absent, remove if present). */
    toggleFmt(fmtKind) {
      if (!isMd) return;
      toggleFormat(view, fmtKind);
      emitFormats(view.state);
    },
    /** 退一步/进一步。栈空了就是空操作，返回 false；宿主按钮已按 emitHistory 置灰。 */
    undo() {
      return undoCommand(view);
    },
    redo() {
      return redoCommand(view);
    },
    get kind() {
      return kind;
    },
    setOnChange(fn) {
      onChange = fn;
    },
    setOnFormats(fn) {
      onFormats = fn;
      emitFormats(view.state);
    },
    focus() {
      view.focus();
    },
    placeEmptyTitleCaret(focus = false) {
      if (!isMd) return false;
      const doc = view.state.doc;
      const slot = titleSlot(doc, matchFrontMatter(doc.toString()));
      if (!slot.empty) return false;
      view.dispatch({ selection: { anchor: slot.markEnd } });
      if (focus) view.focus();
      return true;
    },
    handleTitleClick(event) {
      if (!isMd || event.button !== 0) return false;
      const doc = view.state.doc;
      const slot = titleSlot(doc, matchFrontMatter(doc.toString()));
      if (!slot.title) return false;
      const row = view.contentDOM.querySelector(".cm-line.cm-md-title");
      if (!row || doc.lineAt(view.posAtDOM(row)).from !== slot.line.from) return false;
      const rect = row.getBoundingClientRect();
      let anchor;
      if (event.clientY >= rect.bottom && slot.line.number + 1 === doc.lines && doc.line(doc.lines).length === 0) {
        anchor = doc.length;
      } else if (event.clientY >= rect.top && event.clientY < rect.bottom) {
        const clicked = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
        if (slot.empty || clicked == null || clicked < slot.markEnd) anchor = slot.markEnd;
      }
      if (anchor === undefined) return false;
      event.preventDefault();
      event.stopPropagation();
      view.dispatch({ selection: { anchor } });
      view.focus();
      return true;
    },
    /** Replace first [[oldInner]] with [[title]]. Returns true if replaced. */
    replaceWikiCanonical(oldInner, title) {
      if (!oldInner || !title) return false;
      const needle = "[[" + oldInner + "]]";
      const text = view.state.doc.toString();
      const at = text.indexOf(needle);
      if (at < 0) return false;
      const insert = "[[" + title + "]]";
      view.dispatch({
        changes: { from: at, to: at + needle.length, insert },
      });
      return true;
    },
    destroy() {
      view.destroy();
    },
  };
}

function resolveMark(state, pos, names) {
  let node = syntaxTree(state).resolveInner(pos, 1);
  for (let n = node; n; n = n.parent) {
    if (names.includes(n.name)) return n;
  }
  node = syntaxTree(state).resolveInner(pos, -1);
  for (let n = node; n; n = n.parent) {
    if (names.includes(n.name)) return n;
  }
  return null;
}

function lineMeta(state, from, to) {
  const doc = state.doc;
  const a = doc.lineAt(from);
  const b = doc.lineAt(to);
  const lines = [];
  for (let n = a.number; n <= b.number; n++) lines.push(doc.line(n));
  const texts = lines.map((l) => l.text);
  const levels = texts.map((t) => {
    const m = /^(#{1,6})\s/.exec(t);
    return m ? m[1].length : 0;
  });
  const headingLevel =
    levels.length > 0 && levels.every((lv) => lv > 0 && lv === levels[0]) ? levels[0] : 0;
  const quote = texts.every((t) => /^>\s?/.test(t));
  const task = texts.every((t) => /^\s*[-*+]\s+\[[ xX]\]\s/.test(t));
  const list = !task && texts.every((t) => /^\s*[-*+]\s+/.test(t));
  return { lines, headingLevel, heading: headingLevel > 0, quote, task, list };
}

function detectFormats(state) {
  const sel = state.selection.main;
  const pos = sel.head;
  const sample = sel.empty ? pos : Math.min(sel.from, sel.to);
  const bold = !!resolveMark(state, sample, ["StrongEmphasis"]);
  const italic = !!resolveMark(state, sample, ["Emphasis"]);
  const strike = !!resolveMark(state, sample, ["Strikethrough"]);
  const code = !!resolveMark(state, sample, ["InlineCode"]);
  const link = !!resolveMark(state, sample, ["Link", "URL", "Autolink"]);
  let highlight = false;
  if (!sel.empty) {
    const t = state.sliceDoc(sel.from, sel.to);
    highlight = t.startsWith("==") && t.endsWith("==") && t.length >= 4;
  } else {
    const around = state.sliceDoc(Math.max(0, pos - 80), Math.min(state.doc.length, pos + 80));
    const rel = pos - Math.max(0, pos - 80);
    highlight = /==[^=\n]*==/.test(around) && (() => {
      const re = /==([^=\n]*)==/g;
      let m;
      while ((m = re.exec(around))) {
        if (rel >= m.index && rel <= m.index + m[0].length) return true;
      }
      return false;
    })();
  }
  const lines = lineMeta(state, sel.from, sel.to);
  const out = {
    bold,
    italic,
    strike,
    code,
    link,
    highlight,
    heading: lines.heading,
    headingLevel: lines.headingLevel,
    quote: lines.quote,
    list: lines.list,
    task: lines.task,
  };
  for (let i = 1; i <= 6; i++) {
    out["heading" + i] = lines.headingLevel === i;
  }
  return out;
}

function unwrapRange(view, from, to, left, right) {
  const raw = view.state.sliceDoc(from, to);
  if (!(raw.startsWith(left) && raw.endsWith(right) && raw.length >= left.length + right.length)) {
    return false;
  }
  const inner = raw.slice(left.length, raw.length - right.length);
  view.dispatch({
    changes: { from, to, insert: inner },
    selection: { anchor: from, head: from + inner.length },
  });
  view.focus();
  return true;
}

function wrapRange(view, left, right) {
  const sel = view.state.selection.main;
  const text = view.state.sliceDoc(sel.from, sel.to);
  const insert = left + text + right;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: text.length
      ? { anchor: sel.from + left.length, head: sel.from + left.length + text.length }
      : { anchor: sel.from + left.length },
  });
  view.focus();
}

function toggleWrap(view, left, right, nodeNames) {
  right = right ?? left;
  const sel = view.state.selection.main;
  const before = view.state.sliceDoc(Math.max(0, sel.from - left.length), sel.from);
  const after = view.state.sliceDoc(sel.to, Math.min(view.state.doc.length, sel.to + right.length));
  if (!sel.empty && before === left && after === right) {
    view.dispatch({
      changes: [
        { from: sel.to, to: sel.to + right.length, insert: "" },
        { from: sel.from - left.length, to: sel.from, insert: "" },
      ],
      selection: { anchor: sel.from - left.length, head: sel.to - left.length },
    });
    view.focus();
    return;
  }
  if (!sel.empty) {
    const inner = view.state.sliceDoc(sel.from, sel.to);
    if (inner.startsWith(left) && inner.endsWith(right) && inner.length >= left.length + right.length) {
      unwrapRange(view, sel.from, sel.to, left, right);
      return;
    }
  }
  if (nodeNames) {
    const mark = resolveMark(view.state, sel.empty ? sel.head : sel.from, nodeNames);
    if (mark && unwrapRange(view, mark.from, mark.to, left, right)) {
      return;
    }
  }
  wrapRange(view, left, right);
}

function toggleLink(view) {
  const sel = view.state.selection.main;
  const mark = resolveMark(view.state, sel.empty ? sel.head : sel.from, ["Link"]);
  if (mark) {
    const raw = view.state.sliceDoc(mark.from, mark.to);
    const m = /^\[([^\]]*)\]\([^)]*\)$/.exec(raw);
    const label = m ? m[1] : raw;
    view.dispatch({
      changes: { from: mark.from, to: mark.to, insert: label },
      selection: { anchor: mark.from, head: mark.from + label.length },
    });
    view.focus();
    return;
  }
  if (!sel.empty) {
    const text = view.state.sliceDoc(sel.from, sel.to);
    const m = /^\[([^\]]*)\]\([^)]*\)$/.exec(text);
    if (m) {
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: m[1] },
        selection: { anchor: sel.from, head: sel.from + m[1].length },
      });
      view.focus();
      return;
    }
  }
  wrapRange(view, "[", "](url)");
}

function toggleHighlight(view) {
  toggleWrap(view, "==", "==", null);
  // Also unwrap when cursor is inside ==...== without selection covering markers.
  const sel = view.state.selection.main;
  if (sel.empty) {
    const pos = sel.head;
    const from = Math.max(0, pos - 120);
    const chunk = view.state.sliceDoc(from, Math.min(view.state.doc.length, pos + 120));
    const re = /==([^=\n]*)==/g;
    let m;
    while ((m = re.exec(chunk))) {
      const a = from + m.index;
      const b = a + m[0].length;
      if (pos >= a && pos <= b) {
        unwrapRange(view, a, b, "==", "==");
        return;
      }
    }
  }
}

function toggleLineStyle(view, kind) {
  const sel = view.state.selection.main;
  const meta = lineMeta(view.state, sel.from, sel.to);
  const headingMatch = /^heading([1-6])$/.exec(kind);
  const changes = [];
  for (const line of meta.lines) {
    const t = line.text;
    if (headingMatch) {
      const want = +headingMatch[1];
      const cur = t.match(/^(#{1,6})\s/);
      const curLv = cur ? cur[1].length : 0;
      if (curLv === want) {
        changes.push({ from: line.from, to: line.from + cur[0].length, insert: "" });
      } else {
        const prefix = "#".repeat(want) + " ";
        if (cur) {
          changes.push({ from: line.from, to: line.from + cur[0].length, insert: prefix });
        } else {
          changes.push({ from: line.from, to: line.from, insert: prefix });
        }
      }
    } else if (kind === "quote") {
      if (/^>\s?/.test(t)) {
        changes.push({ from: line.from, to: line.from + (t.startsWith("> ") ? 2 : 1), insert: "" });
      } else {
        changes.push({ from: line.from, to: line.from, insert: "> " });
      }
    } else if (kind === "task") {
      const task = t.match(/^(\s*)[-*+]\s+\[[ xX]\]\s/);
      if (task) {
        changes.push({ from: line.from, to: line.from + task[0].length, insert: task[1] });
      } else {
        const list = t.match(/^(\s*)[-*+]\s+/);
        if (list) {
          changes.push({
            from: line.from + list[1].length,
            to: line.from + list[0].length,
            insert: "- [ ] ",
          });
        } else {
          changes.push({ from: line.from, to: line.from, insert: "- [ ] " });
        }
      }
    } else if (kind === "list") {
      const task = t.match(/^(\s*)[-*+]\s+\[[ xX]\]\s/);
      if (task) {
        changes.push({
          from: line.from + task[1].length,
          to: line.from + task[0].length,
          insert: "- ",
        });
      } else {
        const list = t.match(/^(\s*)[-*+]\s+/);
        if (list) {
          changes.push({ from: line.from, to: line.from + list[0].length, insert: list[1] });
        } else {
          changes.push({ from: line.from, to: line.from, insert: "- " });
        }
      }
    }
  }
  if (changes.length) {
    // 行前缀（# / > / - ）插在行首时，CM 默认 assoc=-1 把光标映回插入点之前；
    // 空行上一点引用再打字就会落在 `>` 前面，把格式顶坏。assoc=1 映到改动之后。
    const cs = ChangeSet.of(changes, view.state.doc.length);
    const anchor = cs.mapPos(sel.head, 1);
    view.dispatch({ changes, selection: { anchor } });
    view.focus();
  }
}

function toggleFormat(view, kind) {
  if (kind === "bold") toggleWrap(view, "**", "**", ["StrongEmphasis"]);
  else if (kind === "italic") toggleWrap(view, "*", "*", ["Emphasis"]);
  else if (kind === "strike") toggleWrap(view, "~~", "~~", ["Strikethrough"]);
  else if (kind === "code") toggleWrap(view, "`", "`", ["InlineCode"]);
  else if (kind === "highlight") {
    const sel = view.state.selection.main;
    if (sel.empty) {
      const pos = sel.head;
      const from = Math.max(0, pos - 120);
      const chunk = view.state.sliceDoc(from, Math.min(view.state.doc.length, pos + 120));
      const re = /==([^=\n]*)==/g;
      let m;
      while ((m = re.exec(chunk))) {
        const a = from + m.index;
        const b = a + m[0].length;
        if (pos > a && pos < b) {
          unwrapRange(view, a, b, "==", "==");
          return;
        }
      }
    }
    toggleWrap(view, "==", "==", null);
  } else if (kind === "link") toggleLink(view);
  else if (kind === "heading") {
    // 手机底栏只有一枚 H：按当前级别循环 1→…→6→关。桌面仍用 heading1…heading6 菜单。
    const sel = view.state.selection.main;
    const cur = lineMeta(view.state, sel.from, sel.to).headingLevel | 0;
    toggleLineStyle(view, cur >= 6 ? "heading6" : "heading" + (cur + 1));
  } else if (/^heading[1-6]$/.test(kind) || kind === "quote" || kind === "list" || kind === "task") {
    toggleLineStyle(view, kind);
  }
}

export { createEditor, toggleNthTask, extractWikiLinks, wikiTargets, matchFrontMatter, ensureMarkdownScaffold };
