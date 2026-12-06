# Multi-Repo Changes

A [Herdr](https://herdr.dev/) plugin and app panel for folders that group several git
repositories side by side (e.g. a backend and a frontend checkout). It discovers every
repository in your workspace and shows all their working-tree changes in one place —
grouped per repository, with branch, file counts and diffs — and can commit across all
of them at once.

## Requirements

- `herdr` >= 0.9 (TUI or app)
- `node` >= 18 (no npm dependencies; plain CommonJS)
- `git` on `PATH`

## Install

```sh
herdr plugin install <owner>/multi-repo-changes
```

Or for development, link a local checkout:

```sh
herdr plugin link /path/to/multi-repo-changes
```

Then invoke the action **Git changes in this space** from the command palette, or open
the pane directly:

```sh
herdr plugin pane open --plugin multi-repo-changes --entrypoint changes
```

Optional keybinding in your Herdr config:

```toml
[[keys.command]]
key = "prefix+g"
type = "plugin_action"
command = "multi-repo-changes.show-changes"
description = "git changes in this space"
```

## What it scans

The scan root is resolved in this order:

1. `--root <path>` argument (also: `node src/tui.js --root /path/to/folder --once`)
2. `MULTI_REPO_CHANGES_ROOT` environment variable
3. The cwd of the Herdr workspace the pane/action was invoked from (via `herdr workspace get`)
4. The invoking pane's cwd from `HERDR_PLUGIN_CONTEXT_JSON`
5. The process working directory

Every folder below the root is searched up to depth 2 for a `.git` directory (or `.git`
file, so linked worktrees count). Hidden directories and common build/dependency folders
(`node_modules`, `bin`, `obj`, `dist`, `target`, `vendor`, …) are skipped, and repositories
are not descended into.

## Pane keys

- `j`/`k` or arrow keys — move the selection
- `r` — rescan now
- `g` / `G` — top / bottom
- `q` or `ctrl+c` — close

The view refreshes automatically every 5 seconds (configurable, see below).

## Configuration

Optional `config.json` inside `herdr plugin config-dir multi-repo-changes`:

```json
{
  "intervalSeconds": 5,
  "depth": 2,
  "ignore": ["my-generated-folder"]
}
```

- `intervalSeconds` — auto-refresh interval of the pane
- `depth` — how many folder levels below the root to scan for repos
- `ignore` — extra folder names to skip while scanning (build artifacts etc.)

## The Herdr app layer

`layouts/`, `mods/` and `keys.json` add a native panel for the [Herdr app](https://herdr.dev/), installed into
`~/.config/herdr-app` (the app's whole interface is files — see `AGENTS.md` there):

- `mods/multi-repo-changes/` — replaces the native **Changes** panel for multi-repo
  workspaces: every repository under the workspace folder gets a section in one grouped
  list (branch, ahead/behind sync state, file count, +/− totals), the diff view follows the selected file across
  repos, and the commit box commits every repository that has changes
  (`git add -A && git commit` per repo, failures reported per repository). Each dirty
  repo's header also has its own **Commit** button that scopes the same message to just
  that repo. Each space's repo list, status and open diff are cached, so switching
  spaces renders instantly and refreshes in the background.
- `layouts/multi-repo-changes.json` — Herdr's default `main` layout with one change:
  the side panel's **Changes** section hosts the multi-repo-changes mod instead of the
  shipped `changes` mod. Rebuild it any time by copying
  `~/.config/herdr-app/layouts/main.json` and replacing `"mod": "changes"` with
  `"mod": "multi-repo-changes"`. `layouts/multi-repo-changes.svg` is the thumbnail the
  layout picker shows.
- `keys.json` — `⌥⌘G` toggles the side panel (merge into your own `keys.json`).

Install:

```sh
cp layouts/multi-repo-changes.json layouts/multi-repo-changes.svg ~/.config/herdr-app/layouts/
cp -r mods/multi-repo-changes ~/.config/herdr-app/mods/
# merge keys.json into ~/.config/herdr-app/keys.json
herdr-app check ~/.config/herdr-app/mods/multi-repo-changes
herdr-app do layout.switch '{"name":"multi-repo-changes"}'
```

The mod shells out to `git` directly — it does not need the plugin.

## Development

```sh
npm test                                  # unit tests (node:test, no dependencies)
npm run once -- --root /path/to/folder    # one-shot text report
herdr-app check mods/multi-repo-changes
```

## Repository layout

```
multi-repo-changes/
  herdr-plugin.toml    # manifest: action + pane entrypoint (Herdr contract)
  src/
    open-pane.js       # action command: opens the pane through the Herdr CLI
    tui.js             # pane entrypoint: terminal UI (--once prints and exits)
    lib/
      scan.js          # discovers .git checkouts below the scan root
      status.js        # git status --porcelain parsing per repo
      herdr.js         # resolves the scan root from Herdr context
  test/                # node:test unit tests
  layouts/ mods/ keys.json RECIPE.md   # Herdr app layer
```

## Publishing

Push the repo to GitHub, add the `herdr-plugin` topic, and share
`herdr plugin install owner/repo`. The [marketplace](https://herdr.dev/plugins/) indexes
repositories with that topic automatically.

## License

MIT
