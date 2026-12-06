"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseStatus, parseBranchHeader, changeCode } = require("../src/lib/status");

test("parses branch with upstream, ahead and behind", () => {
  const s = parseStatus("## main...origin/main [ahead 2, behind 1]\0");
  assert.equal(s.branch, "main");
  assert.equal(s.upstream, "origin/main");
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.equal(s.clean, true);
  assert.equal(s.detached, false);
});

test("parses branch without upstream", () => {
  const s = parseStatus("## feature/foo\0");
  assert.equal(s.branch, "feature/foo");
  assert.equal(s.upstream, null);
});

test("parses detached HEAD", () => {
  const s = parseStatus("## HEAD (no branch)\0");
  assert.equal(s.detached, true);
  assert.equal(s.branch, "HEAD");
});

test("parses initial branch with no commits", () => {
  const s = parseStatus("## No commits yet on main\0");
  assert.equal(s.initial, true);
  assert.equal(s.branch, "main");
});

test("parses gone upstream", () => {
  const s = parseStatus("## main...origin/main [gone]\0");
  assert.equal(s.branch, "main");
  assert.equal(s.upstream, "origin/main");
  assert.equal(s.ahead, 0);
  assert.equal(s.behind, 0);
});

test("parses modified, added, deleted and untracked files", () => {
  const s = parseStatus("## main\0 M src/app.js\0A  src/new.js\0D  old.js\0?? notes.md\0");
  assert.equal(s.changes.length, 4);
  assert.deepEqual(s.changes[0], { index: " ", worktree: "M", path: "src/app.js", origPath: null });
  assert.deepEqual(s.changes[1], { index: "A", worktree: " ", path: "src/new.js", origPath: null });
  assert.deepEqual(s.changes[2], { index: "D", worktree: " ", path: "old.js", origPath: null });
  assert.deepEqual(s.changes[3], { index: "?", worktree: "?", path: "notes.md", origPath: null });
  assert.equal(s.clean, false);
});

test("parses staged plus unstaged (MM) as one entry", () => {
  const s = parseStatus("## main\0MM file.ts\0");
  assert.equal(s.changes.length, 1);
  assert.deepEqual(s.changes[0], { index: "M", worktree: "M", path: "file.ts", origPath: null });
});

test("parses rename pairs in -z format (original path is next record)", () => {
  const s = parseStatus("## main\0R  new-name.js\0old-name.js\0");
  assert.equal(s.changes.length, 1);
  assert.deepEqual(s.changes[0], {
    index: "R",
    worktree: " ",
    path: "new-name.js",
    origPath: "old-name.js",
  });
});

test("unquoted paths with spaces survive -z format", () => {
  const s = parseStatus("## main\0?? my folder/some file.md\0");
  assert.equal(s.changes[0].path, "my folder/some file.md");
});

test("empty status is clean on the current branch", () => {
  const s = parseStatus("## dev\0");
  assert.equal(s.clean, true);
  assert.equal(s.branch, "dev");
});

test("parseBranchHeader is exported and tolerant", () => {
  const out = {};
  parseBranchHeader("main...upstream [ahead 3]", out);
  assert.equal(out.branch, "main");
  assert.equal(out.upstream, "upstream");
  assert.equal(out.ahead, 3);
});

test("changeCode renders readable codes", () => {
  assert.equal(changeCode({ index: " ", worktree: "M" }), "M");
  assert.equal(changeCode({ index: "?", worktree: "?" }), "??");
  assert.equal(changeCode({ index: "A", worktree: " " }), "A");
  assert.equal(changeCode({ index: "R", worktree: " " }), "R");
  assert.equal(changeCode({ index: "M", worktree: "M" }), "MM");
});
