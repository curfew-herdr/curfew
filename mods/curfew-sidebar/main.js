// que's sidebar, in herdr: projects (git repos) and their workspaces (spaces), drawn the way
// que draws them. A row is a dot and a name; its word and its ⋯ come under the pointer. Three
// sections, each under a full-width head bar with its count that folds as a project's head does
// (remembered with those): TERMINALS, the spaces outside any repo (sessions), and PROJECTS, a head
// per repo with its worktree spaces under it; they scroll together. The agents are not listed
// here: the layout puts herdr's `agents` list under this block.
// props.role: "list" (default), "strip" (the 40px title strip: search), "foot" (settings).
//
// A project's + opens the + menu (mods/curfew-new-session, props kind "worktree"). Its Terminal
// and agents make a workspace que's way, at once (workspace.mjs: a generated name for the branch
// and the folder, a fetch, origin/<default> as the base, the .worktreeinclude files, que.toml's
// setup ahead of the agent), on the project's machine: for a project on another machine the steps
// run there, under that machine's home folder, and the space opens there. The menu hands the
// request over through shared("curfew-new-workspace")
// and closes, since closing an overlay cancels its tasks; this list takes it, runs the steps and
// shows a preparing row under the project (the neutral working mark and the step) until the new
// space's own row takes its place, or the reason it failed until dismissed. The menu then sends
// `curfew-sidebar.take`: render() sees the shared change too, but only while the window draws
// (not behind a locked screen), and the work shouldn't wait for that.
// `curfew-sidebar.new-workspace` (a key, or `herdr-app do`) opens that menu for the shown space's project.
//
// A project's ⋯, or a right-click on its head, opens its menu (mods/curfew-project, props kind
// "menu"): New workspace… is the +; Remove project… works out here what removing it would close
// and delete (remove.mjs) and opens que's "Remove <project>?" dialog (kind "remove") with that.
// Both hand their choice back the + menu's way (shared "curfew-project-action" and
// "curfew-remove-project", then `curfew-sidebar.take`). The removal runs here, in que's order: the
// project's spaces close (their terminals' pids read first), the worktrees the dialog's checkbox
// chose show as rows under the project, their processes get 5 s to end (then SIGKILL, by those
// pids only), and each worktree is deleted in turn, its row going once it has, or saying why not.
// `curfew-sidebar.remove-project` opens that dialog for the shown space's project.
//
// A space's ⋯, or a right-click on its row, opens que's space menu (mods/curfew-project, props kind
// "space") in place of herdr's: herdr's items, its Close handed back the project menu's way (action
// "close"). A workspace whose worktree may go with it (remove.mjs's keptOnClose: on this computer,
// a linked worktree under ~/.herdr/worktrees, no other space in it) gets que's Close dialog (kind
// "close"), told here whether it has uncommitted changes; any other space gets herdr's own Close,
// which leaves the folder. The dialog's answer comes back through shared "curfew-close-workspace".
// Its checkbox, checked once more against where the space is now, runs Remove project's steps for
// that one space and that one worktree: one row under the project, the same steps and failures.
// Several may run at once, and a workspace may be made meanwhile; Remove project waits for them.
// `curfew-sidebar.close-workspace` asks that for the shown space.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, machines, run, openOverlay, closeOverlay, exec, hc, layout, theme, watchFolder, pickFolder, props, home, readTextFile, shared, setShared, notify, nextCommand, window as appWindow, settings } from "herdr";
import { Failure, prepareWorkspace, randomName, remoteHost, worktreeRoot } from "./workspace.mjs";
import { isClaude, nextTitles, paneTitle, cleanKept, runningName } from "./titles.mjs";
import { planRemoval, recordProcesses, stopProcesses, deleteWorktrees, isDirty, keptOnClose } from "./remove.mjs";

// que's row titles (titles.mjs): { titles: space -> the name its Claude session gave itself,
// seen: terminal -> the name it showed last }, kept across restarts.
const TITLES = "curfew-sidebar.titles";

// The mono text's font is the terminal font: the layout's own if it sets one, else the person's
// pick in Settings > Look, else herdr's JetBrains Mono (also the answer when settings() has none).
const monoFont = () => {
  try {
    const own = settings()?.font_family;
    return typeof own === "string" && own ? own : "JetBrains Mono";
  } catch { return "JetBrains Mono"; }
};
// The labels' font: a layout names its own with "label_font" in any block's props (sumi-work
// does); without one they are the mono font, as in Curfew.
const labelFont = () => {
  const seek = (node) => {
    const own = node?.content?.props?.label_font;
    if (typeof own === "string" && own) return own;
    for (const child of node?.children ?? []) { const found = seek(child); if (found) return found; }
    return null;
  };
  try { return seek(layout()) ?? monoFont(); } catch { return monoFont(); }
};
// A section head's label: the bare name.
const sectionLabel = (name) => name;
const icon = (name, size = 14) => svg(`mods/curfew-sidebar/${name}.svg`).size(size).flex_none();

// The + menu's requests for a new workspace: [{ id, at, repo, key, project, machine, from, tab,
// argv }] (mods/curfew-new-session; machine: the project's, null for this computer). One older
// than STALE (left over from a quit, say) is dropped.
const NEW_WORKSPACE = "curfew-new-workspace";
const STALE = 30_000;
// A made workspace whose space hasn't shown by then says so.
const OPENING = 20_000;
// The project menu's choices, [{ id, at, key, action: "new" | "remove" }] (the space menu's Close:
// { id, at, action: "close", space }), the Remove dialog's requests, [{ id, at, key, spaces,
// worktrees }], and the Close dialog's, [{ id, at, space, key, path, delete }] (mods/curfew-project):
// taken as the + menu's are.
const PROJECT_ACTION = "curfew-project-action";
const REMOVE_PROJECT = "curfew-remove-project";
const CLOSE_WORKSPACE = "curfew-close-workspace";
// A project's main checkout, from its key (where git keeps the repository: <main>/.git).
const mainOf = (key) => JSON.parse(key)[1].replace(/\/\.git$/, "");
// A project's machine, from its key: its name, or null for this computer.
const machineOf = (key) => {
  const m = JSON.parse(key)[0];
  return typeof m === "string" && m ? m : null;
};
// A workspace being made is the project's by its key, else by its main checkout on the same
// machine (one path on two machines is two projects).
const madeIn = (job, key) => job.key === key || (job.machine === machineOf(key) && job.repo === mainOf(key));
// Paths with ~ for the home folder, as que writes them: `dir` is the home on the path's machine.
const tilde = (text, dir) => (dir ? text.split(dir).join("~") : text);
// A key from another mod, as [machine, git dir], or null when it isn't one.
function parseKey(key) {
  try {
    const k = JSON.parse(key);
    return Array.isArray(k) && typeof k[1] === "string" && k[1] ? k : null;
  } catch {
    return null;
  }
}

// The Remove dialog's overlay: tall enough for its card with the checkbox checked and the
// worktrees listed (8 rows, then the list scrolls), the body's lines guessed generously from the
// length of the path it names. The card sizes to its content in the middle of the overlay: the
// room it doesn't need stays empty, but a card taller than the overlay would be cut.
function dialogHeight(plan, busy, path) {
  const lines = Math.ceil((72 + path.length) / 44);
  const list = plan.worktrees.length ? 80 + Math.min(plan.worktrees.length, 8) * 22 + (plan.outside ? 22 : 0) : 0;
  return 190 + lines * 22 + list + (busy ? 32 : 0);
}

// The Close dialog's overlay: its card is 271 tall with the checkbox checked (245 without), dirty
// or not (mods/curfew-project's renderClose), and a card taller than the overlay would be cut.
const CLOSE_HEIGHT = 280;

// The working mark: four 3px dots on a 2×2 grid at a 5px pitch, rippling from the top-left.
// "frames" samples que's ripple every 100 ms (the timing of que's menu-bar mark): each dot grows
// 360 ms, holds 300, shrinks 360 and rests 180; the top-right and bottom-left run 120 ms behind
// the top-left, the bottom-right 240. "pulse" is a smooth fade, the top-left eased ahead.
const MARK = "frames";
const scale = (t, delay) => {
  const u = (((t - delay) % 1200) + 1200) % 1200;
  return u < 360 ? u / 360 : u < 660 ? 1 : u < 1020 ? 1 - (u - 660) / 360 : 0;
};
const glyph = (s) => (s < 0.05 ? " " : s < 0.4 ? "·" : s < 0.75 ? "•" : "●");
const RIPPLE = [0, 120, 120, 240].map((delay) => Array.from({ length: 12 }, (_, i) => glyph(scale(i * 100, delay))));
const EASE = ["ease-out", "ease-in-out", "ease-in-out", "ease-in"];

function workingMark(color) {
  const dot = (i) =>
    MARK === "frames"
      ? div().size(3).flex().items_center().justify_center().font_family(monoFont()).text_size(6).text_color(color).frames(RIPPLE[i], 100)
      : div().size(3).rounded_full().bg(color).loop("opacity", { from: 0.15, to: 1, period: 1200, easing: EASE[i] });
  return v_flex().size(8).gap(2)
    .child(h_flex().gap(2).child(dot(0)).child(dot(1)))
    .child(h_flex().gap(2).child(dot(2)).child(dot(3)));
}

// que's --fg-secondary (#c9c9c9) lies between foreground and muted; the theme has no name for it.
function between(a, b, w) {
  const ch = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(ch(a, i) * (1 - w) + ch(b, i) * w).toString(16).padStart(2, "0")).join("");
}

const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, ps) {
  const tabs = new Set(s.tabs.map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);

// Programs in front of a shell that aren't agents (a dev server, a watcher): que's `›_`.
function running(s, ps) {
  const tabs = new Set(s.tabs.map((c) => c.id));
  const busy = ps.filter((p) => tabs.has(p.tab) && p.terminal && p.program && !p.program.shell && !p.program.agent);
  return [...new Set(busy.map((p) => (p.program.key === "program" ? p.program.name : p.program.key)))];
}

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

// How a row reads: herdr's status in que's tones, the weight of its name, its word.
function statusLook(s, bg, t) {
  const changed = Math.max(0, ...s.tabs.map((c) => c.changed_at ?? 0));
  switch (s.status) {
    case "blocked": return { dot: t.blocked, name: t.foreground, word: "needs input", tone: t.blocked, loud: true };
    case "done": return { dot: t.done, name: t.foreground, word: changed ? `done · ${ago(changed)}` : "done", loud: true };
    case "working": return { mark: true, name: between(t.foreground, t.muted, 0.45), word: "working", loud: true };
    case "idle": return { dot: t.idle, name: t.dim, word: ["idle", ...bg].join(" · ") };
    default: return { dot: t.unknown, name: t.dim, word: bg.length ? bg.join(" · ") : "shell" };
  }
}

export default class QueSidebar extends View {
  init(_props, cx) {
    this.role = props()?.role ?? "list";
    this.hover = null; // the row or head under the pointer
    if (this.role !== "list") return;
    this.git = {}; // where() -> { top, repo, name, branch, ahead, behind, linked }; null: no repo
    this.asking = new Set();
    this.watching = new Set();
    this.working = {}; // space -> it was working at the last render
    this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? "[]"));
    this.jobs = []; // workspaces being made: { id, key, repo, machine, project, from, name, path, step, error }
    this.homes = {}; // other machines' home folders, by name, once asked (their jobs' worktree roots)
    this.removals = []; // worktrees being deleted, apart from the jobs: { id, key, project, name, path, step, error }
    this.removing = new Set(); // the projects (keys) being removed
    this.planning = new Set(); // the projects whose Remove dialog is being worked out
    this.retiring = []; // workspaces closing with their worktrees, until the deletion ends: { key, path }
    this.weighing = new Set(); // the spaces whose Close dialog is being worked out
    this.handled = new Set(); // the requests taken
    this.names = new Set(); // names drawn by the jobs, until their branches exist
    this.host = { exec, hc, readTextFile, home, log: (m) => console.log(`curfew-sidebar: ${m}`) };
    const kept = cleanKept(shared(TITLES));
    this.titles = kept.titles;
    this.seenTitles = kept.seen;
    if (kept.changed) setShared(TITLES, { titles: kept.titles, seen: kept.seen });
    // Commits made elsewhere and other machines' repos: looked at again now and then.
    cx.timer.every(60000, (cx) => {
      if (appWindow()?.active) this.ask(Object.keys(this.git), cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        // cx first: it throws in a build a reload has replaced, so a loop left from one ends here
        // rather than acting on the command with old code.
        cx.notify();
        if (command === "new-workspace") await this.newWorkspaceHere(cx);
        else if (command === "remove-project") await this.removeProjectHere(cx);
        else if (command === "close-workspace") await this.closeWorkspaceHere(cx);
        else if (command === "take") this.take(cx);
      }
    });
    this.take(cx); // one handed over while this was reloading
  }

  ask(keys, cx) {
    const fresh = [...new Set(keys)].filter((k) => !this.asking.has(k));
    if (!fresh.length) return;
    fresh.forEach((k) => this.asking.add(k));
    cx.spawn(async (cx) => {
      for (const k of fresh) {
        try { this.git[k] = await this.gitOf(k, cx); } catch { this.git[k] ??= null; }
        this.asking.delete(k);
      }
      cx.notify();
    });
  }

  // A place's repo, branch and distance from its upstream. Reads only, so nothing under .git
  // changes and the watch below never wakes itself.
  async gitOf(key, cx) {
    const [on, cwd] = JSON.parse(key);
    if (!cwd) return null;
    const git = (args) => exec("git", args, { cwd, on, timeout: 5000 });
    const r = await git(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--abbrev-ref", "HEAD"]);
    if (r.code !== 0) return null;
    const [top, common, head] = r.stdout.trim().split("\n");
    const ab = await git(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]);
    const [ahead, behind] = ab.code === 0 ? ab.stdout.trim().split(/\s+/).map(Number) : [0, 0];
    if (!on) this.watch(common, cx);
    return {
      top,
      repo: JSON.stringify([on, common]),
      name: common.endsWith("/.git") ? base(common.slice(0, -5)) : base(common).replace(/\.git$/, ""),
      branch: head && head !== "HEAD" ? head : null,
      ahead: ahead || 0,
      behind: behind || 0,
      linked: common !== `${top}/.git`,
    };
  }

  // A commit, checkout or fetch in a local repo: look at its places again.
  watch(common, cx) {
    if (this.watching.has(common)) return;
    this.watching.add(common);
    const repo = JSON.stringify([null, common]);
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          await watchFolder(common);
          this.ask(Object.keys(this.git).filter((k) => this.git[k]?.repo === repo), cx);
        }
      } catch { this.watching.delete(common); }
    });
  }

  hovered(id, on, cx) {
    const next = on ? id : this.hover === id ? null : this.hover;
    if (next !== this.hover) { this.hover = next; cx.notify(); }
  }

  // A project's head (by its repo's key) or a section's (`section:<name>`, which no key can be).
  fold(key, cx) {
    this.folded.has(key) ? this.folded.delete(key) : this.folded.add(key);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  // A space's ⋯, and a right-click on its row: que's space menu (mods/curfew-project) in place of
  // herdr's, with herdr's items (Rename; New and Open worktree in a repo, Remove worktree in a linked
  // one; Close), its Close a request (take). `workspace`: that Close may delete the worktree too.
  // One project menu at a time, as projectActions.
  menu(s, g) {
    const git = g ? (g.linked ? "linked" : "main") : null;
    const n = 2 + (git ? 2 : 0) + (git === "linked" ? 1 : 0);
    if (this.projectMenu) closeOverlay(this.projectMenu);
    this.projectMenu = openOverlay({ mod: "curfew-project", kind: "popup", width: 200, height: 10 + 31 * n,
      props: { kind: "space", space: s.id, git, workspace: !this.kept(s, g, spaces(), panes()) } });
  }

  // que's project +: the + menu, whose Terminal and agents come back here as requests (take). A
  // project on another machine gets it too, told that machine: its workspace is made there.
  newWorkspace(p) {
    const r = p.rows[0];
    // One project menu at a time (a key can open another while one is up): two would both take a
    // `curfew-new-session.terminal` and make two workspaces.
    if (this.projectMenu) closeOverlay(this.projectMenu);
    this.projectMenu = openOverlay({ mod: "curfew-new-session", kind: "popup", width: 250, height: 520,
      props: { kind: "worktree", repo: mainOf(p.repo), key: p.repo, space: r?.s.id ?? null, project: p.name, machine: machineOf(p.repo) } });
  }

  // The shown space's project, for the new-workspace command (asked of git when no render has yet).
  async newWorkspaceHere(cx) {
    const s = spaces().find((x) => x.active);
    if (!s) return;
    const k = where(s, panes());
    const g = this.git[k] ?? (await this.gitOf(k, cx).catch(() => null));
    if (g) this.newWorkspace({ repo: g.repo, name: g.name, rows: [{ s, g }] });
  }

  // The shown space's project, for the remove-project command (as newWorkspaceHere).
  async removeProjectHere(cx) {
    const s = spaces().find((x) => x.active);
    if (!s) return;
    const k = where(s, panes());
    const g = this.git[k] ?? (await this.gitOf(k, cx).catch(() => null));
    if (!g) return;
    this.git[k] ??= g;
    this.askRemove(this.projectFor(g.repo, g.name), cx);
  }

  // The shown space, for the close-workspace command (its git asked as newWorkspaceHere does).
  async closeWorkspaceHere(cx) {
    const s = spaces().find((x) => x.active);
    if (!s) return;
    const k = where(s, panes());
    const g = this.git[k] ?? (await this.gitOf(k, cx).catch(() => null));
    if (g) this.git[k] ??= g;
    this.askClose(s.id, cx);
  }

  // Requests from the + menu, the project and space menus and the Remove and Close dialogs (on their
  // take command, or at a render): each is taken once (by id), one older than STALE is dropped, and
  // the taken ones are cleared from the shared lists.
  take(cx) {
    this.takeFrom(NEW_WORKSPACE, (r) => {
      if (typeof r.repo === "string" && r.repo) this.start(r, cx);
    }, cx);
    // Not inside a render: New workspace… opens the + menu, Close a dialog or closes the space.
    this.takeFrom(PROJECT_ACTION, (r) => cx.timer.after(0, (cx) => this.projectAction(r, cx)), cx);
    this.takeFrom(REMOVE_PROJECT, (r) => this.removeTaken(r, cx), cx);
    this.takeFrom(CLOSE_WORKSPACE, (r) => cx.timer.after(0, (cx) => this.closeTaken(r, cx)), cx);
  }

  takeFrom(name, act, cx) {
    const queue = shared(name);
    if (!Array.isArray(queue) || queue.length === 0) return;
    for (const r of queue) {
      if (!r || typeof r.id !== "string" || this.handled.has(r.id)) continue;
      this.handled.add(r.id);
      if (Date.now() - (Number(r.at) || 0) < STALE) act(r);
    }
    cx.timer.after(0, () => {
      const now = shared(name);
      if (Array.isArray(now) && now.some((r) => this.handled.has(r?.id))) setShared(name, now.filter((r) => !this.handled.has(r?.id)));
    });
  }

  // A project by its key, as the list draws it now; bare once nothing of it is left to draw.
  projectFor(key, name) {
    return this.group(spaces(), panes()).projects.get(key) ?? { repo: key, name: name || base(mainOf(key)), rows: [] };
  }

  // A project's ⋯, and a right-click on its head: its menu (mods/curfew-project), whose choice
  // comes back as a request (take). One project menu at a time, the + menu included.
  projectActions(p) {
    if (this.projectMenu) closeOverlay(this.projectMenu);
    this.projectMenu = openOverlay({ mod: "curfew-project", kind: "popup", width: 200, height: 72, props: { kind: "menu", key: p.repo, project: p.name } });
  }

  // The project menu's choice: New workspace… is the project's +; Remove project… asks first. The
  // space menu's Close names its space, not a project.
  projectAction(r, cx) {
    if (r.action === "close") return this.askClose(r.space, cx);
    if (!parseKey(r.key)) return;
    if (r.action === "new") this.newWorkspace(this.projectFor(r.key));
    else if (r.action === "remove") this.askRemove(this.projectFor(r.key), cx);
  }

  // A workspace of the project is being made (its row shows and hasn't failed).
  creating(key) {
    return this.jobs.some((j) => !j.error && madeIn(j, key));
  }

  // A workspace of the project is closing with its worktree (until that deletion has ended).
  retiringIn(key) {
    return this.retiring.some((c) => c.key === key);
  }

  // Remove project…: what removing it would close and delete, worked out here (remove.mjs), then
  // que's dialog (mods/curfew-project) with that as its props, so the dialog runs no git; its
  // Remove comes back as a request (take). A project on another machine offers no worktrees:
  // deleting them runs on this computer only. Not while one of its workspaces is closing with its
  // worktree, as not while it is being removed.
  askRemove(p, cx) {
    const k = parseKey(p.repo);
    if (!k || this.removing.has(p.repo) || this.retiringIn(p.repo) || this.planning.has(p.repo)) return;
    this.planning.add(p.repo);
    const main = mainOf(p.repo);
    const rows = p.rows ?? [];
    cx.spawn(async () => {
      try {
        const plan = k[0] ? { worktrees: [], outside: 0 } : await planRemoval(this.host, { main, root: worktreeRoot(home()), open: rows.map((r) => ({ top: r.g.top, linked: r.g.linked })) });
        const busy = this.creating(p.repo);
        const shown = main.startsWith(`${home()}/`) ? `~${main.slice(home().length)}` : main;
        if (this.removeDialog) closeOverlay(this.removeDialog);
        this.removeDialog = openOverlay({ mod: "curfew-project", kind: "dialog", modal: true, frame: "none", width: 460, height: dialogHeight(plan, busy, shown),
          props: { kind: "remove", key: p.repo, project: p.name, path: main, workspaces: rows.map((r) => r.s.id), worktrees: plan.worktrees, outside: plan.outside, busy } });
      } catch (e) {
        notify({ title: `Couldn't remove ${p.name}`, body: String(e?.message ?? e), level: "error" });
      } finally {
        this.planning.delete(p.repo);
      }
    });
  }

  // The Remove dialog's request, unless that project's removal is already running, one of its
  // workspaces is closing with its worktree, or one has started being made since the dialog opened.
  removeTaken(r, cx) {
    const k = parseKey(r.key);
    if (!k || this.removing.has(r.key) || this.retiringIn(r.key) || this.creating(r.key)) return;
    this.removeProject(r, k, cx);
  }

  // Removes a project, que's order (retire): its terminals first, then the worktrees asked for.
  // Branches and the main checkout are never touched. What the project leaves behind goes with it:
  // the failed rows of workspaces it was making, and its fold.
  removeProject(r, k, cx) {
    const key = r.key, main = mainOf(key), here = !k[0];
    const sp = spaces(), ps = panes();
    const name = this.group(sp, ps).projects.get(key)?.name ?? base(main);
    const closing = (Array.isArray(r.spaces) ? r.spaces : []).map((id) => sp.find((s) => s.id === id)).filter(Boolean);
    const paths = here && Array.isArray(r.worktrees) ? [...new Set(r.worktrees.filter((p) => typeof p === "string" && p))] : [];
    this.removing.add(key);
    this.jobs = this.jobs.filter((j) => !(j.error && madeIn(j, key)));
    if (this.folded.delete(key)) localStorage.setItem("folded", JSON.stringify([...this.folded]));
    this.retire({ id: r.id, key, project: name, closing, paths, here }, cx, () => this.removing.delete(key));
  }

  // que's order for closing spaces and deleting worktrees, Remove project's and a workspace's Close
  // with its worktree: the pids behind the spaces' terminals are read (on this computer), the
  // spaces close, the worktrees show as rows under the project; once those processes have ended
  // (after 5 s, SIGKILL for those pids only), each worktree is deleted in turn (remove.mjs) and its
  // row goes, or says why it couldn't. `done` runs at the end, however it went.
  retire({ id, key, project, closing, paths, here }, cx, done) {
    const main = mainOf(key), ps = panes();
    const addresses = closing.flatMap((s) => {
      const tabs = new Set(s.tabs.map((c) => c.id));
      return ps.filter((p) => tabs.has(p.tab) && p.terminal).map((p) => p.terminal);
    });
    cx.spawn(async (cx) => {
      // A reload of this mod mid-way loses the redraw (as in make()) and the 5 s timer with it.
      const redraw = () => {
        try {
          cx.notify();
        } catch {}
      };
      const wait = (ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));
      const rows = paths.map((path, i) => ({ id: `${id}-${i}`, key, project, name: base(path), path, step: "stopping", error: "" }));
      const rowOf = (path) => rows.find((row) => row.path === path);
      try {
        const procs = here ? await recordProcesses(this.host, addresses) : [];
        for (const s of closing) run("space.close", { id: s.id, confirmed: true });
        this.removals.push(...rows);
        redraw();
        await stopProcesses(this.host, procs, { wait });
        for (const row of rows) row.step = "waiting"; // its turn comes: one at a time
        redraw();
        await deleteWorktrees(this.host, {
          main,
          root: worktreeRoot(home()),
          paths,
          onStart: (path) => {
            rowOf(path).step = "deleting";
            redraw();
          },
          onEnd: (path, error) => {
            if (error) rowOf(path).error = error.split(home()).join("~");
            else this.removals = this.removals.filter((row) => row !== rowOf(path));
            redraw();
          },
        });
      } catch (e) {
        // Unexpected (the steps answer their failures): the rows still waiting say so.
        for (const row of this.removals) if (rows.includes(row) && !row.error) row.error = String(e?.message ?? e).split(home()).join("~");
      } finally {
        done();
        redraw();
      }
    });
  }

  // Why closing s must leave its worktree on disk ("" when it may go too): remove.mjs's rule on
  // what this list knows of the spaces now; and not while its project is being removed or that
  // worktree is going already.
  kept(s, g, sp, ps) {
    if (g && this.removing.has(g.repo)) return "its project is being removed";
    if (g && this.deleting(g.top)) return "it is being deleted already";
    return keptOnClose({ root: worktreeRoot(home()), space: { machine: s.machine ?? null, top: g?.top ?? null, linked: Boolean(g?.linked) },
      others: sp.filter((x) => x.id !== s.id).map((x) => ({ machine: x.machine ?? null, top: this.git[where(x, ps)]?.top ?? null, place: place(x, ps) })) });
  }

  // A worktree going already: a workspace closing with it, or a removal row that hasn't failed.
  deleting(path) {
    return this.retiring.some((c) => c.path === path) || this.removals.some((row) => row.path === path && !row.error);
  }

  // Close, from the space menu or the close-workspace command: a workspace whose worktree may go
  // with it gets que's Close dialog (mods/curfew-project), its uncommitted changes looked at here
  // first so the dialog runs no git; its answer comes back as a request (take). Any other space
  // gets herdr's own Close, which asks in herdr's dialog and leaves the folder.
  askClose(id, cx) {
    const sp = spaces(), ps = panes(), s = sp.find((x) => x.id === id);
    if (!s || this.weighing.has(id)) return;
    const g = this.git[where(s, ps)];
    if (this.kept(s, g, sp, ps)) return run("space.close", { id });
    const name = this.rowName({ s, g }, false, ps);
    this.weighing.add(id);
    cx.spawn(async () => {
      try {
        const dirty = await isDirty(this.host, g.top);
        if (this.closeDialog) closeOverlay(this.closeDialog);
        this.closeDialog = openOverlay({ mod: "curfew-project", kind: "dialog", modal: true, frame: "none", width: 460, height: CLOSE_HEIGHT,
          props: { kind: "close", space: id, name, key: g.repo, path: g.top, dirty } });
      } catch (e) {
        notify({ title: `Couldn't close ${name}`, body: String(e?.message ?? e), level: "error" });
      } finally {
        this.weighing.delete(id);
      }
    });
  }

  // The Close dialog's answer: the space closes, herdr asking no more. With its checkbox the
  // worktree goes too, Remove project's way for that one space and that one worktree, once it is
  // checked again against where the space is now (git asked when no render has yet); else the
  // space closes alone and a warning says why the worktree stayed. Nothing while its project is
  // being removed.
  closeTaken(r, cx) {
    if (typeof r.space !== "string" || typeof r.key !== "string" || typeof r.path !== "string" || typeof r.delete !== "boolean") return;
    const s = spaces().find((x) => x.id === r.space);
    if (!s || this.removing.has(r.key)) return;
    if (!r.delete) return run("space.close", { id: s.id, confirmed: true });
    const k = where(s, panes());
    cx.spawn(async (cx) => {
      const g = this.git[k] ?? (await this.gitOf(k, cx).catch(() => null));
      const sp = spaces(), ps = panes(), now = sp.find((x) => x.id === r.space);
      if (!now || this.removing.has(r.key) || (g && this.removing.has(g.repo))) return;
      const why = g?.repo === r.key && g.top === r.path ? this.kept(now, g, sp, ps) : "the space has moved out of it";
      if (why) {
        run("space.close", { id: now.id, confirmed: true });
        notify({ title: `Didn't delete ${base(r.path)}`, body: `Only the space closed: ${why}.`.split(home()).join("~"), level: "warning" });
        return;
      }
      const entry = { key: r.key, path: r.path };
      this.retiring.push(entry);
      // An earlier try's failed row for that worktree gives way to this one.
      this.removals = this.removals.filter((row) => !(row.error && row.path === r.path));
      this.retire({ id: r.id, key: r.key, project: g.name, closing: [now], paths: [r.path], here: true }, cx, () => {
        this.retiring = this.retiring.filter((c) => c !== entry);
      });
    });
  }

  // Its row shows at once, under its project (unfolded, and PROJECTS), with the first name
  // drawn. It is made on the request's machine (null: this computer), which the project's key
  // names too: that one counts when the request names none, so a path on another machine is
  // never taken for one here.
  start(r, cx) {
    const key = typeof r.key === "string" ? r.key : null;
    const named = typeof r.machine === "string" && r.machine ? r.machine : parseKey(key)?.[0];
    const machine = typeof named === "string" && named ? named : null;
    const job = { id: r.id, key, repo: r.repo, machine, project: r.project || base(r.repo), from: r.from ?? null, name: randomName(), path: "", step: "preparing", error: "" };
    this.jobs.push(job);
    if ([key, "section:projects"].filter((k) => k && this.folded.delete(k)).length) localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.spawn(async (cx) => this.make(job, r, cx));
  }

  // Where a job's steps run: this computer's host, or one on the job's machine (workspace.mjs's
  // remoteHost) with that machine's home folder, asked of it once and kept. A machine that isn't
  // connected, or doesn't say where its home is, fails the job.
  async hostOn(machine) {
    if (!machine) return this.host;
    if (!machines().some((m) => m.name === machine && m.layout === "ready")) throw new Failure(`${machine} is not connected`);
    if (!this.homes[machine]) {
      let r;
      try {
        r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine, timeout: 10_000 });
      } catch (e) {
        throw new Failure(`could not reach ${machine}: ${e?.message ?? e}`);
      }
      const dir = r.code === 0 ? (r.stdout ?? "").trim().replace(/\/+$/, "") : "";
      if (!dir.startsWith("/")) throw new Failure(`could not read the home folder on ${machine}`);
      this.homes[machine] = dir;
    }
    return remoteHost({ exec, machine, home: this.homes[machine], log: (m) => this.host.log(`${machine}: ${m}`) });
  }

  // The steps, then the space: in the worktree, on the job's machine, its first tab the agent
  // (with que.toml's setup ahead of it) or a shell. A step that fails leaves nothing behind and
  // its reason on the row.
  async make(job, r, cx) {
    // A reload of this mod mid-way must not stop the steps half done: only the redraw is lost.
    const redraw = () => {
      try {
        cx.notify();
      } catch {}
    };
    // The home folder on the job's machine, for its paths shown with ~ (unknown until asked).
    const dir = () => (job.machine ? this.homes[job.machine] : home());
    try {
      const host = await this.hostOn(job.machine);
      const made = await prepareWorkspace(host, { repo: job.repo, agent: Array.isArray(r.argv) && r.argv.length ? r.argv : null }, {
        first: job.name,
        taken: this.names,
        onName: (name, path) => {
          job.name = name;
          job.path = path;
          redraw();
        },
        onStep: (step) => {
          job.step = step;
          redraw();
        },
        onWarning: (warning) => notify({ title: `que.toml ignored in ${job.project}`, body: warning.replace(/^que\.toml ignored: /, ""), level: "warning" }),
      });
      job.step = "opening";
      const shown = spaces().find((s) => s.active)?.id ?? null;
      // Unnamed, so it follows its folder and nests under the repo, like herdr's own worktree spaces.
      run("space.new", { folder: made.path, machine: job.machine ?? "", ...(typeof r.tab === "string" && r.tab ? { tab: r.tab } : {}), ...(made.argv ? { argv: made.argv } : {}) });
      // herdr shows a new space, as que shows the new workspace; but que never pulls back someone
      // who has gone to another space since asking.
      if (job.from && shown && shown !== job.from) run("space.select", { id: shown });
      redraw();
      cx.timer.after(OPENING, (cx) => {
        if (this.jobs.includes(job) && !job.error) {
          job.error = `its space did not open; the worktree is at ${tilde(job.path, dir())}`;
          cx.notify();
        }
      });
    } catch (e) {
      job.error = tilde(e instanceof Failure ? e.message : String(e?.message ?? e), dir());
      redraw();
    }
  }

  // The preparing row goes once the made space's own row can show (git has answered for it): a
  // space on the job's machine, in its worktree.
  settle(sp, ps) {
    const shows = (job) => sp.some((s) => (s.machine || null) === job.machine && (s.folder === job.path || place(s, ps) === job.path) && this.git[where(s, ps)]);
    if (this.jobs.some((j) => !j.error && j.step === "opening" && shows(j))) this.jobs = this.jobs.filter((j) => j.error || j.step !== "opening" || !shows(j));
  }

  // A failed row's ×: a workspace that wasn't made, or a worktree that wasn't deleted.
  dismiss(job, cx) {
    this.jobs = this.jobs.filter((j) => j !== job);
    this.removals = this.removals.filter((j) => j !== job);
    cx.notify();
  }

  // The Terminals +: herdr's + menu (Terminal, Start an agent), each choice a new session in the
  // home folder (mods/curfew-new-session).
  newSession() {
    openOverlay({ mod: "curfew-new-session", kind: "popup", width: 250, height: 360 });
  }

  // The PROJECTS +: a folder opened as a space, which shows under its repo once git has answered.
  // The system's folder dialog browses this computer only, so while another machine is connected
  // curfew's folder dialog (mods/curfew-folder) asks instead: it browses the folders of the machine
  // chosen in it and opens the space itself.
  addProject(cx) {
    if (machines().some((m) => m.name && m.layout === "ready")) {
      openOverlay({ mod: "curfew-folder", kind: "dialog", width: 520, height: 500 });
      return;
    }
    cx.spawn(async () => {
      const folder = await pickFolder({ prompt: "Add project" });
      if (folder) run("space.new", { folder });
    });
  }

  // A 22px line icon, faint until the pointer is on it.
  ghost(id, name, tip, t, action) {
    return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(2).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(icon(name, 16));
  }

  mono(text, color) {
    return div().flex_none().font_family(labelFont()).text_size(11).text_color(color).child(text);
  }

  // A section is open unless its head was folded.
  opened(key) {
    return !this.folded.has(`section:${key}`);
  }

  // A section's head, a bar the sidebar's full width: it folds as a project's does. Its label
  // sits at the left; under the pointer it takes `hover` and a chevron comes in before the label
  // in a 16px slot, moving it right. At its right, always, its count, then its button, if any,
  // which doesn't fold it. A `border` line runs along its top; `top`: the room above that.
  section(key, label, t, { count, button = null, top = 0 }) {
    const id = `section-${key}`, hot = this.hover === id, open = this.opened(key);
    return h_flex().id(id).h(30).mt(top).pl(14).pr(11).gap(6).flex_none().items_center()
      .border_t(1).border_color(t.border)
      .when(hot, (el) => el.bg(t.hover))
      .on_hover((on, cx) => this.hovered(id, on, cx))
      .on_click((_e, cx) => this.fold(`section:${key}`, cx))
      .when(hot, (el) => el.child(h_flex().w(16).flex_none().justify_center().text_color(t.muted)
        .child(icon(open ? "chevron-down" : "chevron-right"))))
      .child(div().flex_1().font_family(labelFont()).text_size(10).font_medium().text_color(between(t.foreground, t.muted, 0.45)).child(sectionLabel(label)))
      .child(this.mono(String(count), t.dim))
      .when(Boolean(button), (el) => el.child(button));
  }

  // A project's head: it folds; under the pointer its + and ⋯ (the ⋯ not while it is being
  // removed); a right-click opens the ⋯'s menu. A project on another machine names it here, once
  // for all its rows: its key holds the machine, so every space under it is on that one.
  head(p, t) {
    const id = `head-${p.repo}`, hot = this.hover === id, open = !this.folded.has(p.repo), removing = this.removing.has(p.repo);
    const done = p.rows.filter((r) => r.s.status === "done" && !r.s.active).length;
    const machine = JSON.parse(p.repo)[0];
    return h_flex().id(id).h(26).mt(2).px(8).gap(6).flex_none().items_center().rounded(4)
      .when(hot, (el) => el.bg(t.hover))
      .tooltip(JSON.parse(p.repo)[1].replace(/\/\.git$/, ""))
      .on_hover((on, cx) => this.hovered(id, on, cx))
      .on_click((_e, cx) => this.fold(p.repo, cx))
      .on_mouse_down("right", () => {
        if (!this.removing.has(p.repo)) this.projectActions(p);
      })
      .child(h_flex().w(16).flex_none().justify_center().text_color(hot ? t.muted : t.dim)
        .child(icon(hot ? (open ? "chevron-down" : "chevron-right") : "folder")))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium()
        .text_color(hot ? between(t.foreground, t.muted, 0.45) : t.muted).child(p.name))
      .when(Boolean(machine), (el) => el.child(this.mono(machine, t.dim)))
      .when(!open && !hot, (el) => el.child(h_flex().flex_none().font_family(labelFont()).text_size(11).text_color(t.dim)
        .when(done > 0, (c) => c.child(div().text_color(t.done).child(`${done} done`)).child(div().child(" · ")))
        .child(String(p.rows.length))))
      .when(hot, (el) => el.child(this.ghost(`new-${p.repo}`, "plus", "New workspace: a terminal or an agent in a new worktree", t, () => this.newWorkspace(p))))
      .when(hot && !removing, (el) => el.child(h_flex().id(`more-${p.repo}`).size(18).flex_none().items_center().justify_center().rounded(2).text_color(t.dim)
        .hover((st) => st.bg(t.selected).text_color(t.foreground)).tooltip("More actions")
        .on_click((_e, cx) => { cx.stop_propagation(); this.projectActions(p); })
        .child("⋯")));
  }

  // A workspace being made: que's preparing row, the working mark in the neutral tone and the
  // step it is on where `›_` would sit. Once a step has failed: the bad tone's dot, `failed` and
  // ×, and the reason on a line under it (whole in its tooltip); nothing of it is left on disk.
  // A worktree being deleted (Remove project, or its workspace's Close) shows the same way, its
  // steps `stopping` (its terminals' processes ending), `waiting` (for its turn) and `deleting`;
  // failed, the worktree is still there.
  jobRow(job, t) {
    const id = `job-${job.id}`, failed = Boolean(job.error);
    const row = h_flex().id(id).h(26).px(8).gap(6).flex_none().items_center().rounded(4)
      .when(this.hover === id, (el) => el.bg(t.hover))
      .on_hover((on, cx) => this.hovered(id, on, cx))
      .child(h_flex().size(16).flex_none().items_center().justify_center()
        .child(failed ? div().size(5).rounded_full().bg(t.ansi9) : workingMark(t.idle)))
      .child(div().flex_1().min_w(0).truncate().text_color(failed ? t.foreground : between(t.foreground, t.muted, 0.45)).child(job.name))
      .child(this.mono(failed ? "failed" : job.step, failed ? t.ansi9 : t.dim))
      .when(failed, (el) => el.child(h_flex().id(`dismiss-${job.id}`).size(18).flex_none().items_center().justify_center().rounded(2)
        .text_color(t.dim).hover((st) => st.bg(t.selected).text_color(t.foreground)).tooltip("Dismiss")
        .on_click((_e, cx) => { cx.stop_propagation(); this.dismiss(job, cx); })
        .child("×")));
    if (!failed) return row;
    return v_flex().flex_none().child(row)
      .child(div().id(`${id}-error`).pl(30).pr(8).pb(4).font_family(labelFont()).text_size(11).text_color(t.ansi9).truncate().tooltip(job.error).child(job.error));
  }

  // que's titles: each Claude session's name for its space, saved when one changes.
  follow(sp, ps) {
    const spaceOf = new Map();
    for (const s of sp) for (const c of s.tabs) spaceOf.set(c.id, s.id);
    const sessions = ps.filter((p) => isClaude(p) && spaceOf.has(p.tab)).map((p) => ({ space: spaceOf.get(p.tab), terminal: p.terminal, title: paneTitle(p) }));
    const r = nextTitles(this.titles, this.seenTitles, sessions, sp.map((s) => s.id));
    const seenChanged = JSON.stringify(r.seen) !== JSON.stringify(this.seenTitles);
    this.titles = r.titles;
    this.seenTitles = r.seen;
    if (r.changed || seenChanged) setShared(TITLES, { titles: r.titles, seen: r.seen });
  }

  // que's row name: a space someone named keeps its name; else the name its Claude session gave
  // itself (titles.mjs); else, for a session, the program running in it, as its tab says it
  // (caffeinate, nvim; a shell names nothing); else the branch (a worktree's generated name);
  // else herdr's name (a session's folder).
  rowName({ s, g }, session, ps) {
    return s.named ? s.name : this.titles[s.id] || (session && runningName(s, ps)) || (g?.branch ? g.branch : s.name);
  }

  row({ s, g }, session, t, ps) {
    const id = `row-${s.id}`, hot = this.hover === id, bg = running(s, ps), look = statusLook(s, bg, t);
    const name = this.rowName({ s, g }, session, ps);
    // The branch isn't on the row (que keeps it to the hover card): a worktree's generated name
    // means nothing next to its session's name. It shows in the row's tooltip instead, as a
    // session's folder does.
    const branch = g?.branch && g.branch !== name ? g.branch : "";
    const folder = session ? place(s, ps) : "";
    const tip = branch ? `branch ${branch}` : folder.startsWith(`${home()}/`) || folder === home() ? `~${folder.slice(home().length)}` : folder;
    const ab = [g?.ahead ? `↑${g.ahead}` : "", g?.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" ");
    const mark = look.mark ? workingMark(t.accent) : session && !look.loud ? this.mono("›_", t.dim) : div().size(5).rounded_full().bg(look.dot);
    // A session on another machine names it; a workspace leaves that to its project's head.
    const machine = session ? s.machine : null;
    return h_flex().id(id).h(26).px(8).gap(6).flex_none().items_center().rounded(4)
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active && hot, (el) => el.bg(t.hover))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_hover((on, cx) => this.hovered(id, on, cx))
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", () => this.menu(s, g))
      .child(h_flex().size(16).flex_none().items_center().justify_center().child(mark))
      .child(div().flex_1().min_w(0).truncate().text_color(s.active ? t.foreground : look.name).child(name))
      .when(Boolean(machine), (el) => el.child(this.mono(machine, t.dim)))
      .when(!hot && Boolean(ab), (el) => el.child(this.mono(ab, t.dim)))
      .when(!hot && !look.mark && bg.length > 0, (el) => el.child(this.mono("›_", t.dim)))
      .when(hot, (el) => el.child(this.mono(look.word, look.tone ?? t.dim))
        .child(h_flex().id(`more-${s.id}`).size(18).flex_none().items_center().justify_center().rounded(2).text_color(t.dim)
          .hover((st) => st.bg(t.selected).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.menu(s, g); })
          .child("⋯")));
  }

  render(cx) {
    const t = theme();
    if (this.role === "strip") {
      return h_flex().size_full().bg(t.chrome).pr(10).items_center().justify_end()
        .child(this.ghost("search", "search", "Search spaces", t, () => run("mod.open", { name: "picker" })));
    }
    if (this.role === "foot") {
      return h_flex().size_full().bg(t.chrome).px(5).gap(2).items_center()
        .child(this.ghost("settings", "gear", "Settings", t, () => run("app.settings")));
    }
    const ps = panes(), sp = spaces();
    this.take(cx);
    // New places, and places where an agent's turn just ended (it may have committed).
    const due = [];
    for (const s of sp) {
      const k = where(s, ps);
      if (!(k in this.git) || (this.working[s.id] && s.status !== "working")) due.push(k);
      this.working[s.id] = s.status === "working";
    }
    if (due.length) this.ask(due, cx);
    this.settle(sp, ps);
    this.follow(sp, ps);
    const { sessions, projects } = this.group(sp, ps);
    // The heads run edge to edge; the rows under them keep a 6px inset.
    const rows = (children) => v_flex().flex_none().px(6).children(children);
    const empty = (text) => div().px(8).py(6).text_size(12).text_color(t.dim).child(text);

    // A folded section draws its head only. TERMINALS and PROJECTS scroll together. The agents are
    // not listed here: the layout puts herdr's `agents` list under this block.
    return v_flex().id("curfew-sidebar").size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(v_flex().id("curfew-sidebar-list").flex_1().min_h(0).pb(8).overflow_y_scrollbar()
        .child(this.section("terminals", "TERMINALS", t, { count: sessions.length, button: this.ghost("session-new", "plus", "New terminal: a shell or an agent outside any project", t, () => this.newSession()) }))
        .when(this.opened("terminals"), (el) => el.child(rows(sessions.map((r) => this.row(r, true, t, ps)))))
        .child(this.section("projects", "PROJECTS", t, { count: projects.size, top: 8, button: this.ghost("project-add", "folder-plus", "Add project: a git repository", t, (cx) => this.addProject(cx)) }))
        .when(this.opened("projects"), (el) => el.child(rows(projects.size === 0
          ? [empty("Add a git repository to start a workspace.")]
          : [...projects.values()].flatMap((p) => [this.head(p, t), ...(this.folded.has(p.repo) ? [] : [...p.rows.map((r) => this.row(r, false, t, ps)), ...[...(p.jobs ?? []), ...(p.removals ?? [])].map((j) => this.jobRow(j, t))])])))));
  }

  // The list's groups: sessions (spaces outside any repo), and projects by their repo's key, each
  // with its spaces (the main checkout first), its workspaces being made and its worktrees being
  // deleted; those two keep a project's head after its last space has gone.
  group(sp, ps) {
    const sessions = [], projects = new Map();
    for (const s of sp) {
      const g = this.git[where(s, ps)];
      if (g === undefined) continue; // shows once git has answered, under its repo
      if (!g) { sessions.push({ s, g }); continue; }
      if (!projects.has(g.repo)) projects.set(g.repo, { repo: g.repo, name: g.name, rows: [] });
      projects.get(g.repo).rows.push({ s, g });
    }
    for (const p of projects.values()) p.rows.sort((a, b) => a.g.linked - b.g.linked);
    for (const job of this.jobs) {
      const key = (job.key && projects.has(job.key) && job.key) || [...projects.keys()].find((k) => madeIn(job, k)) || job.key || JSON.stringify([job.machine, `${job.repo}/.git`]);
      if (!projects.has(key)) projects.set(key, { repo: key, name: job.project, rows: [] });
      (projects.get(key).jobs ??= []).push(job);
    }
    for (const row of this.removals) {
      if (!projects.has(row.key)) projects.set(row.key, { repo: row.key, name: row.project, rows: [] });
      (projects.get(row.key).removals ??= []).push(row);
    }
    return { sessions, projects };
  }
}
