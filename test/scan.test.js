"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { findGitRepos } = require("../src/lib/scan");

function makeTree(structure) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "multi-repo-changes-scan-"));
  for (const [rel, kind] of Object.entries(structure)) {
    const full = path.join(root, rel);
    if (kind === "dir") {
      fs.mkdirSync(full, { recursive: true });
    } else if (kind === "gitdir") {
      fs.mkdirSync(full, { recursive: true });
      fs.mkdirSync(path.join(full, ".git"));
    } else if (kind === "gitfile") {
      fs.mkdirSync(full, { recursive: true });
      fs.writeFileSync(path.join(full, ".git"), "gitdir: /somewhere/else\n");
    } else if (kind === "file") {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, "x");
    }
  }
  return root;
}

test("finds git checkouts in direct subfolders", () => {
  const root = makeTree({
    "backend/.git": "gitdir",
    "frontend/.git": "gitdir",
    "docs/readme.md": "file",
  });
  const repos = findGitRepos(root);
  assert.deepEqual(
    repos.map((r) => r.name),
    ["backend", "frontend"],
  );
});

test("root itself is reported at depth 0 when it is a checkout", () => {
  const root = makeTree({ ".git": "gitdir", "nested/.git": "gitdir" });
  const repos = findGitRepos(root);
  assert.equal(repos.find((r) => r.depth === 0 && r.name === path.basename(root)) !== undefined, true);
  assert.deepEqual(repos.map((r) => r.path).sort(), [root, path.join(root, "nested")].sort());
});

test("respects depth: deeper checkouts only found with higher depth", () => {
  const root = makeTree({ "a/b/c/.git": "gitdir" });
  assert.equal(findGitRepos(root, { depth: 2 }).length, 0);
  const deeper = findGitRepos(root, { depth: 3 });
  assert.equal(deeper.length, 1);
  assert.equal(deeper[0].name, path.join("a", "b", "c"));
});

test("hidden folders are skipped", () => {
  const root = makeTree({ ".hidden/.git": "gitdir", "visible/.git": "gitdir" });
  assert.deepEqual(
    findGitRepos(root).map((r) => r.name),
    ["visible"],
  );
});

test("ignored build/dependency folders are skipped", () => {
  const root = makeTree({
    "app/node_modules/dep/.git": "gitdir",
    "app/bin/Debug/.git": "gitdir",
    "app/src/.git": "gitdir",
  });
  assert.deepEqual(
    findGitRepos(root, { depth: 3 }).map((r) => r.name),
    [path.join("app", "src")],
  );
});

test("custom ignore list wins on top of defaults", () => {
  const root = makeTree({ "generated/x/.git": "gitdir", "keep/.git": "gitdir" });
  assert.deepEqual(
    findGitRepos(root, { ignore: ["generated"] }).map((r) => r.name),
    ["keep"],
  );
});

test(".git file (linked worktree) counts as a checkout", () => {
  const root = makeTree({ "wt-feature/.git": "gitfile" });
  assert.equal(findGitRepos(root).length, 1);
});

test("repositories are not descended into", () => {
  const root = makeTree({ "outer/.git": "gitdir", "outer/packages/inner/.git": "gitdir" });
  const repos = findGitRepos(root, { depth: 3 });
  assert.deepEqual(
    repos.map((r) => r.name),
    ["outer"],
  );
});

test("handles a folder with no repositories", () => {
  const root = makeTree({ "just/a/file.txt": "file" });
  assert.deepEqual(findGitRepos(root), []);
});

test("survives unreadable intermediate directories", () => {
  const root = makeTree({ "locked/deep/.git": "gitdir", "open/.git": "gitdir" });
  fs.chmodSync(path.join(root, "locked"), 0o000);
  try {
    const repos = findGitRepos(root, { depth: 3 });
    assert.deepEqual(
      repos.map((r) => r.name),
      ["open"],
    );
  } finally {
    fs.chmodSync(path.join(root, "locked"), 0o755);
  }
});
