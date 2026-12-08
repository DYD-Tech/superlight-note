import { parser as baseParser, GFM } from "@lezer/markdown";

/** 与编辑器同一套 GFM 扩展；行拖动 / wiki 索引共用，不再引入 markdown-it。 */
export const noteMdParser = baseParser.configure([GFM]);

/** 切片内 pos → 0-based 行号。 */
export function lineIndexAt(text, pos) {
  let line = 0;
  const end = Math.min(Math.max(0, pos), text.length);
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** 节点覆盖的半开行区间 [start, end)，相对切片。 */
export function nodeLineSpan(text, node) {
  const start = lineIndexAt(text, node.from);
  const last = node.to > node.from ? lineIndexAt(text, node.to - 1) : start;
  return [start, last + 1];
}
