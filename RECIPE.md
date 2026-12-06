# Multi Repo Changes

Every git repository of a workspace in one Changes panel: grouped per-repo changes,
diffs across repos, ahead/behind, and commit per repo or all at once.

How the app layer is put together, in case you want to rebuild or extend it.

## Pieces

- **Mod** `mods/multi-repo-changes/` — a fork of Herdr's shipped `changes` mod (same
  file list, diff view, commit box, `watchFolder` refresh and 10s timer) with the
  single-repo location logic replaced by repo discovery: `find <folder> -name .git`
  up to 3 levels below the workspace folder (`node_modules`, `bin`, `obj`, `dist`,
  `target`, `vendor` pruned; no `-maxdepth`, BSD find lacks it — the depth limit is
  applied to the results in JS). All discovered repos render as one grouped list; one
  commit box commits every dirty repo. It shells out to `git` directly and has no
  plugin dependency.
- **Layout** `layouts/multi-repo-changes.json` — Herdr's shipped `main` layout with
  the side panel's `changes` block pointing at this mod instead of the native one.
  Regenerate by copying `main.json` and swapping that one `"mod"` value.
- **Keys** `keys.json` — `cmd-alt-g` toggles the panel (`layout.toggle {id: "panel"}`).

## Herdr app facts worth knowing

- `spaces().find(s => s.active)` is the shown space; `focused()` is not.
- A space's declared `folder` follows its first terminal, so it can be stale. The mod
  anchors to it only while the focused pane's cwd is inside it, else it follows the
  pane's cwd. Never scan the home directory.
- `cx.notify()` is rejected during render; trigger work from `init`, event handlers
  and timers only.
- Reads pass `--no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false`
  so a refresh never writes under `.git` (a write would retrigger the folder watch).
- Saving any file under `mods/` hot-reloads the mod; `herdr-app check <mod folder>`
  validates it, `herdr-app shot out.png` captures the window for visual checks.

## Done when

- `herdr-app check app/mods/multi-repo-changes` passes.
- `herdr-app do layout.switch '{"name":"multi-repo-changes"}'` shows the layout and
  the side panel's Changes section lists every repo under the workspace folder.
- Committing from the panel with several dirty repos creates one commit per repo.
