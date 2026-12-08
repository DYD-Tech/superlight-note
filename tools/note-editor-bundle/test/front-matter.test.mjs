import assert from "node:assert/strict";
import test from "node:test";
import { matchFrontMatter, yamlProperties } from "../src/front-matter.js";

test("keeps the original source ranges, including BOM and CRLF", () => {
  const source = "\uFEFF---\r\n# Keep this\r\ntitle: Metadata\r\n---\r\n\r\n# Actual title\r\n";
  const block = matchFrontMatter(source);
  assert.equal(source.slice(block.from, block.to), "---\r\n# Keep this\r\ntitle: Metadata\r\n---\r\n");
  assert.equal(block.yaml, "# Keep this\r\ntitle: Metadata\r\n");
  assert.equal(block.body, "\r\n# Actual title\r\n");
});

test("does not find a block outside the file start or when it is unclosed", () => {
  assert.equal(matchFrontMatter("# Note\n\n---\nstatus: draft\n---"), null);
  assert.equal(matchFrontMatter("---\nstatus: draft"), null);
  assert.equal(matchFrontMatter("---\nstatus: draft\n  ---"), null);
  assert.equal(matchFrontMatter("+++\nstatus = 'draft'\n+++").fence, "+++");
});

test("reads simple properties and displays complex values without resolving aliases", () => {
  const result = yamlProperties("flag: false\ntags: [first, second]\nnested: {count: 2}\nitem: &x text\nref: *x\n");
  assert.deepEqual(result, [
    { name: "flag", text: "false", items: null },
    { name: "tags", text: "[first, second]", items: ["first", "second"] },
    { name: "nested", text: "{count: 2}", items: null },
    { name: "item", text: "text", items: null },
    { name: "ref", text: "*x", items: null },
  ]);
});

test("rejects malformed, duplicate or non-mapping front matter without altering the input", () => {
  assert.equal(yamlProperties("tags: ["), null);
  assert.equal(yamlProperties("tags: one\ntags: two\n"), null);
  assert.equal(yamlProperties("ordinary Markdown"), null);
  assert.deepEqual(yamlProperties("# Comment only\n"), []);
});
