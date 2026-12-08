import assert from "node:assert/strict";
import test from "node:test";
import { Text } from "@codemirror/state";
import MarkdownIt from "markdown-it";
import { reorderChange, reorderGroups } from "../src/line-reorder.js";

const md = new MarkdownIt();
const parse = (source) => md.parse(source, {});
const doc = (text) => Text.of(text.split("\n"));
const locations = (groups) => groups.map(({ first, last }) => ({ first, last }));
const move = (text, source, before, separateDrop = false) => {
  const change = reorderChange(doc(text), source, before, reorderGroups(doc(text), 1, parse), separateDrop);
  if (!change) return null;
  const { from, to, insert, anchor } = change;
  assert.equal(insert.slice(anchor - from, anchor - from + doc(text).line(source.first).text.length),
    doc(text).line(source.first).text);
  return text.slice(0, from) + insert + text.slice(to);
};

test("moves one line up and down, preserving blank lines and the final newline", () => {
  assert.equal(move("top\n\none  \ntwo\n", { first: 3, last: 3 }, 5), "top\n\ntwo\none  \n");
  assert.equal(move("top\none\ntwo", { first: 3, last: 3 }, 2), "top\ntwo\none");
  assert.equal(move("top\none\ntwo", { first: 2, last: 2 }, 3), null);
});

test("groups a heading with its underline and protects the structure of nested lists, tables and code", () => {
  const source = [
    "# Pinned title", "", "Setext", "======", "", "- parent", "  - child", "- sibling", "",
    "| h |", "| - |", "| v |", "", "```md", "- code", "```", "",
  ].join("\n");
  assert.deepEqual(locations(reorderGroups(doc(source), 2, parse)), [
    { first: 3, last: 4 }, { first: 6, last: 7 }, { first: 10, last: 12 }, { first: 14, last: 16 },
  ]);
  assert.equal(move(source, { first: 14, last: 16 }, 3),
    [
      "# Pinned title", "", "```md", "- code", "```", "", "Setext", "======", "", "- parent", "  - child",
      "- sibling", "", "| h |", "| - |", "| v |", "", "",
    ].join("\n"));
});

test("keeps a multiline quote together and leaves blank separators outside", () => {
  const source = "alpha\n\n> quoted\n>\n> second\n\nbeta\n";
  assert.deepEqual(locations(reorderGroups(doc(source), 1, parse)), [{ first: 3, last: 5 }]);
  assert.equal(move(source, { first: 3, last: 5 }, 6), null);
  assert.equal(move(source, { first: 3, last: 5 }, 8), "alpha\n\n\nbeta\n> quoted\n>\n> second\n");
});

test("keeps adjacent prose out of moved setext headings, indented code and tables", () => {
  const heading = "Heading\n=======";
  const movedHeading = move(`${heading}\n\nalpha\nbeta\n`, { first: 1, last: 2 }, 5);
  assert.equal(movedHeading, `\nalpha\n\n${heading}\nbeta\n`);
  assert.equal(parse(movedHeading).find((token) => token.type === "heading_open").map[0], 3);

  const code = move("    code\n\nalpha\nbeta", { first: 1, last: 1 }, 4);
  assert.equal(code, "\nalpha\n\n    code\n\nbeta");
  assert.equal(parse(code).find((token) => token.type === "code_block").content, "code\n");

  const table = "| Name |\n| --- |\n| Note |";
  const movedTable = move(`${table}\n\nalpha\nbeta`, { first: 1, last: 3 }, 6);
  assert.equal(movedTable, `\nalpha\n\n${table}\n\nbeta`);
  assert.equal(parse(movedTable).find((token) => token.type === "table_open").map[1], 6);
});

test("keeps a mouse drop between paragraphs separate on both sides", () => {
  for (const [source, range, before] of [
    ["Alpha\n\nBeta\n\n> Quote\n", { first: 5, last: 5 }, 3],
    ["> Quote\n\nAlpha\n\nBeta\n", { first: 1, last: 1 }, 5],
  ]) {
    const result = move(source, range, before, true);
    assert.match(result, /Alpha\n\n> Quote\n\nBeta\n/);
    const quote = parse(result).find((token) => token.type === "blockquote_open");
    assert.equal(quote.map[1] - quote.map[0], 1, "the following paragraph is not a lazy continuation");
  }
});
