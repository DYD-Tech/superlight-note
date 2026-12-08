import { isolateHistory } from "@codemirror/commands";
import { Prec } from "@codemirror/state";
import { EditorView, ViewPlugin, keymap } from "@codemirror/view";
import { noteMdParser, nodeLineSpan } from "./markdown-parse.js";

const pinnedWidget = ".cm-note-properties, .cm-md-title-ph-block";
const headings = ".cm-md-h1, .cm-md-h2, .cm-md-h3, .cm-md-h4, .cm-md-h5, .cm-md-h6";
const gripWidth = 18, gripHeight = 22, gripGap = 10;
const px = (value) => parseFloat(value) || 0;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function isSetext(name) {
  return name.startsWith("SetextHeading");
}

/** 与旧 markdown-it 分组同口径：列表项 / 引用 / 围栏代码 / 缩进代码 / 表格 / HTML / setext。 */
function isCompound(name) {
  return (
    name === "FencedCode" ||
    name === "CodeBlock" ||
    name === "Table" ||
    name === "Blockquote" ||
    name === "ListItem" ||
    name === "HTMLBlock" ||
    isSetext(name)
  );
}

/**
 * Source lines are 1-based. Keep the outermost compound block and leave trailing blank separators alone.
 * @param {import("@codemirror/state").Text} doc
 * @param {number} first
 * @param {(text: string) => import("@lezer/common").Tree} [parseTree]
 */
export function reorderGroups(doc, first, parseTree = (text) => noteMdParser.parse(text)) {
  if (first > doc.lines) return [];
  const text = doc.sliceString(doc.line(first).from);
  const tree = parseTree(text);
  const groups = [];
  tree.iterate({
    enter(node) {
      const name = node.name;
      if (!isCompound(name)) return;
      const [start, end] = nodeLineSpan(text, node);
      const from = first + start;
      let to = Math.min(doc.lines, first + end - 1);
      if (groups.length && from <= groups[groups.length - 1].last) return;
      while (to > from && !doc.line(to).text.trim()) to--;
      const separateAfter = name === "CodeBlock" || name === "Table";
      const setext = isSetext(name);
      if (to > from || separateAfter) {
        groups.push({ first: from, last: to, separateBefore: setext || separateAfter, separateAfter });
      }
    },
  });
  return groups;
}

/** Rotate one contiguous span. Keep an existing drop gap between blocks on both sides of the moved content. */
export function reorderChange(doc, source, before, groups = [], separateDrop = false) {
  const { first, last } = source;
  if (before >= first && before <= last + 1) return null;
  const extra = (left, right) => {
    if (left < 1 || right > doc.lines || !doc.line(left).text.trim() || !doc.line(right).text.trim()) return "";
    const a = rangeAt(doc, groups, left, true);
    const b = rangeAt(doc, groups, right, true);
    return (a.last === left && a.separateAfter) || (b.first === right && b.separateBefore) ? "\n" : "";
  };
  const text = doc.sliceString(doc.line(first).from, doc.line(last).to);
  const afterMoved = (right) => separateDrop ? "\n" : extra(last, right);
  if (before < first) {
    const from = doc.line(before).from;
    const beforeSource = doc.sliceString(from, doc.line(first - 1).to);
    const prefix = extra(before - 1, first);
    const insert = `${prefix}${text}\n${afterMoved(before)}${beforeSource}${extra(first - 1, last + 1)}`;
    return { from, to: doc.line(last).to, insert, anchor: from + prefix.length };
  }
  const from = doc.line(first).from;
  const to = doc.line(before - 1).to;
  const afterSource = doc.sliceString(doc.line(last + 1).from, to);
  const prefix = extra(first - 1, last + 1);
  const lead = `${prefix}${afterSource}\n${extra(before - 1, first)}`;
  return { from, to, insert: `${lead}${text}${afterMoved(before)}`, anchor: from + lead.length };
}

function rangeAt(doc, groups, line, allowBlank) {
  let low = 0, high = groups.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const range = groups[mid];
    if (line > range.last) low = mid + 1;
    else if (line < range.first) high = mid;
    else return range;
  }
  return allowBlank || doc.line(line).text.trim() ? { first: line, last: line } : null;
}

function lowerBound(sorted, value) {
  let low = 0, high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function makeGrip(doc) {
  const grip = doc.createElement("button");
  grip.className = "cm-reorder-grip";
  grip.type = "button";
  grip.tabIndex = -1;
  grip.hidden = true;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  for (const x of [5.25, 10.75]) {
    for (const y of [2.5, 8, 13.5]) {
      const dot = doc.createElementNS(ns, "circle");
      dot.setAttribute("cx", x);
      dot.setAttribute("cy", y);
      dot.setAttribute("r", "1.25");
      svg.append(dot);
    }
  }
  grip.append(svg);
  return grip;
}

const reorderTheme = EditorView.theme({
  "&": { position: "relative" },
  ".cm-reorder-layer": { position: "absolute", inset: "0", zIndex: "4", pointerEvents: "none", overflow: "hidden" },
  ".cm-reorder-grip": {
    position: "absolute", display: "grid", placeItems: "center", width: `${gripWidth}px`, height: `${gripHeight}px`,
    padding: "0", border: "0", borderRadius: "4px", background: "transparent", pointerEvents: "auto",
    color: "var(--dim, #8e8b86)", cursor: "grab", touchAction: "none",
  },
  ".cm-reorder-grip svg": { width: "16px", height: "16px", maxWidth: "100%", fill: "currentColor" },
  ".cm-reorder-grip:hover": { background: "var(--hover, #8882)" },
  ".cm-reorder-grip[data-dragging]": {
    background: "color-mix(in srgb, var(--text, currentColor) 13%, transparent)", cursor: "grabbing",
  },
  ".cm-reorder-grip[data-offscreen]": { visibility: "hidden" },
  "&[data-reordering], &[data-reordering] .cm-content": { cursor: "grabbing", userSelect: "none" },
  ".cm-reorder-source": {
    position: "absolute", borderRadius: "3px",
    background: "color-mix(in srgb, var(--accent, #2783de) 10%, transparent)",
  },
  // Notion-style ghost: faded inline content, no card chrome.
  ".cm-reorder-preview": {
    position: "absolute", left: "0", top: "0", maxHeight: "160px",
    overflow: "hidden", opacity: ".38", background: "transparent",
    border: "0", boxShadow: "none", willChange: "transform",
  },
  ".cm-reorder-preview .cm-line, .cm-reorder-preview .cm-activeLine": {
    background: "transparent !important",
  },
  ".cm-reorder-guide": {
    position: "absolute", zIndex: "1", height: "2px", borderRadius: "2px", background: "var(--accent, #2783de)",
  },
  ".cm-reorder-layer [hidden]": { display: "none !important" },
});

export function lineReordering(firstBodyLine, parseTree) {
  const plugin = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      const doc = view.dom.ownerDocument;
      this.win = doc.defaultView;
      this.layer = doc.createElement("div");
      this.layer.className = "cm-reorder-layer";
      this.grip = makeGrip(doc);
      const overlay = (name) => {
        const el = doc.createElement("div");
        el.className = `cm-reorder-${name}`;
        el.hidden = true;
        el.setAttribute("aria-hidden", "true");
        return el;
      };
      this.sourceMark = overlay("source");
      this.preview = overlay("preview");
      this.preview.inert = true;
      this.guide = overlay("guide");
      this.layer.append(this.sourceMark, this.preview, this.guide, this.grip);
      view.dom.append(this.layer);
      this.abort = new AbortController();
      this.source = this.hover = this.drag = this.model = null;
      this.frame = this.hoverFrame = 0;
      const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: this.abort.signal });
      listen(view.dom, "pointermove", (event) => this.pointerMove(event));
      listen(view.dom, "pointerleave", () => { if (!this.drag) this.clear(); });
      listen(this.grip, "pointerdown", (event) => this.pointerDown(event));
      listen(this.grip, "pointerup", (event) => this.pointerUp(event));
      listen(this.grip, "pointercancel", (event) => { if (event.pointerId === this.drag?.id) this.clear(); });
      listen(this.grip, "lostpointercapture", () => { if (this.drag) this.clear(); });
      listen(view.scrollDOM, "scroll", () => {
        if (this.drag) {
          if (this.drag.moved) this.queueDrop();
          else this.clear();
          return;
        }
        this.hideGrip();
        this.scheduleHover();
      });
      listen(this.win, "blur", () => this.clear());
      this.win.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && this.drag) {
          event.preventDefault();
          event.stopPropagation();
          this.clear();
        }
      }, { capture: true, signal: this.abort.signal });
    }

    update(update) {
      if (update.docChanged) this.clear();
      else if (update.geometryChanged || update.selectionSet) {
        if (this.drag?.moved) this.queueDrop();
        else this.scheduleHover();
      }
    }

    destroy() {
      this.clear();
      this.abort.abort();
      this.view.dom.removeAttribute("data-reorder-mouse");
      this.layer.remove();
    }

    lines() {
      const doc = this.view.state.doc;
      if (this.model?.doc !== doc) {
        const first = firstBodyLine(doc);
        const nonblank = [];
        if (first <= doc.lines) {
          let n = first;
          for (const text of doc.iterLines(first)) {
            if (text.trim()) nonblank.push(n);
            n++;
          }
        }
        this.model = { doc, first, nonblank, groups: reorderGroups(doc, first, parseTree) };
      }
      return this.model;
    }

    geometry() {
      const { view } = this;
      const root = view.dom.getBoundingClientRect();
      const scroll = view.scrollDOM.getBoundingClientRect();
      const content = view.contentDOM.getBoundingClientRect();
      const css = this.win.getComputedStyle(view.contentDOM);
      const left = content.left + px(css.paddingLeft);
      return {
        root, scroll, top: view.documentTop,
        left, right: content.right - px(css.paddingRight),
        gripLeft: Math.max(scroll.left, left - gripWidth - gripGap),
        gripWidth: Math.min(gripWidth, left - scroll.left - 2),
      };
    }

    at(y, geometry, allowBlank, line) {
      const { view } = this;
      const { doc, first, groups } = this.lines();
      if (line === undefined) {
        const relative = y - geometry.top;
        if (relative < 0) return null;
        const block = view.elementAtHeight(relative);
        if (relative < block.top || relative >= block.bottom) return null;
        line = doc.lineAt(block.from).number;
      }
      if (line < first || (line === doc.lines && !doc.line(line).text)) return null;
      const range = rangeAt(doc, groups, line, allowBlank);
      if (!range) return null;
      return { range, line, ...this.edges(range, geometry) };
    }

    edges(range, geometry) {
      const { view } = this;
      const { doc } = view.state;
      return {
        top: geometry.top + view.lineBlockAt(doc.line(range.first).from).top,
        bottom: geometry.top + view.lineBlockAt(doc.line(range.last).to).bottom,
      };
    }

    rowAt(number) {
      const { view } = this;
      const line = view.state.doc.line(number);
      const { node, offset } = view.domAtPos(line.from);
      if (node === view.contentDOM) return node.childNodes[offset]?.matches?.(".cm-line") ? node.childNodes[offset] : null;
      return (node.nodeType === 1 ? node : node.parentElement)?.closest(".cm-line");
    }

    rowAnchor(row) {
      if (!row) return null;
      const rect = row.getBoundingClientRect();
      const css = this.win.getComputedStyle(row);
      const h = px(css.lineHeight) || this.view.defaultLineHeight;
      const center = rect.top + px(css.borderTopWidth) + px(css.paddingTop) + h / 2;
      const marker = row.querySelector(".cm-md-task, .cm-md-li-mark");
      if (marker) {
        const box = marker.getBoundingClientRect();
        return { y: box.top + box.height / 2 };
      }
      const image = row.querySelector(".cm-md-img-box-block");
      if (image) {
        const box = image.getBoundingClientRect();
        return { y: box.top + Math.min(box.height / 2, h / 2) };
      }
      if (row.matches(".cm-md-hr")) return { y: rect.bottom - px(css.borderBottomWidth) / 2 };
      const cell = row.querySelector(".cm-md-td");
      if (cell) {
        const inner = this.win.getComputedStyle(cell);
        const y = cell.getBoundingClientRect().top + px(inner.borderTopWidth) + px(inner.paddingTop) + h / 2;
        return { y };
      }
      return { y: center, step: h };
    }

    gripAnchor(hit, scroll) {
      const { first, last } = hit.range;
      let line = first;
      let row = this.rowAt(line);
      // The opening fence stays part of the move, but isn't the first line of code.
      if (last > first + 1 && row?.matches(".cm-md-pre-first")) {
        const code = this.rowAt(first + 1);
        if (code) {
          line = first + 1;
          row = code;
        }
      }
      let anchor = this.rowAnchor(row);
      const min = scroll.top + gripHeight / 2;
      const max = scroll.bottom - gripHeight / 2;
      if (!anchor || anchor.y < min || anchor.y > max) {
        line = hit.line;
        row = this.rowAt(line);
        anchor = this.rowAnchor(row);
        if (!anchor) return null;
        if (anchor.step && anchor.y < min) anchor.y += Math.ceil((min - anchor.y) / anchor.step) * anchor.step;
        if (anchor.y < min || anchor.y > max || anchor.y >= row.getBoundingClientRect().bottom) return null;
      }
      return { ...anchor, line };
    }

    dropMiddle(hit) {
      const { first, last } = hit.range;
      const row = this.rowAt(first);
      if (!row?.matches(headings)) return (hit.top + hit.bottom) / 2;
      // Heading spacing lives inside the rendered row. Split the target at the text, not the spacer or the setext underline.
      const end = last > first ? this.rowAt(last - 1) ?? row : row;
      const top = row.getBoundingClientRect().top + px(this.win.getComputedStyle(row).paddingTop);
      const bottom = end.getBoundingClientRect().bottom - px(this.win.getComputedStyle(end).paddingBottom);
      return (top + bottom) / 2;
    }

    pointerMove(event) {
      if (this.drag) {
        if (event.pointerId !== this.drag.id) return;
        this.drag.x = event.clientX;
        this.drag.y = event.clientY;
        if (!this.drag.moved && Math.hypot(this.drag.x - this.drag.startX, this.drag.y - this.drag.startY) >= 4) {
          this.startDrag();
        }
        if (this.drag.moved) this.queueDrop();
        return;
      }
      if (event.pointerType !== "mouse" || event.buttons) return this.clear();
      this.hover = { x: event.clientX, y: event.clientY };
      if (!this.view.dom.hasAttribute("data-reorder-mouse")) {
        this.view.dom.setAttribute("data-reorder-mouse", "");
        this.view.requestMeasure();
      }
      this.paintHover();
    }

    scheduleHover() {
      if (!this.hover || this.drag || this.hoverFrame) return;
      this.hoverFrame = this.win.requestAnimationFrame(() => {
        this.hoverFrame = 0;
        if (this.hover && !this.drag) this.paintHover();
      });
    }

    paintHover() {
      const { x, y } = this.hover;
      const target = this.view.root.elementFromPoint(x, y);
      if (this.grip.contains(target)) return;
      if (this.view.state.readOnly || this.view.composing || !this.view.dom.contains(target) ||
          target.closest(pinnedWidget)) return this.hideGrip();
      if (this.source && x < this.gutterEdge) {
        const box = this.grip.getBoundingClientRect();
        // Keep the handle reachable across the gutter, including when a divider is on a row boundary.
        if (x >= box.right && y >= box.top && y < box.bottom) return;
      }
      const geometry = this.geometry();
      const { root, scroll, left, right, gripLeft, gripWidth: width } = geometry;
      if (width <= 0 || x < gripLeft || x > right || y < scroll.top || y >= scroll.bottom) return this.hideGrip();
      const row = target.closest(".cm-line");
      const line = row ? this.view.state.doc.lineAt(this.view.posAtDOM(row)).number : undefined;
      const hit = this.at(y, geometry, false, line);
      if (!hit) return this.hideGrip();
      const anchor = this.gripAnchor(hit, scroll);
      if (!anchor) return this.hideGrip();
      this.source = hit.range;
      this.previewStart = anchor.line;
      this.gutterEdge = left;
      const text = this.view.dom.ownerDocument.documentElement.lang.toLowerCase().startsWith("zh")
        ? "拖动排序（Alt + ↑ / ↓）" : "Drag to reorder (Alt + ↑ / ↓)";
      this.grip.title = text;
      this.grip.setAttribute("aria-label", text);
      this.grip.style.width = `${width}px`;
      this.grip.style.left = `${gripLeft - root.left}px`;
      this.grip.style.top = `${anchor.y - root.top - gripHeight / 2}px`;
      this.grip.hidden = false;
    }

    hideGrip() {
      this.source = null;
      this.grip.hidden = true;
    }

    pointerDown(event) {
      if (this.drag || event.pointerType !== "mouse" || event.button !== 0 || !this.source ||
          this.view.state.readOnly || this.view.composing) return;
      event.preventDefault();
      this.drag = {
        id: event.pointerId, source: this.source, startX: event.clientX, startY: event.clientY,
        x: event.clientX, y: event.clientY, slot: null, moved: false,
        previewStart: this.previewStart,
        gripTop: parseFloat(this.grip.style.top), scrollTop: this.view.scrollDOM.scrollTop,
        lastFrame: 0, scrollCarry: 0, split: null,
      };
      this.grip.setPointerCapture(event.pointerId);
    }

    startDrag() {
      const { drag, preview, view } = this;
      drag.moved = true;
      view.dom.setAttribute("data-reordering", "");
      this.grip.setAttribute("data-dragging", "");
      const rows = [];
      let origin;
      for (let n = drag.previewStart; n <= drag.source.last && rows.length < 6; n++) {
        const row = this.rowAt(n);
        if (!row) break;
        const bounds = row.getBoundingClientRect();
        origin ??= bounds;
        const clone = row.cloneNode(true);
        clone.style.boxSizing = "border-box";
        clone.style.width = `${bounds.width}px`;
        clone.style.background = "transparent";
        for (const el of clone.querySelectorAll(".cm-md-img-edit")) el.remove();
        for (const el of [clone, ...clone.querySelectorAll("[id]")]) el.removeAttribute("id");
        rows.push(clone);
      }
      const { left, right } = this.geometry();
      const contentStyle = this.win.getComputedStyle(view.contentDOM);
      for (const name of ["font", "letter-spacing", "tab-size", "white-space", "word-break", "overflow-wrap", "direction"]) {
        preview.style.setProperty(name, contentStyle.getPropertyValue(name));
      }
      if (rows.length) preview.replaceChildren(...rows);
      else preview.textContent = view.state.doc.line(drag.previewStart).text.slice(0, 200);
      // Match the live line width so wrapping matches the page; no padded card width.
      preview.style.width = `${Math.max(1, origin?.width ?? right - left)}px`;
      preview.style.background = "transparent";
      preview.style.border = "0";
      preview.style.boxShadow = "none";
      preview.hidden = false;
      // Keep the grab point relative to the rendered line without resizing or flipping the preview.
      preview.scrollTop = (drag.startY - (origin?.top ?? drag.startY)) - preview.clientHeight / 2;
      drag.previewX = (origin?.left ?? left) - drag.startX;
      drag.previewY = (origin?.top ?? drag.startY) + preview.scrollTop - drag.startY;
    }

    paintSource({ root, scroll, left, right, ...geometry }) {
      const { scrollDOM } = this.view;
      const y = this.drag.gripTop + this.drag.scrollTop - scrollDOM.scrollTop;
      this.grip.style.top = `${y}px`;
      this.grip.toggleAttribute("data-offscreen", y + root.top < scroll.top || y + root.top + gripHeight > scroll.bottom);
      const edges = this.edges(this.drag.source, geometry);
      const from = Math.max(scroll.top, edges.top);
      const to = Math.min(scroll.bottom, edges.bottom);
      this.sourceMark.hidden = to <= from;
      if (to > from) {
        this.sourceMark.style.left = `${left - root.left}px`;
        this.sourceMark.style.top = `${from - root.top}px`;
        this.sourceMark.style.width = `${Math.max(0, right - left)}px`;
        this.sourceMark.style.height = `${to - from}px`;
      }
    }

    targetSlot(y, geometry) {
      const { doc, groups, nonblank } = this.lines();
      const last = nonblank[nonblank.length - 1];
      if (last === undefined) return null;
      const hit = this.at(y, geometry, true);
      let requested;
      if (hit) {
        const middle = this.dropMiddle(hit);
        const split = this.drag.split;
        const after = split?.first === hit.range.first && Math.abs(y - middle) < 3 ? split.after : y >= middle;
        this.drag.split = { first: hit.range.first, after };
        requested = after ? hit.range.last + 1 : hit.range.first;
      } else {
        this.drag.split = null;
        const tail = rangeAt(doc, groups, last, true);
        if (y < this.edges(tail, geometry).bottom) return null;
        requested = tail.last + 1;
      }
      // Collapse blank lines between two blocks into one slot. Preserve the existing separator before that slot.
      const index = lowerBound(nonblank, requested);
      const prev = index > 0 ? rangeAt(doc, groups, nonblank[index - 1], true) : null;
      const next = index < nonblank.length ? rangeAt(doc, groups, nonblank[index], true) : null;
      const before = next?.first ?? prev.last + 1;
      const { source } = this.drag;
      if ((before >= source.first && before <= source.last + 1) || prev?.first === source.first) return null;
      const top = next ? this.edges(next, geometry).top : null;
      const bottom = prev ? this.edges(prev, geometry).bottom : null;
      const edge = top === null ? bottom : bottom === null ? top : (top + bottom) / 2;
      return { before, edge, separate: prev && next && prev.last + 1 < next.first };
    }

    queueDrop() {
      if (this.frame) return;
      this.frame = this.win.requestAnimationFrame((time) => {
        this.frame = 0;
        if (this.drag?.moved) this.paintDrop(time);
      });
    }

    scrollDrag(time, scroll, inside) {
      const { drag } = this;
      const { scrollDOM } = this.view;
      const zone = Math.min(64, scroll.height / 4);
      const pressure = inside && zone > 0
        ? clamp((drag.y - scroll.bottom + zone) / zone, 0, 1) - clamp((scroll.top + zone - drag.y) / zone, 0, 1)
        : 0;
      if (!pressure) {
        drag.lastFrame = drag.scrollCarry = 0;
        return false;
      }
      const start = scrollDOM.scrollTop;
      const max = scrollDOM.scrollHeight - scrollDOM.clientHeight;
      if (pressure < 0 ? start <= 0 : start >= max - 1) {
        drag.lastFrame = drag.scrollCarry = 0;
        return false;
      }
      const dt = drag.lastFrame ? clamp(time - drag.lastFrame, 0, 32) : 0;
      drag.lastFrame = time;
      const delta = drag.scrollCarry + Math.sign(pressure) * (80 + 820 * Math.abs(pressure)) * Math.abs(pressure) * dt / 1000;
      scrollDOM.scrollTop = start + delta;
      const applied = scrollDOM.scrollTop - start;
      drag.scrollCarry = delta - applied;
      this.queueDrop();
      return applied !== 0;
    }

    paintDrop(time = null) {
      const { drag } = this;
      if (!drag?.moved) return;
      let geometry = this.geometry();
      const { root, scroll, left, right } = geometry;
      const { x, y } = drag;
      const inside = x >= scroll.left && x < scroll.right && y >= scroll.top && y < scroll.bottom;
      if (time !== null && this.scrollDrag(time, scroll, inside)) geometry = this.geometry();
      const target = inside ? this.view.root.elementFromPoint(x, y) : null;
      const slot = target && this.view.dom.contains(target) && !target.closest(pinnedWidget) ? this.targetSlot(y, geometry) : null;
      drag.slot = slot;
      this.guide.hidden = !slot;
      if (slot) {
        this.guide.style.left = `${left - root.left}px`;
        this.guide.style.top = `${clamp(slot.edge - 1, scroll.top, scroll.bottom - 2) - root.top}px`;
        this.guide.style.width = `${Math.max(0, right - left)}px`;
      }
      this.preview.hidden = !inside;
      if (inside) {
        this.preview.style.transform = `translate3d(${x + drag.previewX - root.left}px, ${y + drag.previewY - root.top}px, 0)`;
      }
      this.paintSource(geometry);
    }

    pointerUp(event) {
      if (event.pointerId !== this.drag?.id) return;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      this.paintDrop();
      const { source, slot } = this.drag;
      this.clear();
      if (slot) {
        this.move(source, slot.before, 0, slot.separate);
        this.view.focus();
      }
    }

    clear() {
      const id = this.drag?.id;
      this.drag = this.hover = null;
      this.hideGrip();
      this.guide.hidden = this.preview.hidden = this.sourceMark.hidden = true;
      this.preview.replaceChildren();
      this.view.dom.removeAttribute("data-reordering");
      this.grip.removeAttribute("data-dragging");
      this.grip.removeAttribute("data-offscreen");
      if (this.frame) this.win.cancelAnimationFrame(this.frame);
      if (this.hoverFrame) this.win.cancelAnimationFrame(this.hoverFrame);
      this.frame = this.hoverFrame = 0;
      if (id !== undefined && this.grip.hasPointerCapture(id)) this.grip.releasePointerCapture(id);
    }

    move(source, before, offset = 0, separateDrop = false) {
      const { state } = this.view;
      if (state.readOnly || this.view.composing) return;
      const { groups } = this.lines();
      const change = reorderChange(state.doc, source, before, groups, separateDrop);
      if (!change) return;
      const { anchor, ...changes } = change;
      this.view.dispatch({
        changes, selection: { anchor: anchor + offset }, scrollIntoView: true,
        userEvent: "move", annotations: isolateHistory.of("full"),
      });
    }

    keyboard(down) {
      const { state } = this.view;
      if (state.readOnly || this.view.composing) return true;
      const { doc, first, groups } = this.lines();
      const cursor = state.selection.main.head;
      const line = doc.lineAt(cursor).number;
      if (line < first || (line === doc.lines && !doc.line(line).text)) return true;
      const source = rangeAt(doc, groups, line, true);
      const neighbor = down ? source.last + 1 : source.first - 1;
      if (neighbor < first || neighbor > doc.lines || (neighbor === doc.lines && !doc.line(neighbor).text)) return true;
      const target = rangeAt(doc, groups, neighbor, true);
      this.move(source, down ? target.last + 1 : target.first, cursor - doc.line(source.first).from);
      return true;
    }
  });
  return [
    plugin, reorderTheme, EditorView.editorAttributes.of({ class: "cm-reorder-enabled" }),
    Prec.high(keymap.of([
      { key: "Alt-ArrowUp", run: (view) => view.plugin(plugin)?.keyboard(false) ?? false },
      { key: "Alt-ArrowDown", run: (view) => view.plugin(plugin)?.keyboard(true) ?? false },
    ])),
  ];
}
