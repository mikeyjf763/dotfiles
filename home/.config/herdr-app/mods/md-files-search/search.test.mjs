import assert from "node:assert/strict";
import test from "node:test";
import { moveSelection, rankFiles, searchKey, selectedPath } from "./search.mjs";

test("matches ordered non-adjacent path characters without case sensitivity", () => {
  const result = rankFiles(["src/other.ts", "mods/md-files-search/main.js"], "MFS");
  assert.deepEqual(result.results, ["mods/md-files-search/main.js"]);
  assert.equal(result.limited, false);
});

test("ranks consecutive matches ahead of separated matches", () => {
  const result = rankFiles(["src/a-b-c.txt", "src/abc.txt"], "abc");
  assert.deepEqual(result.results, ["src/abc.txt", "src/a-b-c.txt"]);
});

test("returns no matches for a blank or impossible query", () => {
  assert.deepEqual(rankFiles(["src/main.ts"], "  "), { results: [], limited: false });
  assert.deepEqual(rankFiles(["src/main.ts"], "zzy"), { results: [], limited: false });
});

test("Enter is handled by the file search and resolves the selected path", () => {
  const files = ["src/one.md", "src/two.md"];
  const selected = moveSelection(0, files.length, "down");
  assert.deepEqual(searchKey("enter", files, selected), { handled: true, index: 1, path: "src/two.md" });
  assert.deepEqual(searchKey("enter", [], 0), { handled: true, index: -1, path: null });
  assert.deepEqual(searchKey("escape", files, selected), { handled: false, index: 1, path: null });
  assert.equal(selectedPath(files, selected), "src/two.md");
});
