import { WidgetType } from "@codemirror/view";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

/** Match only a fence at the start; keep offsets into the original document. */
export function matchFrontMatter(src = "") {
  src = src || "";
  const bom = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const text = src.slice(bom);
  const open = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  if (!open) return null;
  const fence = open[1];
  for (let i = open[0].length; i <= text.length;) {
    const nl = text.indexOf("\n", i);
    const end = nl < 0 ? text.length : nl;
    if (text.slice(i, end).trimEnd() === fence) {
      const to = nl < 0 ? end : nl + 1;
      return {
        fence, from: bom, to: bom + to, body: text.slice(to),
        yaml: text.slice(open[0].length, i),
      };
    }
    if (nl < 0) break;
    i = nl + 1;
  }
  return null;
}

export function yamlProperties(yaml) {
  try {
    const doc = parseDocument(yaml);
    if (doc.errors.length || doc.warnings.length) return null;
    if (doc.contents === null) return [];
    if (!isMap(doc.contents)) return null;
    const textOf = (node) => node?.range ? yaml.slice(node.range[0], node.range[1]).trim() : "";
    const scalar = (node) => node?.value == null ? "" : String(node.value);
    return doc.contents.items.map(({ key, value }) => ({
      name: isScalar(key) ? scalar(key) : textOf(key),
      text: isScalar(value) ? scalar(value) : textOf(value),
      items: isSeq(value) && value.items.every(isScalar) ? value.items.map(scalar) : null,
    }));
  } catch {
    return null;
  }
}

const label = {
  zh: {
    properties: "属性", yaml: "查看 YAML", apply: "应用", cancel: "取消", backlinks: "反向链接",
    invalid: "无法读取这段 YAML。请检查字段和缩进。", empty: "还没有属性", raw: "YAML 原文",
  },
  en: {
    properties: "Properties", yaml: "View YAML", apply: "Apply", cancel: "Cancel", backlinks: "Backlinks",
    invalid: "Couldn’t read this YAML. Check the fields and indentation.", empty: "No properties yet", raw: "YAML source",
  },
};

function make(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

function icon(parent, name, pathData) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = parent.ownerDocument.createElementNS(ns, "svg");
  svg.setAttribute("class", `cm-note-property-icon cm-note-property-icon-${name}`);
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = parent.ownerDocument.createElementNS(ns, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  parent.append(svg);
}

// Disclosure is view state: keep it through edits and undo, never write it into YAML.
const openProperties = new WeakSet();
let propertiesId = 0;

function updateFieldsVisibility(fields, empty, sourceOpen) {
  fields.hidden = sourceOpen || fields.childElementCount === 0;
  if (empty) empty.hidden = sourceOpen || fields.childElementCount !== 0;
}

export class PropertiesWidget extends WidgetType {
  constructor(fm, properties, documentKey, backlinks) {
    super();
    this.fm = fm;
    this.properties = properties;
    this.documentKey = documentKey;
    this.backlinks = backlinks;
  }

  sameFields(other) {
    return this.fm?.yaml === other.fm?.yaml && this.fm?.to === other.fm?.to && this.documentKey === other.documentKey;
  }

  eq(other) {
    return this.sameFields(other) && this.backlinks === other.backlinks;
  }

  updateDOM(panel, view, previous) {
    if (!this.sameFields(previous)) return false;
    this.renderBacklinks(panel);
    return true;
  }

  renderBacklinks(panel) {
    const fields = panel.querySelector(".cm-note-properties-fields");
    const empty = panel.querySelector(".cm-note-properties-empty");
    const source = panel.querySelector(".cm-note-properties-source");
    const previous = fields.querySelector(".cm-note-property-backlinks");
    const focused = previous?.contains(panel.ownerDocument.activeElement);
    const focusedPath = focused ? panel.ownerDocument.activeElement.dataset.path : null;
    previous?.remove();
    if (this.backlinks.items.length) {
      const chinese = panel.ownerDocument.documentElement.lang.toLowerCase().startsWith("zh");
      const row = make(fields, "div", "cm-note-property cm-note-property-backlinks");
      const key = make(row, "dt");
      icon(key, "link", "M6.5 9.5l3-3M5.2 7.9 3.8 9.3a2 2 0 0 0 2.9 2.9l1.5-1.5m-.4-5.3 1.5-1.5a2 2 0 0 1 2.9 2.9l-1.4 1.4");
      make(key, "span", "", (chinese ? label.zh : label.en).backlinks);
      const value = make(row, "dd", "cm-note-backlink-list");
      for (const { path, title } of this.backlinks.items) {
        const link = make(value, "button", "cm-note-backlink", title);
        link.type = "button";
        link.title = link.dataset.path = path;
        link.onclick = () => this.backlinks.open(path);
        if (path === focusedPath) link.focus({ preventScroll: true });
      }
    }
    updateFieldsVisibility(fields, empty, !source.hidden);
    if (focused && !panel.contains(panel.ownerDocument.activeElement)) {
      panel.querySelector(".cm-note-properties-toggle").focus({ preventScroll: true });
    }
  }

  toDOM(view) {
    const doc = view.dom.ownerDocument;
    const t = doc.documentElement.lang.toLowerCase().startsWith("zh") ? label.zh : label.en;
    const panel = doc.createElement("section");
    panel.className = "cm-note-properties";
    panel.setAttribute("aria-label", t.properties);
    const header = make(panel, "div", "cm-note-properties-header");
    const toggle = make(header, "button", "cm-note-properties-toggle");
    toggle.type = "button";
    icon(toggle, "chevron", "m6 4 4 4-4 4");
    make(toggle, "span", "", t.properties);
    const actions = make(header, "div", "cm-note-properties-actions");
    const mode = make(actions, "button", "cm-note-properties-mode", t.yaml);
    const cancel = make(actions, "button", "", t.cancel);
    const apply = make(actions, "button", "cm-note-properties-apply");
    make(apply, "span", "", t.apply);
    mode.type = cancel.type = apply.type = "button";

    const body = make(panel, "div", "cm-note-properties-body");
    body.id = `cm-note-properties-${++propertiesId}`;
    toggle.setAttribute("aria-controls", body.id);
    const fields = make(body, "dl", "cm-note-properties-fields");
    const empty = this.properties.length ? null : make(body, "p", "cm-note-properties-empty", t.empty);
    for (const { name, text, items } of this.properties) {
      const row = make(fields, "div", "cm-note-property");
      const key = make(row, "dt");
      if (items) icon(key, "list", "M6 4h7M6 8h7M6 12h7M3 4h.1M3 8h.1M3 12h.1");
      else icon(key, "text", "m2 11 2.8-7 2.8 7M3 8.5h3.6m6.8-1V11m0-2.3a1.8 1.8 0 1 0 0 .1");
      make(key, "span", "", name);
      const value = make(row, "dd", "", items?.length ? undefined : text);
      if (items?.length) {
        value.classList.add("cm-note-property-items");
        for (const item of items) make(value, "span", "", item);
      }
    }

    const source = make(body, "div", "cm-note-properties-source");
    source.hidden = true;
    const yaml = make(source, "textarea");
    yaml.setAttribute("aria-label", t.raw);
    yaml.value = this.fm?.yaml ?? "";
    yaml.rows = Math.max(3, Math.min(10, yaml.value.split("\n").length));
    yaml.spellcheck = false;
    const error = make(source, "p", "cm-note-properties-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    cancel.hidden = apply.hidden = true;

    const setExpanded = (expanded) => {
      toggle.setAttribute("aria-expanded", String(expanded));
      actions.hidden = !expanded || !this.fm;
      body.hidden = !expanded;
    };
    setExpanded(openProperties.has(this.documentKey));
    toggle.onclick = () => {
      const expanded = body.hidden;
      if (expanded) openProperties.add(this.documentKey);
      else openProperties.delete(this.documentKey);
      setExpanded(expanded);
      view.requestMeasure();
    };

    const showSource = (show) => {
      source.hidden = !show;
      updateFieldsVisibility(fields, empty, show);
      mode.hidden = show;
      cancel.hidden = apply.hidden = !show;
      if (show) yaml.focus();
      else mode.focus();
      view.requestMeasure();
    };
    mode.onclick = () => showSource(true);
    cancel.onclick = () => {
      yaml.value = this.fm.yaml;
      error.hidden = true;
      yaml.removeAttribute("aria-invalid");
      showSource(false);
    };
    yaml.oninput = () => {
      error.hidden = true;
      yaml.removeAttribute("aria-invalid");
      view.requestMeasure();
    };
    apply.onclick = () => {
      const value = yaml.value;
      const insert = value && !value.endsWith("\n") ? value + "\n" : value;
      if (insert === this.fm.yaml) {
        yaml.value = this.fm.yaml;
        showSource(false);
        return;
      }
      if (yamlProperties(value) === null || /^---[ \t]*$/m.test(value)) {
        error.textContent = t.invalid;
        error.hidden = false;
        yaml.setAttribute("aria-invalid", "true");
        yaml.focus();
        view.requestMeasure();
        return;
      }
      const docText = view.state.doc.toString();
      const current = matchFrontMatter(docText);
      if (!current || current.fence !== "---" || current.yaml !== this.fm.yaml) return;
      const from = docText.indexOf("\n") + 1;
      view.dispatch({
        changes: { from, to: from + current.yaml.length, insert },
        userEvent: "input",
      });
      const nextMode = view.dom.querySelector(".cm-note-properties-mode:not([hidden])");
      if (nextMode) nextMode.focus({ preventScroll: true });
      else view.focus();
    };
    this.renderBacklinks(panel);
    return panel;
  }
}

export const propertiesTheme = {
  ".cm-line.cm-md-title:has(+ .cm-note-properties), .cm-md-title-ph-block:has(+ .cm-note-properties)": {
    paddingBottom: "7px",
  },
  ".cm-note-properties": {
    boxSizing: "border-box",
    // 底边距对齐标题位下边距那一档（约 16px），属性和正文才分得开；原先 3px 在触屏上贴得更紧。
    margin: "0 2px 16px 6px",
    fontFamily: "var(--sans, inherit)",
    fontSize: "14px",
    lineHeight: "1.5",
    whiteSpace: "normal",
  },
  ".cm-note-properties [hidden]": { display: "none !important" },
  ".cm-note-properties-header": {
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px",
  },
  ".cm-note-properties-actions": { display: "flex", alignItems: "center", gap: "4px" },
  ".cm-note-properties button": {
    display: "inline-flex",
    alignItems: "center",
    minHeight: "30px",
    minWidth: "30px",
    boxSizing: "border-box",
    padding: "0 8px",
    border: "0",
    borderRadius: "4px",
    background: "transparent",
    cursor: "pointer",
    font: "inherit",
    color: "var(--ink-strong, var(--text))",
    whiteSpace: "nowrap",
  },
  ".cm-note-properties button.cm-note-properties-toggle": { gap: "6px", paddingInlineStart: "0" },
  ".cm-note-properties-actions button": { justifyContent: "center", fontSize: "13px" },
  ".cm-note-properties button.cm-note-properties-apply": { padding: "0", color: "inherit", fontWeight: "500" },
  ".cm-note-properties-apply span": {
    padding: "3px 9px", borderRadius: "4px", background: "var(--property-tag, var(--chip, #8882))",
  },
  ".cm-note-property-icon": {
    width: "16px", height: "16px", flex: "0 0 16px",
    fill: "none", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round", strokeLinejoin: "round",
  },
  ".cm-note-properties-toggle[aria-expanded=true] .cm-note-property-icon-chevron": { transform: "rotate(90deg)" },
  "@media (pointer: coarse)": {
    // 触屏加高点击区即可；不要再把「属性 / 查看 YAML」撑成 44×44 方块，窄屏会挤乱。
    ".cm-note-properties button": { minHeight: "44px" },
    ".cm-note-properties button.cm-note-backlink": { minHeight: "32px" },
  },
  "@media (hover: hover)": {
    ".cm-note-properties button:not(.cm-note-properties-apply):hover": {
      background: "var(--hover, var(--chip, #8882))",
    },
    ".cm-note-properties-apply:hover span": { background: "var(--chip, #8882)" },
  },
  ".cm-note-properties-body": { padding: "1px 0 4px" },
  ".cm-note-properties button:focus-visible, .cm-note-properties textarea:focus-visible": {
    outline: "2px solid var(--accent, currentColor)", outlineOffset: "-2px",
  },
  ".cm-note-properties-fields, .cm-note-properties-source, .cm-note-properties-empty": {
    margin: "0", padding: "0",
  },
  ".cm-note-properties-empty": { padding: "4px 0 4px 22px", color: "var(--ink-strong, var(--text))" },
  ".cm-note-property": {
    "--property-value-inset": "6px",
    display: "grid", gridTemplateColumns: "clamp(90px, 28%, 160px) minmax(0, 1fr)",
    alignItems: "start", minHeight: "30px", gap: "8px", padding: "4px 0",
  },
  ".cm-note-property dt": {
    display: "flex", gap: "6px", color: "var(--ink-strong, var(--text))", overflowWrap: "anywhere",
  },
  ".cm-note-property dt .cm-note-property-icon": { marginTop: "2px" },
  ".cm-note-property dt span": { minWidth: "0" },
  ".cm-note-property dd": { margin: "0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  // Align the text, letting pill backgrounds and hit areas extend into the column gap.
  ".cm-note-property dd:is(.cm-note-property-items, .cm-note-backlink-list)": {
    marginInlineStart: "calc(-1 * var(--property-value-inset))",
  },
  ".cm-note-property-items": { display: "flex", flexWrap: "wrap", alignItems: "start", gap: "4px" },
  ".cm-note-property-items span": {
    maxWidth: "100%", padding: "0 var(--property-value-inset)", borderRadius: "3px",
    background: "var(--property-tag, var(--chip, #8882))",
  },
  ".cm-note-backlink-list": { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "0 6px" },
  ".cm-note-properties button.cm-note-backlink": {
    display: "inline", minHeight: "24px", maxWidth: "100%", textAlign: "start",
    padding: "1px var(--property-value-inset)", color: "inherit", whiteSpace: "normal", overflowWrap: "anywhere",
    textDecoration: "underline", textUnderlineOffset: "3px", textDecorationColor: "var(--link, currentColor)",
  },
  ".cm-note-properties textarea": {
    display: "block", boxSizing: "border-box", width: "100%", padding: "6px 8px", resize: "vertical",
    border: "1px solid var(--line, var(--separator, #8884))", borderRadius: "5px",
    color: "inherit", background: "var(--card, var(--surface, transparent))",
    fontFamily: "var(--mono, monospace)", fontSize: "16px", lineHeight: "1.55",
  },
  ".cm-note-properties-error": { margin: "6px 0", color: "var(--error, var(--danger, #ba3931))" },
};
