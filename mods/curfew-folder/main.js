// curfew's Add project dialog: browse to a folder on this computer or on a connected machine and
// open it as a new space there. curfew-sidebar's PROJECTS + opens it (no props) while another
// machine is connected, since the system's folder dialog can only browse this computer.
// - "On": this computer, then each connected machine whose layout is ready (curfew-new-session
//   draws the same switch); at first the shown space's machine. Tab and Shift+Tab step through.
// - The folder shown, with that machine's home as ~. Browsing starts at home, and each machine
//   keeps its place while the dialog is open.
// - A filter, then the folder's subfolders: `..` first (not at the root, not while filtering),
//   hidden ones only when the filter starts with ".", a repository marked `git`. Up and Down move
//   the highlight, Enter or a click opens it, Backspace on an empty filter goes up, Esc closes.
// - Add <folder> (Cmd+Enter, Ctrl+Enter off macOS) opens the folder shown as a new space on that
//   machine and closes the dialog, once. On this computer, Browse… asks the system's folder dialog
//   instead; this dialog waits behind it, and a cancel comes back here.
// A folder is listed by one sh script run where it is (exec's `on`), with the folder passed as an
// argument; folder.mjs holds the script and the logic that needs no herdr.
//
// The keyboard: herdr's text input handles Backspace itself even with nothing to delete, so the
// dialog would never hear it. While the filter is empty the dialog holds the keyboard instead:
// Backspace there goes up, and the first character typed starts the filter and moves the keyboard
// into it. Emptying the filter hands the keyboard back. Tab is bound to the dialog's own actions
// (deeper than the app's root, which has a Tab of its own for moving between controls).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { exec, home, machines, spaces, pickFolder, run, props, closeOverlay, theme, window, checking } from "herdr";
import { LIST, LIMIT, parentOf, baseName, tilde, decodeListing, errorText, listRows, startIndex, machineChoices, stepChoice } from "./folder.mjs";

// A listing or a home lookup that takes longer has met an unreachable machine or a stuck disk.
const TIMEOUT = 10_000;
// herdr's own icons, from the person's install (curfew-new-session draws its branch rows the same way).
const ICON = (name) => `mods/workspace-chrome/${name}.svg`;
// Each machine's home: asked of it once, then kept while the app runs.
const HOMES = new Map();
// The keymap is the app's and keeps what is bound, so this binds once per build of this file
// rather than once per dialog.
let bound = false;

// Where a folder can be opened right now.
const places = () => machineChoices(machines());

// A machine's home folder: this computer's herdr knows; another machine is asked.
async function homeOf(machine) {
  if (!machine) return home();
  if (HOMES.has(machine)) return HOMES.get(machine);
  const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine, timeout: TIMEOUT });
  const found = r.code === 0 ? r.stdout.trim() : "";
  if (!found.startsWith("/")) throw new Error(errorText(r.stderr) || `Could not find the home folder on ${machine}.`);
  HOMES.set(machine, found);
  return found;
}

// The subfolders of `path` on `machine` (null: this computer): { folders, capped }.
async function listFolders(path, machine) {
  const r = await exec("sh", ["-c", LIST, "curfew-folder", path], { on: machine, timeout: TIMEOUT });
  if (r.code !== 0) throw new Error(errorText(r.stderr) || "Could not list this folder.");
  return decodeListing(r.stdout);
}

// What a key types into the filter: printable text only, not Enter's or Tab's control characters.
const typed = (text) => typeof text === "string" && text !== "" && [...text].every((c) => c.codePointAt(0) >= 0x20 && c.codePointAt(0) !== 0x7f);

// A footer button: the primary one filled (as herdr's Add a machine draws it), the other outlined,
// a disabled one faded. Long folder names are cut so both buttons fit.
const button = (t, id, text, primary, off, action) =>
  h_flex().id(id).h(28).px(12).flex_none().max_w(280).items_center().rounded(7).text_size(12.5).font_medium()
    .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground))
    .when(off, (el) => el.opacity(0.4))
    .when(!off, (el) => el.cursor_pointer().when(!primary, (b) => b.hover((s) => s.bg(t.hover))))
    .on_click((e, cx) => { if (!off) action(e, cx); })
    .child(div().min_w(0).truncate().child(text));

export default class AddProject extends View {
  init(_props, cx) {
    const shown = spaces().find((s) => s.active)?.machine ?? null;
    this.machine = places().includes(shown) ? shown : null;
    // The folder shown; null until another machine has said where its home is.
    this.path = this.machine ? HOMES.get(this.machine) ?? null : home();
    this.where = new Map(); // machine ("" for this computer) -> the folder it showed, to come back to
    this.listings = new Map(); // machine -> its latest listing: { path, folders, capped, error }
    this.seq = 0; // the load in flight: a reply to an older one is dropped
    this.loading = false;
    this.slow = false; // loading long enough to dim the list
    this.from = null; // the folder just left by going up, highlighted once its parent lists
    this.filter = "";
    this.at = -1;
    this.added = false; // one space per dialog
    this.browsing = false; // the system's folder dialog is open
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Type to filter" });
    this.input.on("change", (_e, cx) => { this.filtered(this.input.value()); cx.notify(); });
    this.input.on("submit", (e, cx) => {
      if (e?.secondary) this.addShown();
      else this.openRow(this.highlighted(), cx);
      cx.notify();
    });
    // A click into the empty filter: the keyboard belongs to the dialog until something is typed.
    this.input.on("focus", () => { if (!this.filter) this.handle.focus(); });
    if (!bound) {
      try {
        cx.bind_keys([
          { keystroke: "tab", action: "curfew_folder_next", context: "CurfewFolder" },
          { keystroke: "shift-tab", action: "curfew_folder_prev", context: "CurfewFolder" },
        ]);
        bound = true;
      } catch {} // the key handler still sees Tab when nothing else takes it
    }
    this.handle.focus();
    // `herdr-app check` draws the first frame only: no listing to wait for there.
    if (checking()) return;
    // As herdr's palette does: the overlay can take the keyboard back while it opens.
    cx.timer.after(600, () => this.focusTyping());
    this.load(cx);
  }

  close() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  rows() {
    return listRows(this.path, this.listings.get(this.machine ?? "") ?? null, this.filter);
  }

  highlighted() {
    const rows = this.rows();
    return rows[Math.min(this.at, rows.length - 1)] ?? null;
  }

  // The keyboard goes to the filter while it has text, else to the dialog (see the header).
  focusTyping() {
    if (this.filter) this.input.focus();
    else this.handle.focus();
  }

  // The filter changed, typed or set here: the highlight goes to the first match.
  filtered(value) {
    if (value === this.filter) return;
    this.filter = value;
    this.at = startIndex(this.rows(), null);
    this.scroll.scroll_to_item(Math.max(0, this.at));
    if (!value) this.handle.focus();
  }

  // Sets the filter from here (a key the dialog took, or a new folder clearing it).
  setFilter(value) {
    this.filtered(value);
    if (this.input.value() !== value) {
      this.input.set_value(value);
      this.input.set_selected_range({ start: value.length, end: value.length });
    }
    this.focusTyping();
  }

  move(delta) {
    const n = this.rows().length;
    if (!n) return;
    // Stops at the ends, as herdr's palette does: wrapping jumps out of sight in a long folder.
    this.at = Math.min(n - 1, Math.max(0, this.at + delta));
    this.scroll.scroll_to_item(this.at);
  }

  open(path, cx, from = null) {
    this.path = path;
    this.from = from;
    this.setFilter("");
    this.load(cx);
  }

  openRow(row, cx) {
    if (!row || this.added) return;
    this.open(row.path, cx, row.up ? baseName(this.path) : null);
  }

  up(cx) {
    const parent = parentOf(this.path);
    if (parent !== null) this.open(parent, cx, baseName(this.path));
  }

  select(machine, cx) {
    if (machine === this.machine) return;
    if (this.path !== null) this.where.set(this.machine ?? "", this.path);
    this.machine = machine;
    this.path = this.where.get(machine ?? "") ?? (machine ? HOMES.get(machine) ?? null : home());
    this.from = null;
    this.setFilter("");
    this.load(cx);
  }

  step(delta, cx) {
    this.select(stepChoice(places(), this.machine, delta), cx);
  }

  // Lists the folder shown (after asking a machine for its home, the first time). Until the reply,
  // the list keeps what it showed, dimmed once the wait is long enough to notice.
  load(cx) {
    const seq = ++this.seq;
    const machine = this.machine;
    this.loading = true;
    this.slow = false;
    cx.spawn(async (cx) => {
      await cx.sleep(150);
      if (seq !== this.seq || !this.loading) return;
      this.slow = true;
      cx.notify();
    });
    cx.spawn(async (cx) => {
      let path = this.path;
      let listing;
      try {
        if (path === null) path = await homeOf(machine);
        listing = { path, ...(await listFolders(path, machine)), error: "" };
      } catch (error) {
        listing = { path, folders: [], capped: false, error: errorText(error?.message ?? String(error)) || "Could not list this folder." };
      }
      if (seq !== this.seq) return; // another folder or machine is shown now
      if (this.path === null) this.path = path;
      this.listings.set(machine ?? "", listing);
      this.loading = this.slow = false;
      this.at = startIndex(this.rows(), this.from);
      this.from = null;
      this.scroll.scroll_to_item(Math.max(0, this.at));
      cx.notify();
    });
  }

  failed() {
    const listing = this.listings.get(this.machine ?? "");
    return Boolean(listing && listing.path === this.path && listing.error);
  }

  canAdd() {
    return this.path !== null && !this.added && !this.browsing && !this.failed();
  }

  // The space: made on that machine ("" is this computer), after the dialog closes, as herdr's
  // worktree dialog does it.
  add(folder, machine) {
    if (this.added || !folder) return;
    this.added = true;
    this.close();
    run("space.new", { folder, machine: machine ?? "" });
  }

  addShown() {
    if (this.canAdd()) this.add(this.path, this.machine);
  }

  // The system's folder dialog, this computer only. The dialog stays open behind it: closing an
  // overlay ends its tasks, and this one waits for the answer.
  browse(cx) {
    if (this.machine !== null || this.added || this.browsing) return;
    this.browsing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let folder = null;
      try { folder = await pickFolder({ prompt: "Add project" }); } catch {}
      this.browsing = false;
      if (folder) return this.add(folder, null);
      this.focusTyping();
      cx.notify();
    });
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    const mac = window()?.platform === "macos";
    const plain = !m.control && !m.platform && !m.alt;
    if (e.key === "enter" && (mac ? m.platform : m.control)) this.addShown();
    else if (e.key === "escape") return this.close();
    else if (e.key === "tab" && plain) this.step(m.shift ? -1 : 1, cx);
    else if ((e.key === "up" || e.key === "down") && plain) this.move(e.key === "up" ? -1 : 1);
    // The rest is the filter's while it has the keyboard: typing, and Enter as its submit.
    else if (!this.handle.is_focused()) return;
    else if (e.key === "enter" && plain && !m.shift) this.openRow(this.highlighted(), cx);
    else if (e.key === "backspace" && plain) {
      // Held down, it stops at an empty filter rather than climbing to the root.
      if (this.filter) this.setFilter([...this.filter].slice(0, -1).join(""));
      else if (!e.is_held) this.up(cx);
    } else if (!m.control && !m.platform && typed(e.key_char)) this.setFilter(this.filter + e.key_char);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // The "On" row: a dim label, then a chip for each place, the selected one filled.
  // curfew-new-session draws the same switch, so the two keep these sizes in step.
  switcher(t, choices) {
    const here = window()?.platform === "macos" ? "This Mac" : "This computer";
    return h_flex().h(28).px(9).gap(6).flex_none().items_center()
      .child(div().text_size(11).text_color(t.dim).child("On"))
      .children(choices.map((m) => {
        const selected = m === this.machine;
        return h_flex().id(m === null ? "on-local" : `on-machine-${m}`).h(20).px(7).rounded(5).flex_none().items_center()
          .text_size(11.5).text_color(selected ? t.foreground : t.dim)
          .when(selected, (el) => el.bg(t.selected)).when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => { this.select(m, cx); this.focusTyping(); cx.notify(); })
          .child(m ?? here);
      }));
  }

  row(t, r, on) {
    return h_flex().id(r.up ? "up" : `folder-${r.name}`).h(28).px(9).gap(8).flex_none().rounded(6).items_center()
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      // A double click's second click would open whatever folder has come up under the pointer.
      .on_click((e, cx) => { if (e.click_count > 1) return; this.openRow(r, cx); cx.notify(); })
      .child(svg(ICON(r.up ? "chevron-left" : "folder")).size(14).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_color(r.up ? t.muted : t.foreground).child(r.name))
      .when(r.git, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("git")));
  }

  render(cx) {
    const t = theme();
    const choices = places();
    // The machine went away (disconnected, or its layout no longer ready): back to this computer.
    // Done in a task, since render may not change the filter's text.
    if (!choices.includes(this.machine) && !this.leaving) {
      this.leaving = true;
      cx.spawn(async (cx) => {
        this.leaving = false;
        if (places().includes(this.machine)) return;
        this.select(null, cx);
        cx.notify();
      });
    }
    const mac = window()?.platform === "macos";
    const rows = this.rows();
    const at = Math.min(this.at, rows.length - 1);
    const listing = this.listings.get(this.machine ?? "");
    const current = listing && listing.path === this.path ? listing : null;
    const homeHere = this.machine ? HOMES.get(this.machine) : home();
    const dim = this.loading && this.slow;
    let empty = "";
    if (current && !current.error && !this.loading && !rows.some((r) => !r.up)) {
      if (this.filter) empty = `No folder matches “${this.filter}”`;
      else empty = current.folders.length ? "Only hidden folders here: type . to see them" : "No folders here";
    }
    const hint = ["↵ open", "⌫ up", choices.length > 1 ? "⇥ machine" : "", mac ? "⌘↵ add" : "Ctrl+↵ add", "esc close"].filter(Boolean).join(" · ");
    return v_flex().id("curfew-folder").key_context("CurfewFolder").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_action("curfew_folder_next", (_e, cx) => { this.step(1, cx); cx.notify(); })
      .on_action("curfew_folder_prev", (_e, cx) => { this.step(-1, cx); cx.notify(); })
      .size_full().min_h(0).px(7).pt(14).pb(12).gap(6).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(div().px(9).flex_none().text_size(15).font_semibold().child("Add project"))
      .child(this.switcher(t, choices))
      .child(h_flex().h(22).px(9).gap(6).flex_none().items_center().text_size(12).text_color(t.muted)
        .child(div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis_start()
          .child(this.path === null ? "…" : tilde(this.path, homeHere)))
        .when(dim, (el) => el.child(svg(ICON("spinner")).size(12).flex_none().text_color(t.dim).spin(900))))
      .child(h_flex().h(32).mx(9).px(10).gap(8).flex_none().items_center().rounded(7).border(1).border_color(t.accent).bg(t.background)
        .child(svg(ICON("search")).size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(v_flex().id("curfew-folder-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(dim, (el) => el.opacity(0.5))
        .children(rows.map((r, i) => this.row(t, r, i === at)))
        .when(Boolean(current?.error), (el) => el.child(div().px(9).py(6).text_color(t.blocked).child(current.error)))
        .when(Boolean(empty), (el) => el.child(div().px(9).py(6).text_color(t.dim).child(empty))))
      .when(Boolean(current?.capped), (el) => el.child(div().px(9).flex_none().text_size(11).text_color(t.dim).child(`showing the first ${LIMIT}`)))
      .child(h_flex().h(30).px(9).gap(8).flex_none().items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(hint))
        .when(this.machine === null, (el) => el.child(button(t, "browse", "Browse…", false, this.added || this.browsing, (_e, cx) => this.browse(cx))))
        .child(button(t, "add", this.path === null ? "Add" : `Add ${baseName(this.path)}`, true, !this.canAdd(), () => this.addShown())));
  }
}
