// Multi-Repo Changes changes: the native Herdr `changes` panel, extended for spaces
// whose folder groups several git repositories (e.g. backend + frontend
// checkouts side by side). Like OpenIDEA's Commit tool window, it discovers
// every repository under the space folder and shows all their changes in one
// grouped list — one section per repository — with a single commit box that
// commits every repository that has changes. Diffs, folder watches and the
// refresh cycle are the native ones, unchanged.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, home } from "herdr";

// How deep below the space folder to look for `.git` (1 = repos directly in
// the folder, 3 = repos nested two grouping levels, e.g. services/api).
const DISCOVER_DEPTH = "3";
const DISCOVER_EVERY_MS = 30000;

function paneLocation() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

// The folder the panel scans: the space's declared folder while the focused
// pane works inside it (panes deep in one repo still see their siblings),
// else the pane's own folder — a space folder that followed its first
// terminal elsewhere must not pin the panel to that folder's repos.
function spaceFolder() {
  const space = spaces().find((s) => s.active);
  if (!space) return { folder: null, on: null };
  if (space.machine) return { folder: space.folder || null, on: space.machine };
  const { cwd } = paneLocation();
  const pane = cwd && cwd !== home() ? cwd : null;
  const anchor = space.folder && space.folder !== home() ? space.folder : null;
  if (pane && (!anchor || (pane !== anchor && !pane.startsWith(anchor + "/")))) return { folder: pane, on: null };
  return { folder: anchor ?? pane, on: null };
}

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

export default class GitHerdChanges extends View {
  init(_props, cx) {
    this.data = {}; // repo root -> { files, hasHead, branch, error }
    this.rows = []; this.diffWidth = 0; this.message = ""; this.handle = cx.focus_handle();
    this.repos = []; this.discoveredFor = null; this.discovering = false;
    this.cache = {}; this.folder = null; // per-space last known repos + status, shown instantly on switch
    this.watched = new Set();
    this.input = InputState.new({ placeholder: "Commit message (all repositories)" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    cx.timer.every(DISCOVER_EVERY_MS, (cx) => { this.discoveredFor = null; this.refresh(cx); });
  }

  // Every discovered repo's files, flattened with their repo root, in
  // discovery order — the single list the panel renders and commits.
  allFiles() {
    return this.repos.flatMap((root) => (this.data[root]?.files ?? []).map((f) => ({ root, ...f })));
  }

  remember() {
    const cached = this.cache[this.folder];
    if (cached) { cached.open = this.open; cached.closed = this.closed; }
  }

  pickFile(root, path, cx) {
    const same = this.open?.root === root && this.open?.path === path;
    this.open = same ? null : { root, path };
    this.setLines([]); this.note = null;
    this.closed = !this.open;
    this.remember();
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(root, path, context); }
      catch (e) { if (context === this.context && this.open?.root === root && this.open?.path === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  // Find every git checkout under the space folder. `.git` may be a
  // directory or a file (linked worktrees); node_modules and other
  // dependency/build folders are skipped the same way the multi-repo-changes plugin
  // skips them.
  discover(cx) {
    const { folder, on } = spaceFolder();
    if (!folder || this.discovering) return;
    this.discovering = true;
    this.discoveredFor = folder;
    cx.spawn(async (cx) => {
      try {
        // -maxdepth bounds the walk at the source (a .git sits one level below
        // its repo); dependency/build folders are pruned so the depth budget
        // is not spent descending into them.
        const max = Number(DISCOVER_DEPTH) + 1;
        const r = await exec("sh", ["-c", `find . -maxdepth ${max} \\( -name node_modules -o -name bin -o -name obj -o -name dist -o -name target -o -name vendor -o -name .Trash \\) -prune -o -name .git -print || true`], { cwd: folder, on, timeout: 15000 });
        if (r.code !== 0) throw new Error(r.stderr || `find exited ${r.code}`);
        const roots = (r.stdout || "").split("\n").filter(Boolean)
          .map((p) => p.replace(/\/\.git$/, ""))
          .map((p) => (p === "." ? folder : folder + "/" + p.replace(/^\.\//, "")))
          .sort();
        const known = this.cache[folder]?.repos;
        if (JSON.stringify(roots) !== JSON.stringify(known)) {
          this.cache[folder] = { repos: roots, data: this.cache[folder]?.data ?? {} };
          if (folder === this.folder) { this.repos = roots; this.loadAll(cx); }
        }
        this.discoverError = null;
      } catch (e) {
        this.discoverError = String(e?.message ?? e);
      } finally {
        this.discovering = false;
        cx.notify();
      }
    });
  }

  watch(root, cx) {
    if (this.watched.has(root)) return;
    this.watched.add(root);
    cx.spawn(async (cx) => {
      try {
        while (this.watched.has(root)) {
          await watchFolder(root);
          if (this.watched.has(root)) this.refresh(cx);
        }
      } catch { this.watched.delete(root); }
    });
  }

  refresh(cx) {
    const { folder, on } = spaceFolder();
    const context = JSON.stringify({ folder, on });
    if (context !== this.context) {
      this.context = context; this.folder = folder;
      const cached = this.cache[folder];
      this.repos = cached?.repos ?? []; this.data = cached?.data ?? {};
      this.open = cached?.open ?? null; this.closed = cached?.closed ?? false;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null;
      this.watched = new Set(); this.limited = false;
    }
    if (folder && folder !== this.discoveredFor) this.discover(cx);
    this.loadAll(cx);
  }

  // Fetch every discovered repo's status; the panel keeps showing the last
  // known data (from this space's cache) until the fresh numbers arrive.
  loadAll(cx) {
    if (this.loading || this.busy) return;
    const folder = this.folder, on = spaceFolder().on;
    if (!this.repos.length) return;
    this.loading = true;
    const repos = [...this.repos], context = this.context;
    cx.spawn(async (cx) => {
      try {
        const data = {};
        await Promise.all(repos.map(async (root) => {
          try { data[root] = await this.status(root, on); }
          catch (e) { data[root] = { files: [], hasHead: false, branch: null, error: String(e?.message ?? e) }; }
        }));
        if (context !== this.context) return;
        this.data = data; this.error = null;
        this.limited = repos.some((root) => data[root].limited);
        for (const root of repos) this.watch(root, cx);
        // Drop the open diff when its file is gone; otherwise the first
        // changed file of the first dirty repo shows until you pick another.
        if (this.open && !(this.data[this.open.root]?.files ?? []).some((f) => f.path === this.open.path)) { this.open = null; this.setLines([]); }
        if (!this.open && !this.closed) {
          const first = this.allFiles()[0];
          if (first) this.open = { root: first.root, path: first.path };
        }
        this.cache[folder] = { repos, data, open: this.open, closed: this.closed };
        if (this.open) {
          const { root, path } = this.open;
          try { await this.load(root, path, context); }
          catch { if (context === this.context) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (context === this.context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  // One repository's working-tree status: branch, sync state and the file
  // entries from one porcelain v2 call, plus numstat for the +/− counts.
  async status(root, on) {
    const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
    const status = await git(["status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"]);
    if (status.code !== 0) return { files: [], hasHead: false, branch: null, ahead: 0, behind: 0, error: "Not a git repository" };
    let branch = null, ahead = 0, behind = 0, hasHead = true;
    const entries = [];
    for (const rec of status.stdout.split("\0")) {
      if (rec.startsWith("# branch.head ")) { const h = rec.slice(14); branch = h === "(detached)" ? null : h; }
      else if (rec.startsWith("# branch.oid ")) hasHead = !rec.includes("(initial)");
      else if (rec.startsWith("# branch.ab ")) { const m = /^\+(\d+) -(\d+)/.exec(rec.slice(12)); if (m) { ahead = +m[1]; behind = +m[2]; } }
      else if (rec.startsWith("? ")) entries.push({ xy: "??", path: rec.slice(2) });
      else if (rec.startsWith("u ")) entries.push({ xy: "UU", path: rec.split(" ").slice(10).join(" ") });
      else if (rec.startsWith("1 ")) { const f = rec.split(" "); entries.push({ xy: f[1], path: f.slice(8).join(" ") }); }
    }
    const head = hasHead;
    const stats = {};
    const results = head ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
    for (const result of results) {
      if (result.code !== 0) throw new Error(result.stderr);
      for (const entry of result.stdout.split("\0")) {
        const [a, d, ...parts] = entry.split("\t");
        if (!parts.length) continue;
        const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
        stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
      }
    }
    const files = [];
    for (const { xy, path } of entries.slice(0, 1000)) {
      const fresh = xy === "??";
      const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
      const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
      const stat = stats[path] ?? { add: 0, del: 0 };
      files.push({ path, status: s, fresh, ...stat });
    }
    return { files, hasHead, branch, ahead, behind, error: null, limited: entries.length > 1000 };
  }

  async load(root, path, context) {
    const file = (this.data[root]?.files ?? []).find((f) => f.path === path);
    const hasHead = this.data[root]?.hasHead, on = spaceFolder().on;
    if (!file) return;
    let lines;
    if (file.fresh || (!hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (context === this.context && this.open?.root === root && this.open?.path === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.diffWidth = Math.max(300, ...this.rows.map(row => (row.text.length + 1) * 7 + 50));
  }

  // One commit message, one action: every repository with changes gets
  // `git add -A && git commit`, the way OpenIDEA's Commit covers all the
  // repositories of a project. A repo header's Commit button scopes the same
  // action to that one repository. Failures are reported per repository.
  commitRepos(roots, cx, { clearMessage = false } = {}) {
    if (!this.message.trim() || this.busy || this.loading || !roots.length) return;
    const on = spaceFolder().on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      const failed = [];
      for (const root of roots) {
        try {
          for (const args of [["add", "-A"], ["commit", "-m", message]]) {
            const r = await exec("git", args, { cwd: root, on });
            if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
          }
        } catch (e) { failed.push(`${root.split("/").pop()}: ${e}`); }
      }
      if (context === this.context) {
        if (failed.length) this.note = `Commit failed in ${failed.join(" · ")}`;
        else if (clearMessage) { this.message = ""; this.input.set_value(""); }
      }
      this.busy = false; this.refresh(cx); cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    this.commitRepos(this.repos.filter((root) => (this.data[root]?.files ?? []).length > 0), cx, { clearMessage: true });
  }

  commitRepo(root, cx) {
    this.commitRepos([root], cx);
  }

  repoHeader(root, t) {
    const d = this.data[root] ?? { files: [] };
    const name = root.split("/").pop();
    const add = d.files.reduce((n, f) => n + f.add, 0), del = d.files.reduce((n, f) => n + f.del, 0);
    const canCommit = Boolean(this.message.trim()) && !this.busy && !this.loading;
    return h_flex().id(`repo-header-${root}`).h(26).flex_none().px(8).gap(6).items_center().mt(4)
      .child(div().text_size(11).font_semibold().text_color(t.muted).truncate().max_w(220).child(name))
      .when(Boolean(d.branch), (e) => e.child(div().text_size(10).px(5).py(1).rounded(4).border_1().border_color(t.border).text_color(t.dim).child(d.branch)))
      .when(d.ahead > 0, (e) => e.child(div().text_size(10).text_color(t.ansi2).child(`\u2191${d.ahead}`)))
      .when(d.behind > 0, (e) => e.child(div().text_size(10).text_color(t.ansi1).child(`\u2193${d.behind}`)))
      .when(d.files.length > 0, (e) => e.child(div().text_size(10).text_color(t.dim).child(`${d.files.length} file${d.files.length === 1 ? "" : "s"}`)))
      .when(d.files.length === 0 && !d.error, (e) => e.child(div().text_size(10).text_color(t.ansi2).child("clean")))
      .when(Boolean(d.error), (e) => e.child(div().text_size(10).text_color(t.ansi1).child(d.error)))
      .child(div().flex_1())
      .when(add > 0, (e) => e.child(div().text_size(10).text_color(t.ansi2).child(`+${add}`)))
      .when(del > 0, (e) => e.child(div().text_size(10).text_color(t.ansi1).child(`−${del}`)))
      .when(d.files.length > 0, (e) => e.child(div().id(`commit-${root}`).h(18).px(6).flex_none().items_center().rounded(5).text_size(10)
        .bg(canCommit ? t.solid : t.raised).text_color(canCommit ? t.solid_foreground : t.dim)
        .when(canCommit, (el) => el.cursor_pointer())
        .on_click((_e, cx) => { if (canCommit) this.commitRepo(root, cx); })
        .child("Commit")));
  }

  fileRow(f, t) {
    const parts = f.path.split("/"), name = parts.pop();
    const selected = this.open?.root === f.root && this.open?.path === f.path;
    return h_flex().id(`change-${f.root}-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(selected, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pickFile(f.root, f.path, cx))
      .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
      .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
      .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
  }

  diffRow({ kind, number, text }, t) {
    if (kind === "@") return div().w_full().px(12).h(20).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(20).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(30).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    const { folder, on } = spaceFolder();
    if (JSON.stringify({ folder, on }) !== this.context) this.refresh(cx);
    const t = theme();
    const all = this.allFiles();
    const add = all.reduce((n, f) => n + f.add, 0), del = all.reduce((n, f) => n + f.del, 0);
    const dirtyCount = this.repos.filter((root) => (this.data[root]?.files ?? []).length > 0).length;
    const enabled = Boolean(this.message.trim() && dirtyCount > 0 && !this.busy && !this.loading);
    const listRows = [];
    for (const root of this.repos) {
      listRows.push(this.repoHeader(root, t));
      for (const f of (this.data[root]?.files ?? []).map((f) => ({ root, ...f }))) listRows.push(this.fileRow(f, t));
    }
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${all.length} files`))
        .when(this.repos.length > 1, (e) => e.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.repos.length} repos`)))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(listRows.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(listRows))
        .when(!listRows.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || this.discoverError || (this.loading ? "Loading changes…" : "No git repository"))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files per repository")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(11)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.diffWidth).h_full().child(v_virtual_list("changes-diff", this.rows.length, 20, (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && all.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : dirtyCount > 1 ? `Commit ${dirtyCount} repos` : "Commit")));
  }
}
