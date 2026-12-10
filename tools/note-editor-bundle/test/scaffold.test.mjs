import test from "node:test";
import assert from "node:assert/strict";
import { ensureMarkdownScaffold } from "../src/index.js";

test("empty markdown becomes title + body scaffold", () => {
  assert.equal(ensureMarkdownScaffold(""), "# \n");
  assert.equal(ensureMarkdownScaffold("\n"), "# \n");
  assert.equal(ensureMarkdownScaffold("# "), "# \n");
  assert.equal(ensureMarkdownScaffold("#\t"), "# \n");
});

test("non-empty markdown is left alone", () => {
  assert.equal(ensureMarkdownScaffold("# Title\n"), "# Title\n");
  assert.equal(ensureMarkdownScaffold("plain body"), "plain body");
  assert.equal(ensureMarkdownScaffold("## not h1"), "## not h1");
});
