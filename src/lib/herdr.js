"use strict";

const { spawnSync } = require("node:child_process");

function herdrBin(env = process.env) {
  return env.HERDR_BIN_PATH || "herdr";
}

function runHerdrJson(env, args) {
  try {
    const res = spawnSync(herdrBin(env), args, {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (res.status !== 0 || !res.stdout) return null;
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

function pickCwd(record) {
  if (!record || typeof record !== "object") return null;
  const inner = record.workspace && typeof record.workspace === "object" ? record.workspace : record;
  for (const key of ["cwd", "path", "root", "working_dir", "workingDir"]) {
    if (typeof inner[key] === "string" && inner[key].length > 0) return inner[key];
  }
  return null;
}

function listFrom(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  for (const key of ["workspaces", "items", "list"]) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

/** Ask the running Herdr server for the cwd of the workspace we were invoked from. */
function workspaceCwdFromHerdr(env = process.env) {
  const workspaceId = env.HERDR_WORKSPACE_ID;
  if (!workspaceId) return null;

  const direct = runHerdrJson(env, ["workspace", "get", workspaceId, "--json"]);
  const directCwd = pickCwd(direct);
  if (directCwd) return directCwd;

  const listed = runHerdrJson(env, ["workspace", "list", "--json"]);
  const match = listFrom(listed).find((w) => w && (w.id === workspaceId || w.workspace_id === workspaceId));
  return pickCwd(match);
}

/** Best-effort extraction of a cwd/path from the injected plugin context JSON. */
function cwdFromContextJson(env = process.env) {
  const raw = env.HERDR_PLUGIN_CONTEXT_JSON;
  if (!raw) return null;
  try {
    const ctx = JSON.parse(raw);
    const candidates = [
      ctx?.workspace?.cwd,
      ctx?.workspace?.path,
      ctx?.worktree?.path,
      ctx?.pane?.cwd,
      ctx?.focused_pane?.cwd,
      ctx?.worktree?.cwd,
    ];
    return candidates.find((c) => typeof c === "string" && c.length > 0) ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve which folder to scan, and say where the answer came from.
 * Order: explicit arg > MULTI_REPO_CHANGES_ROOT > herdr workspace cwd > context JSON > process cwd.
 */
function resolveRoot({ explicit = null, env = process.env, cwd = process.cwd() } = {}) {
  if (explicit) return { root: explicit, source: "argument" };
  const envRoot = env.MULTI_REPO_CHANGES_ROOT || env.GIT_HERD_ROOT;
  if (envRoot) return { root: envRoot, source: "environment" };

  const fromHerdr = workspaceCwdFromHerdr(env);
  if (fromHerdr) return { root: fromHerdr, source: "herdr workspace" };

  const fromContext = cwdFromContextJson(env);
  if (fromContext) return { root: fromContext, source: "plugin context" };

  return { root: cwd, source: "process cwd" };
}

module.exports = { resolveRoot, workspaceCwdFromHerdr, cwdFromContextJson };
