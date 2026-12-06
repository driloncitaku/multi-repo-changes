"use strict";

// Action entrypoint: open the Multi-Repo Changes pane in the invoking workspace.
const { spawnSync } = require("node:child_process");

const bin = process.env.HERDR_BIN_PATH || "herdr";
const pluginId = process.env.HERDR_PLUGIN_ID || "multi-repo-changes";

const res = spawnSync(
  bin,
  ["plugin", "pane", "open", "--plugin", pluginId, "--entrypoint", "changes"],
  { stdio: "inherit" },
);

if (res.error) {
  process.stderr.write(`multi-repo-changes: failed to run herdr: ${res.error.message}\n`);
  process.exit(1);
}
process.exit(res.status ?? 0);
