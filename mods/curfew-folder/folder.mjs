// The parts of curfew-folder that need no herdr, so node can test them (folder.test.mjs): the
// script that lists a folder's subfolders on any machine and the reading of what it prints, the
// paths the dialog walks (parent, join, home as ~), which folders a filter shows and where the
// highlight starts, and the machines the "On" switch offers.

/** The most folders one listing shows. The script stops one past it, so a longer folder says so. */
export const LIMIT = 500;

/** The listing script, run as `sh -c LIST curfew-folder <folder>` on the folder's machine. The
 *  folder comes in as $1 and is never pasted into the script. For each folder in it (hidden ones
 *  and links to folders too) it prints `kind\0name\0`: kind `g` when the folder holds a `.git` (a
 *  repository, or a worktree's .git file), `d` otherwise. A missing folder, or one it may not
 *  read, exits nonzero with the reason on stderr. */
export const LIST = [
  'd=${1%/}',
  '[ -d "$1" ] || { echo "No such folder" >&2; exit 1; }',
  "n=0",
  'for p in "$d"/* "$d"/.[!.]* "$d"/..?*; do',
  '  [ -d "$p" ] || continue',
  '  if [ -e "$p/.git" ]; then k=g; else k=d; fi',
  '  printf "%s\\0%s\\0" "$k" "${p##*/}"',
  "  n=$((n+1))",
  `  [ "$n" -gt ${LIMIT} ] && break`,
  "done",
  // A folder it may not read globs to nothing, as an empty one does: ls tells the two apart.
  '[ "$n" -gt 0 ] || ls -A -- "$1" >/dev/null',
].join("\n");

/** A path without trailing slashes; the root stays "/". */
function trimmed(path) {
  const p = String(path).replace(/\/+$/, "");
  return p === "" ? "/" : p;
}

/** The folder that holds `path`, or null at the root (where the list has no `..`). */
export function parentOf(path) {
  if (path == null) return null;
  const p = trimmed(path);
  const at = p.lastIndexOf("/");
  if (p === "/" || at < 0) return null;
  return at === 0 ? "/" : p.slice(0, at);
}

/** The folder `name` inside `dir`. */
export function joinPath(dir, name) {
  const d = trimmed(dir);
  return d === "/" ? `/${name}` : `${d}/${name}`;
}

/** A folder's own name, as the Add button says it: the last part of its path, "/" for the root. */
export function baseName(path) {
  const p = trimmed(path);
  return p === "/" ? "/" : p.slice(p.lastIndexOf("/") + 1);
}

/** `path` with the machine's home shortened to `~`. A home of "/" shortens nothing: every path
 *  would start with it. */
export function tilde(path, home) {
  const p = trimmed(path);
  const h = home ? trimmed(home) : "";
  if (!h || h === "/") return p;
  if (p === h) return "~";
  return p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p;
}

/** Names sorted without regard to case, in code-unit order: node and herdr's script engine compare
 *  locales differently, so this keeps the order the tests check. */
function byName(a, b) {
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  if (x !== y) return x < y ? -1 : 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/** What LIST printed, as { folders: [{ name, git }], capped }: the first LIMIT folders, sorted
 *  without regard to case, and whether there were more. */
export function decodeListing(stdout) {
  const fields = String(stdout ?? "").split("\0");
  const folders = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const name = fields[i + 1];
    if (!name || name === "." || name === ".." || name.includes("/")) continue;
    folders.push({ name, git: fields[i] === "g" });
  }
  return { folders: folders.slice(0, LIMIT).sort(byName), capped: folders.length > LIMIT };
}

/** The reason in a failed command's message: its last line, without a leading `Error: `, and
 *  without the folder ls names before its reason (the path row already shows the folder). */
export function errorText(text) {
  const line = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
  if (line.startsWith("ls: ")) return line.slice(line.lastIndexOf(": ") + 2);
  return line.replace(/^(Uncaught )?Error: /, "");
}

/** The folders a filter shows. A hidden one (a name starting with ".") only when the filter starts
 *  with "."; then, without regard to case, names that start with the filter, then names that
 *  contain it, each in the listing's order. */
export function filterFolders(folders, filter) {
  const f = String(filter ?? "").toLowerCase();
  const shown = folders.filter((d) => f.startsWith(".") || !d.name.startsWith("."));
  if (!f) return shown;
  const starts = shown.filter((d) => d.name.toLowerCase().startsWith(f));
  const within = shown.filter((d) => !d.name.toLowerCase().startsWith(f) && d.name.toLowerCase().includes(f));
  return [...starts, ...within];
}

/** The list's rows, each { name, path, up, git }: `..` (the parent of `path`, the folder shown)
 *  first while the filter is empty, then the folders of `listing` the filter shows. `listing` may
 *  still be the folder shown before (the list keeps it while the next one loads), so its rows lead
 *  into its own folder. While filtering there is no `..`: Enter then always opens a match. */
export function listRows(path, listing, filter) {
  const rows = [];
  const parent = parentOf(path);
  if (!filter && parent !== null) rows.push({ name: "..", path: parent, up: true, git: false });
  if (listing?.path != null) {
    for (const d of filterFolders(listing.folders ?? [], filter)) {
      rows.push({ name: d.name, path: joinPath(listing.path, d.name), up: false, git: d.git });
    }
  }
  return rows;
}

/** Where the highlight starts in fresh rows: on the folder named `name` when it is there (the one
 *  just left, after going up), else on the first folder, else on `..` (or nothing, -1). */
export function startIndex(rows, name) {
  const named = name == null ? -1 : rows.findIndex((r) => !r.up && r.name === name);
  if (named >= 0) return named;
  const first = rows.findIndex((r) => !r.up);
  return first >= 0 ? first : rows.length ? 0 : -1;
}

/** Where a folder can be opened, from herdr's machines(): this computer (null) first, then each
 *  connected machine whose layout is ready (only those take a new space), by name. */
export function machineChoices(list) {
  return [null, ...(list ?? []).filter((m) => m?.name && m.layout === "ready").map((m) => m.name).sort()];
}

/** The choice `delta` steps from `current` (Tab is 1, Shift+Tab -1), wrapping at either end. */
export function stepChoice(choices, current, delta) {
  if (!choices.length) return null;
  const at = Math.max(0, choices.indexOf(current));
  return choices[(((at + delta) % choices.length) + choices.length) % choices.length];
}
