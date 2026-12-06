import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, Decoration, ViewPlugin, WidgetType } from "@codemirror/view";
import { EditorState, Compartment, ChangeSet } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { GFM } from "@lezer/markdown";
import MarkdownIt from "markdown-it";
import markdownItMark from "markdown-it-mark";
import markdownItTaskLists from "markdown-it-task-lists";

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

/** ~~strike~~ for markdown-it (not in CommonMark core). */
function markdownItStrike(md) {
  md.inline.ruler.before("emphasis", "strikethrough", (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "~~") return false;
    const max = state.posMax;
    let end = start + 2;
    while (end < max && state.src.slice(end, end + 2) !== "~~") end++;
    if (end >= max || end === start + 2) return false;
    if (!silent) {
      const tokenOpen = state.push("s_open", "s", 1);
      tokenOpen.markup = "~~";
      const tokenText = state.push("text", "", 0);
      tokenText.content = state.src.slice(start + 2, end);
      const tokenClose = state.push("s_close", "s", -1);
      tokenClose.markup = "~~";
    }
    state.pos = end + 2;
    return true;
  });
}

/** Obsidian-style [[wiki]] / [[id|title]] for markdown-it preview. */
function markdownItWikiLinks(md) {
  md.inline.ruler.before("link", "wiki_link", (state, silent) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 0x5b /* [ */ || state.src.charCodeAt(start + 1) !== 0x5b) {
      return false;
    }
    const max = state.posMax;
    let end = start + 2;
    while (end < max && state.src.charCodeAt(end) !== 0x5d /* ] */) end++;
    if (end + 1 >= max || state.src.charCodeAt(end + 1) !== 0x5d) return false;
    if (end === start + 2) return false;
    const inner = state.src.slice(start + 2, end);
    if (inner.includes("\n")) return false;
    if (!silent) {
      let display = inner;
      const bar = inner.indexOf("|");
      if (bar > 0 && bar < inner.length - 1) display = inner.slice(bar + 1).trim() || inner;
      const token = state.push("wiki_link", "a", 0);
      token.content = display;
      token.meta = { inner };
      token.attrs = [
        ["class", "wiki-link"],
        ["href", "#wiki:" + encodeURIComponent(inner)],
        ["data-wiki", inner],
      ];
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wiki_link = (tokens, idx) => {
    const t = tokens[idx];
    const href = (t.attrs && t.attrs.find((a) => a[0] === "href")) || ["href", "#"];
    const cls = (t.attrs && t.attrs.find((a) => a[0] === "class")) || ["class", "wiki-link"];
    const data = (t.attrs && t.attrs.find((a) => a[0] === "data-wiki")) || ["data-wiki", ""];
    const esc = md.utils.escapeHtml;
    return `<a class="${esc(cls[1])}" href="${esc(href[1])}" data-wiki="${esc(data[1])}">${esc(t.content)}</a>`;
  };
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
md.use(markdownItStrike);
md.use(markdownItMark);
md.use(markdownItTaskLists, { enabled: true, label: true, labelAfter: true });
md.use(markdownItWikiLinks);

/**
 * YAML/TOML-style front matter at the start of a Markdown document.
 * Opening fence on line 1 (`---` or `+++`); matching fence alone closes it.
 * Returns { from, to, body } offsets into the original string, or null.
 */
function matchFrontMatter(src) {
  const raw = src || "";
  let bom = 0;
  let text = raw;
  if (text.charCodeAt(0) === 0xfeff) {
    bom = 1;
    text = text.slice(1);
  }

  const open = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  if (!open) {
    return null;
  }

  const fence = open[1];
  let i = open[0].length;
  while (i <= text.length) {
    const nl = text.indexOf("\n", i);
    const lineEnd = nl < 0 ? text.length : nl;
    const line = text.slice(i, lineEnd).replace(/\r$/, "").trimEnd();
    if (line === fence) {
      const toInText = nl < 0 ? text.length : nl + 1;
      return {
        from: bom,
        to: bom + toInText,
        body: text.slice(toInText),
      };
    }

    if (nl < 0) {
      return null;
    }

    i = nl + 1;
  }

  return null;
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
    { tag: tags.monospace, fontFamily: "ui-monospace, Consolas, monospace" },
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
 * Live preview: lines without the cursor render like the preview — markers are
 * replaced (hidden, or swapped for a list bullet). The line holding the cursor
 * or selection keeps its raw markers, dimmed, so they stay editable.
 * Fenced-code fences and image syntax stay visible; tables stay raw.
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
  const quote = Decoration.line({ class: "cm-md-quote" });
  const taskLine = Decoration.line({ class: "cm-md-taskline" });
  const listLine = Decoration.line({ class: "cm-md-listline" });

  function build(view) {
    const deco = [];
    const doc = view.state.doc;
    const fm = matchFrontMatter(doc.toString());
    const fmTo = fm ? fm.to : -1;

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

    if (fm && fm.to > fm.from) {
      deco.push(Decoration.mark({ class: "cm-md-frontmatter" }).range(fm.from, fm.to));
    }

    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from,
        to,
        enter(node) {
          if (fmTo >= 0 && node.from < fmTo) {
            return false;
          }

          const name = node.name;
          const parent = node.node.parent ? node.node.parent.name : "";
          const lineNo = doc.lineAt(node.from).number;
          const isActive = active.has(lineNo);
          if (name === "FencedCode") {
            // Style the whole block like the preview's code box; when the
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
          const m = /^ATXHeading([1-6])$/.exec(name);
          if (m) {
            deco.push(heading(+m[1]).range(doc.lineAt(node.from).from));
            return;
          }
          if (name === "HeaderMark" || name === "QuoteMark") {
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
            marker(node.from, node.to);
            return;
          }
          if (name === "ListMark") {
            const text = doc.sliceString(node.from, node.to);
            if (isActive) {
              deco.push(markDim.range(node.from, node.to));
            } else if (taskLines.has(lineNo)) {
              deco.push(Decoration.replace({}).range(node.from, node.to));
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
            if (parent === "Image") deco.push(link.range(node.from, node.to));
            else if (parent === "Link") marker(node.from, node.to);
            else deco.push(link.range(node.from, node.to));
            return;
          }
          if (name === "Link" || name === "Autolink") {
            if (inWiki(node.from, node.to)) return;
            deco.push(link.range(node.from, node.to));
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
            deco.push(taskLine.range(doc.lineAt(node.from).from));
            return;
          }
          if (name === "Blockquote") {
            const start = doc.lineAt(node.from).number;
            const end = doc.lineAt(node.to).number;
            for (let n = start; n <= end; n++) {
              deco.push(quote.range(doc.line(n).from));
            }
          }
        },
      });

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

    return Decoration.set(deco, true);
  }

  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = build(view);
      }
      update(u) {
        if (u.docChanged || u.viewportChanged || u.selectionSet) {
          this.decorations = build(u.view);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

/**
 * @param {HTMLElement} parent
 * @param {{ doc?: string, kind?: "markdown"|"plain", format?: string,
 *           onChange?: (text: string) => void, onFormats?: (fmt: object) => void }} opts
 */
function createEditor(parent, opts = {}) {
  const liveComp = new Compartment();
  let onChange = opts.onChange || null;
  let onFormats = opts.onFormats || null;
  const kind = opts.kind === "plain" ? "plain" : "markdown";
  const isMd = kind === "markdown";

  function emitFormats(state) {
    if (onFormats) onFormats(isMd ? detectFormats(state) : {});
  }

  const dark = isDarkUi();
  const lang = isMd ? null : codeLanguage(opts.format);
  const themeFont = isMd
    ? {
        "&": {
          backgroundColor: "transparent",
          color: "var(--text)",
          fontFamily: '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif',
        },
        ".cm-content": { fontFamily: "inherit", caretColor: "var(--accent)" },
        ".cm-scroller": { fontFamily: "inherit" },
        ".cm-gutters": { backgroundColor: "transparent", color: "var(--dim)", border: "none" },
        ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--chip) 55%, transparent)" },
        ".cm-md-wiki": { color: "var(--accent)", textDecoration: "underline", textUnderlineOffset: "2px", cursor: "pointer" },
        ".cm-md-frontmatter": { color: "var(--dim)", fontWeight: "400", fontSize: "1em", opacity: 0.92 },
      }
    : {
        "&": {
          backgroundColor: "transparent",
          color: "var(--text)",
          fontFamily: 'ui-monospace, "Cascadia Code", Consolas, monospace',
        },
        ".cm-content": { fontFamily: "inherit", caretColor: "var(--accent)" },
        ".cm-scroller": { fontFamily: "inherit" },
        ".cm-gutters": { backgroundColor: "transparent", color: "var(--dim)", border: "none" },
        ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--chip) 55%, transparent)" },
      };

  const langExtensions = isMd
    ? [
        markdown({ extensions: [GFM] }),
        syntaxHighlighting(noteHighlightStyle(dark), { fallback: false }),
        liveComp.of([livePreviewPlugin()]),
      ]
    : lang
      ? [lang, syntaxHighlighting(codeHighlightStyle(dark), { fallback: false })]
      : [liveComp.of([])];

  const extensions = [
    lineNumbers(),
    drawSelection(),
    highlightActiveLine(),
    history(),
    ...langExtensions,
    EditorView.theme(themeFont),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.lineWrapping,
    EditorView.updateListener.of((u) => {
      if (u.docChanged && onChange) onChange(u.state.doc.toString());
      if (isMd && (u.docChanged || u.selectionSet)) emitFormats(u.state);
    }),
    EditorView.domEventHandlers({
      click(event, view) {
        if (!isMd || !(event.ctrlKey || event.metaKey)) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos == null) return false;
        const line = view.state.doc.lineAt(pos);
        const re = /\[\[([^\]]+)\]\]/g;
        let m;
        while ((m = re.exec(line.text))) {
          const from = line.from + m.index;
          const to = from + m[0].length;
          if (pos >= from && pos <= to) {
            event.preventDefault();
            if (typeof opts.onWikiClick === "function") opts.onWikiClick(m[1]);
            return true;
          }
        }
        return false;
      },
    }),
  ];

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: opts.doc ?? "",
      extensions,
    }),
  });

  queueMicrotask(() => emitFormats(view.state));

  return {
    view,
    getDoc() {
      return view.state.doc.toString();
    },
    setDoc(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text ?? "" },
      });
    },
    setLive(on) {
      if (!isMd) return;
      view.dispatch({
        effects: liveComp.reconfigure(on ? [livePreviewPlugin()] : []),
      });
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

function renderMarkdown(src) {
  try {
    const fm = matchFrontMatter(src || "");
    return md.render(fm ? fm.body : src || "");
  } catch {
    return "<p></p>";
  }
}

export { createEditor, renderMarkdown, toggleNthTask, extractWikiLinks, matchFrontMatter, md };
