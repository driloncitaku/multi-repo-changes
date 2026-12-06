"use strict";

/**
 * Multi-Repo Changes pane entrypoint.
 *
 * - default: interactive terminal UI (alternate screen, auto-refresh)
 * - --once:  print a plain-text report of every repo and its changes, then exit
 * - --root <path>: scan an explicit folder instead of resolving one from Herdr
 */

const fs = require("node:fs");
const path = require("node:path");

const { findGitRepos } = require("./lib/scan");
const { getRepoStatus, changeCode } = require("./lib/status");
const { resolveRoot } = require("./lib/herdr");

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

function parseArgs(argv) {
  const args = { once: false, json: false, root: null, out: null, depth: null, intervalSeconds: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--once") args.once = true;
    else if (argv[i] === "--json") args.json = true;
    else if (argv[i] === "--root") args.root = argv[++i];
    else if (argv[i] === "--out") args.out = argv[++i];
    else if (argv[i] === "--depth") args.depth = Number(argv[++i]);
    else if (argv[i] === "--interval") args.intervalSeconds = Number(argv[++i]);
    else if (!argv[i].startsWith("--")) args.root = args.root ?? argv[i];
  }
  return args;
}

function loadConfig() {
  const dir = process.env.HERDR_PLUGIN_CONFIG_DIR;
  if (!dir) return {};
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
  } catch {
    return {};
  }
}

/** Scan every repo under root and attach its status. */
function collect(root, { depth, ignore }) {
  const repos = findGitRepos(root, { depth, ignore });
  return repos.map((repo) => ({ repo, status: getRepoStatus(repo.path) }));
}

function codeColor(code) {
  if (code.includes("?")) return C.gray;
  if (code.includes("D")) return C.red;
  if (code.includes("A")) return C.green;
  if (code.includes("R") || code.includes("C")) return C.magenta;
  if (code.includes("U")) return C.red;
  return C.yellow;
}

function trackingText(status) {
  const parts = [];
  if (status.detached) parts.push(`${C.magenta}detached HEAD${C.reset}`);
  if (status.initial) parts.push(`${C.yellow}no commits yet${C.reset}`);
  if (status.ahead > 0) parts.push(`${C.green}↑${status.ahead}${C.reset}`);
  if (status.behind > 0) parts.push(`${C.red}↓${status.behind}${C.reset}`);
  if (status.upstream == null && !status.detached && !status.initial) {
    parts.push(`${C.gray}no upstream${C.reset}`);
  }
  return parts.join(" ");
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    const aDirty = a.status.error ? 2 : a.status.clean ? 1 : 0;
    const bDirty = b.status.error ? 2 : b.status.clean ? 1 : 0;
    if (aDirty !== bDirty) return aDirty - bDirty;
    return a.repo.name.localeCompare(b.repo.name);
  });
}

function printReport(entries, rootInfo, out = process.stdout) {
  const dirty = entries.filter((e) => !e.status.error && !e.status.clean).length;
  const errored = entries.filter((e) => e.status.error).length;
  out.write(`${C.bold}Multi-Repo Changes${C.reset} — ${rootInfo.root} ${C.gray}(${rootInfo.source})${C.reset}\n`);
  out.write(
    `${entries.length} repo${entries.length === 1 ? "" : "s"} · ${dirty} with changes` +
      (errored ? ` · ${C.red}${errored} unreadable${C.reset}` : "") +
      "\n\n",
  );
  if (entries.length === 0) {
    out.write(`${C.gray}No git repositories found under this folder.${C.reset}\n`);
    return;
  }
  for (const { repo, status } of sortEntries(entries)) {
    if (status.error) {
      out.write(`${C.red}✗ ${repo.name}${C.reset} ${C.gray}${status.error}${C.reset}\n`);
      continue;
    }
    const count = status.changes.length;
    const state = count > 0 ? `${C.yellow}${count} change${count === 1 ? "" : "s"}${C.reset}` : `${C.green}clean${C.reset}`;
    out.write(`${C.bold}${C.cyan}${repo.name}${C.reset} ${C.blue}${status.branch ?? "?"}${C.reset} ${state}`);
    const tracking = trackingText(status);
    if (tracking) out.write(`  ${tracking}`);
    out.write("\n");
    for (const change of status.changes) {
      const code = changeCode(change);
      const renamed = change.origPath != null ? ` ${C.gray}(from ${change.origPath})${C.reset}` : "";
      out.write(`  ${codeColor(code)}${code}${C.reset} ${change.path}${renamed}\n`);
    }
    out.write("\n");
  }
}

function runOnce(rootInfo, options, json, out) {
  const entries = collect(rootInfo.root, options);
  if (json) {
    const payload = reportJson(entries, rootInfo) + "\n";
    if (out) {
      fs.writeFileSync(out, payload);
      return;
    }
    process.stdout.write(payload);
    return;
  }
  printReport(entries, rootInfo);
}

function reportJson(entries, rootInfo) {
  const repos = sortEntries(entries).map(({ repo, status }) => ({
    name: repo.name,
    path: repo.path,
    branch: status.branch,
    upstream: status.upstream,
    ahead: status.ahead,
    behind: status.behind,
    detached: status.detached,
    initial: status.initial,
    clean: status.clean,
    error: status.error ?? null,
    changes: (status.changes ?? []).map((c) => ({
      code: changeCode(c),
      index: c.index,
      worktree: c.worktree,
      path: c.path,
      origPath: c.origPath,
    })),
  }));
  return JSON.stringify({
    root: rootInfo.root,
    source: rootInfo.source,
    generatedAt: new Date().toISOString(),
    repos,
  });
}

function runTui(rootInfo, options, intervalSeconds) {
  let entries = [];
  let selection = 0;
  let offset = 0;
  let statusLine = "scanning…";

  const stdin = process.stdin;
  const stdout = process.stdout;
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write("\x1b[?1049h\x1b[?25l"); // alternate screen, hide cursor

  function cleanup() {
    stdout.write("\x1b[?25h\x1b[?1049l");
    stdin.setRawMode(false);
    stdin.pause();
  }

  function lineCount() {
    return entries.reduce((n, e) => n + 1 + (e.status.changes?.length ?? 0) + 1, 2);
  }

  function render() {
    const rows = stdout.rows || 24;
    const cols = stdout.columns || 80;
    const total = lineCount();
    if (selection < 0) selection = 0;
    if (selection > total - 1) selection = total - 1;
    if (selection < offset) offset = selection;
    if (selection >= offset + rows) offset = selection - rows + 1;

    const lines = [];
    const dirty = entries.filter((e) => !e.status.error && !e.status.clean).length;
    lines.push(
      `${C.bold}${C.cyan}Multi-Repo Changes${C.reset} ${C.gray}${rootInfo.root}${C.reset} ` +
        `— ${entries.length} repo${entries.length === 1 ? "" : "s"}, ${dirty} dirty ` +
        `${C.gray}· r refresh · q quit · ${statusLine}${C.reset}`,
    );
    lines.push("");

    let lineIndex = 0;
    for (const { repo, status } of sortEntries(entries)) {
      lineIndex += 1;
      let header;
      if (status.error) {
        header = `${C.red}✗ ${repo.name}${C.reset} ${C.gray}${status.error}${C.reset}`;
      } else {
        const count = status.changes.length;
        const state =
          count > 0 ? `${C.yellow}${count} change${count === 1 ? "" : "s"}${C.reset}` : `${C.green}clean${C.reset}`;
        const tracking = trackingText(status);
        header =
          `${C.bold}${repo.name}${C.reset} ${C.blue}${status.branch ?? "?"}${C.reset} ${state}` +
          (tracking ? `  ${tracking}` : "");
      }
      lines.push(header);
      for (const change of status.changes ?? []) {
        const code = changeCode(change);
        const renamed = change.origPath != null ? ` ${C.gray}(from ${change.origPath})${C.reset}` : "";
        lines.push(`  ${codeColor(code)}${code}${C.reset} ${change.path}${renamed}`);
        lineIndex += 1;
      }
      lines.push("");
      lineIndex += 1;
    }

    const visible = lines.slice(offset, offset + rows);
    stdout.write("\x1b[H" + visible.map((l) => l.slice(0, cols * 4)).join("\n") + "\x1b[J");
  }

  function refresh() {
    statusLine = "scanning…";
    try {
      entries = collect(rootInfo.root, options);
      statusLine = `updated ${new Date().toLocaleTimeString()}`;
    } catch (err) {
      statusLine = `${C.red}scan failed: ${err.message}${C.reset}`;
    }
    render();
  }

  const timer = setInterval(refresh, intervalSeconds * 1000);
  timer.unref?.();

  stdin.on("data", (chunk) => {
    const keys = chunk.toString("utf8");
    if (keys.includes("\u0003") || keys === "q") {
      cleanup();
      process.exit(0);
    } else if (keys === "r") {
      refresh();
    } else if (keys === "j" || keys.includes("\u001b[B")) {
      selection += 1;
      render();
    } else if (keys === "k" || keys.includes("\u001b[A")) {
      selection -= 1;
      render();
    } else if (keys === "g") {
      selection = 0;
      render();
    } else if (keys === "G") {
      selection = lineCount() - 1;
      render();
    }
  });

  process.on("SIGWINCH", render);
  process.on("exit", cleanup);
  refresh();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const rootInfo = resolveRoot({ explicit: args.root });
  const options = {
    depth: args.depth ?? config.depth ?? 2,
    ignore: Array.isArray(config.ignore) ? config.ignore : [],
  };
  const interval = args.intervalSeconds ?? config.intervalSeconds ?? 5;

  if (args.once) {
    runOnce(rootInfo, options, args.json, args.out);
    return;
  }
  runTui(rootInfo, options, interval);
}

main();
