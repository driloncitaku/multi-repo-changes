"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { getRepoStatus } = require("../src/lib/status");

function git(repo, args) {
  const res = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout;
}

function makeCommittingRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-repo-changes-status-"));
  git(dir, ["init", "-q", "-b", "main", "."]);
  fs.writeFileSync(path.join(dir, "tracked.txt"), "one\n");
  git(dir, ["add", "."]);
  spawnSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "init"], {
    encoding: "utf8",
  });
  return dir;
}

test("clean repo reports clean on main", (t) => {
  const dir = makeCommittingRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = getRepoStatus(dir);
  assert.equal(s.error, undefined);
  assert.equal(s.branch, "main");
  assert.equal(s.clean, true);
  assert.deepEqual(s.changes, []);
});

test("modified, staged and untracked files are reported", (t) => {
  const dir = makeCommittingRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "tracked.txt"), "two\n");
  fs.writeFileSync(path.join(dir, "new.txt"), "new\n");
  fs.writeFileSync(path.join(dir, "staged.txt"), "staged\n");
  git(dir, ["add", "staged.txt"]);

  const s = getRepoStatus(dir);
  assert.equal(s.clean, false);
  const byPath = new Map(s.changes.map((c) => [c.path, c]));
  assert.deepEqual(byPath.get("tracked.txt"), { index: " ", worktree: "M", path: "tracked.txt", origPath: null });
  assert.deepEqual(byPath.get("new.txt"), { index: "?", worktree: "?", path: "new.txt", origPath: null });
  assert.deepEqual(byPath.get("staged.txt"), { index: "A", worktree: " ", path: "staged.txt", origPath: null });
});

test("renames carry the original path", (t) => {
  const dir = makeCommittingRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ["mv", "tracked.txt", "renamed.txt"]);
  const s = getRepoStatus(dir);
  assert.equal(s.changes.length, 1);
  assert.equal(s.changes[0].path, "renamed.txt");
  assert.equal(s.changes[0].origPath, "tracked.txt");
});

test("a non-repo folder surfaces an error instead of throwing", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-repo-changes-notrepo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = getRepoStatus(dir);
  assert.equal(typeof s.error, "string");
  assert.match(s.error, /not a git repository/i);
});
