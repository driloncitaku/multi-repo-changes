"use strict";

const { spawnSync } = require("node:child_process");

function runGit(repoPath, args) {
  const res = spawnSync("git", ["-C", repoPath, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error) {
    return { ok: false, error: `git ${args[0]} in ${repoPath}: ${res.error.message}` };
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || "").trim();
    return { ok: false, error: `git ${args[0]} in ${repoPath}: ${stderr || `exit ${res.status}`}` };
  }
  return { ok: true, stdout: res.stdout };
}

function parseTracking(inner, out) {
  const ahead = inner.match(/ahead (\d+)/);
  const behind = inner.match(/behind (\d+)/);
  if (ahead) out.ahead = Number(ahead[1]);
  if (behind) out.behind = Number(behind[1]);
}

/**
 * Parse the `## …` branch header of `git status --porcelain=v1 --branch -z`.
 * Handles: "main", "main...origin/main", "main...origin/main [ahead 1, behind 2]",
 * "main...origin/main [gone]", "HEAD (no branch)", "No commits yet on main".
 */
function parseBranchHeader(header, out) {
  const initial = header.match(/^No commits yet on (.+)$/);
  if (initial) {
    out.initial = true;
    out.branch = initial[1];
    return;
  }
  if (header.startsWith("HEAD")) {
    out.detached = true;
    out.branch = "HEAD";
    return;
  }
  let rest = header;
  const bracket = header.match(/^(.*?)\s*\[(.*)\]$/);
  if (bracket) {
    rest = bracket[1];
    parseTracking(bracket[2], out);
  }
  const parts = rest.split("...");
  out.branch = parts[0];
  out.upstream = parts[1] ?? null;
}

/**
 * Parse `git status --porcelain=v1 --branch -z` output.
 * In -z mode paths are unquoted and rename/copy entries carry the original
 * path as the following NUL-separated record.
 */
function parseStatus(zoutput) {
  const result = {
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    detached: false,
    initial: false,
    changes: [],
  };
  const records = zoutput.split("\0").filter((s) => s.length > 0);
  let i = 0;
  if (records.length > 0 && records[0].startsWith("## ")) {
    parseBranchHeader(records[0].slice(3), result);
    i = 1;
  }
  for (; i < records.length; i++) {
    const rec = records[i];
    const index = rec[0] === " " ? " " : rec[0];
    const worktree = rec[1] === " " ? " " : rec[1];
    const filePath = rec.slice(3);
    let origPath = null;
    if (index === "R" || index === "C" || worktree === "R" || worktree === "C") {
      origPath = records[i + 1] ?? null;
      i += 1;
    }
    result.changes.push({ index, worktree, path: filePath, origPath });
  }
  result.clean = result.changes.length === 0;
  return result;
}

/** Two-character display code for a change, e.g. "M ", "??", "R ". */
function changeCode(change) {
  if (change.index === "?" && change.worktree === "?") return "??";
  let code = change.index !== " " ? change.index : "";
  code += change.worktree !== " " ? change.worktree : "";
  return code || "  ";
}

/**
 * Collect status for one repository.
 * Returns { path, error } when git fails, otherwise the parsed status fields.
 */
function getRepoStatus(repoPath) {
  const res = runGit(repoPath, [
    "status",
    "--porcelain=v1",
    "--branch",
    "-z",
    "--untracked-files=normal",
    "--ignore-submodules=dirty",
  ]);
  if (!res.ok) {
    return { path: repoPath, error: res.error, changes: [], clean: true };
  }
  return { path: repoPath, ...parseStatus(res.stdout) };
}

module.exports = { parseStatus, parseBranchHeader, getRepoStatus, changeCode };
