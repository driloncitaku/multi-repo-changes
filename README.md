# Multi-Repo Changes

A [Herdr](https://herdr.dev/) plugin and app panel for workspaces that group several git
repositories. It discovers every repository in your workspace and shows all their
changes in one grouped list — branch, ahead/behind, per-file diffs — and commits across
all of them at once or per repository.

![Multi-Repo Changes](preview.png)

## Requirements

- `herdr` >= 0.9, `node` >= 18, `git` on `PATH`

## Install

**Plugin** (TUI pane):

```sh
herdr plugin install driloncitaku/multi-repo-changes
```

Invoke **Git changes in this space** from the command palette, or:

```sh
herdr plugin pane open --plugin multi-repo-changes --entrypoint changes
```

**App panel** (Herdr desktop app): copy the mod, layout and keys into your Herdr app
config, then switch layout:

```sh
cp -r mods/multi-repo-changes ~/.config/herdr-app/mods/
cp layouts/multi-repo-changes.json layouts/multi-repo-changes.svg ~/.config/herdr-app/layouts/
# optionally merge keys.json (binds ⌥⌘G to toggle the panel)
herdr-app check ~/.config/herdr-app/mods/multi-repo-changes
herdr-app do layout.switch '{"name":"multi-repo-changes"}'
```

The layout is Herdr's default `main` with the side panel's Changes section hosting this
mod; the mod also works on its own in any layout via
`herdr-app do pane.split '{"direction":"right","mod":"multi-repo-changes"}'`.

## What it does

- Discovers every `.git` up to 3 levels below the workspace folder
  (`node_modules`, build folders, … skipped; linked worktrees count).
- One grouped list: a section per repo with branch, sync state and +/− totals;
  the diff view follows the selected file across repos.
- One commit box commits every dirty repo (`git add -A && git commit` per repo);
  each repo header also has its own **Commit** button for just that repo.
- Per-space caching: switching spaces renders instantly and refreshes in the
  background; folder watches keep the panel live.

The TUI pane scans the invoking workspace folder (override with `--root <path>` or
`MULTI_REPO_CHANGES_ROOT`); keys: `j`/`k` move, `r` rescan, `q` quit.

## Configuration

Optional `config.json` inside `herdr plugin config-dir multi-repo-changes`:

```json
{ "intervalSeconds": 5, "depth": 2, "ignore": ["generated-folder"] }
```

## Development

```sh
npm test                                  # unit tests (node:test, no dependencies)
npm run once -- --root /path/to/folder    # one-shot text report
herdr-app check mods/multi-repo-changes   # validate the app mod
```

`RECIPE.md` describes the app layer for rebuilding or extending it.

## License

MIT
