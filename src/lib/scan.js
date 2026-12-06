"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Build/dependency folders that are never worth scanning for checkouts.
const DEFAULT_IGNORE = new Set([
  "node_modules",
  "bin",
  "obj",
  "dist",
  "build",
  "target",
  "vendor",
  ".venv",
  "venv",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  "DerivedData",
  "__pycache__",
  "out",
]);

function isGitCheckout(dir) {
  try {
    // .git is usually a directory; in linked worktrees/worktree checkouts it is a file.
    fs.statSync(path.join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Find git repositories under root.
 *
 * Returns [{ path, name, depth }] sorted by name, where name is the path
 * relative to root. The root itself counts when it is a checkout, and is
 * reported at depth 0. Repositories are never descended into.
 *
 * @param {string} root
 * @param {{depth?: number, ignore?: string[]}} [options]
 */
function findGitRepos(root, options = {}) {
  const depth = options.depth ?? 2;
  const ignore = new Set([...DEFAULT_IGNORE, ...(options.ignore ?? [])]);
  const rootAbs = path.resolve(root);
  const repos = [];

  if (isGitCheckout(rootAbs)) {
    repos.push({ path: rootAbs, name: path.basename(rootAbs), depth: 0 });
  }

  function walk(dir, level) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // unreadable directory: skip
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (name.startsWith(".")) continue;
      if (ignore.has(name)) continue;
      const full = path.join(dir, name);
      if (isGitCheckout(full)) {
        repos.push({ path: full, name: path.relative(rootAbs, full), depth: level });
        continue;
      }
      if (level < depth) walk(full, level + 1);
    }
  }

  walk(rootAbs, 1);
  repos.sort((a, b) => a.name.localeCompare(b.name));
  return repos;
}

module.exports = { findGitRepos, isGitCheckout, DEFAULT_IGNORE };
