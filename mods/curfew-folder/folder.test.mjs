// node --test ~/.config/herdr-app/mods/curfew-folder/folder.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, chmodSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMIT, LIST, parentOf, joinPath, baseName, tilde, decodeListing, errorText, filterFolders, listRows, startIndex, machineChoices, stepChoice } from "./folder.mjs";

// The script as the dialog runs it: sh -c, the folder as $1.
const list = (folder) => {
  const r = spawnSync("sh", ["-c", LIST, "curfew-folder", folder], { encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const scratch = () => mkdtempSync(join(tmpdir(), "curfew-folder-"));
const names = (folders) => folders.map((d) => d.name);

test("the script lists folders only, hidden ones and links to folders too, and marks repositories", (t) => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "plain"));
  mkdirSync(join(dir, "repo", ".git"), { recursive: true });
  mkdirSync(join(dir, "worktree"));
  writeFileSync(join(dir, "worktree", ".git"), "gitdir: /somewhere/.git/worktrees/worktree\n");
  mkdirSync(join(dir, ".hidden"));
  mkdirSync(join(dir, "..dots"));
  writeFileSync(join(dir, "notes.txt"), "a file, not a folder\n");
  symlinkSync(join(dir, "plain"), join(dir, "linked"));
  symlinkSync(join(dir, "gone"), join(dir, "dangling"));
  const r = list(dir);
  assert.equal(r.code, 0, r.stderr);
  const { folders, capped } = decodeListing(r.stdout);
  assert.equal(capped, false);
  assert.deepEqual(folders, [
    { name: "..dots", git: false },
    { name: ".hidden", git: false },
    { name: "linked", git: false },
    { name: "plain", git: false },
    { name: "repo", git: true },
    { name: "worktree", git: true },
  ]);
});

test("the folder is an argument, never part of the script: quotes, $( ) and newlines stay names", (t) => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const odd = join(dir, `it's "odd" $(touch pwned) \`x\``);
  mkdirSync(odd);
  mkdirSync(join(odd, "line\nbreak"));
  mkdirSync(join(odd, "with space"));
  const r = list(odd);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(decodeListing(r.stdout).folders), ["line\nbreak", "with space"]);
  assert.equal(existsSync(join(process.cwd(), "pwned")), false);
  assert.equal(existsSync(join(dir, "pwned")), false);
});

test("the root lists too, and a trailing slash changes nothing", () => {
  const r = list("/");
  assert.equal(r.code, 0, r.stderr);
  const root = names(decodeListing(r.stdout).folders);
  assert.ok(root.includes("tmp") || root.includes("usr"), root.join(", "));
  const dir = scratch();
  try {
    mkdirSync(join(dir, "a"));
    assert.deepEqual(names(decodeListing(list(`${dir}/`).stdout).folders), ["a"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the script stops one past the limit, and the listing keeps the first LIMIT, sorted", (t) => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (let i = 0; i < LIMIT + 5; i++) mkdirSync(join(dir, `d${String(i).padStart(3, "0")}`));
  const r = list(dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.split("\0").length - 1, 2 * (LIMIT + 1));
  const { folders, capped } = decodeListing(r.stdout);
  assert.equal(capped, true);
  assert.equal(folders.length, LIMIT);
  assert.equal(folders[0].name, "d000");
});

test("an empty folder lists nothing and succeeds; a missing or unreadable one fails with the reason", (t) => {
  const dir = scratch();
  t.after(() => { chmodSync(join(dir, "locked"), 0o755); rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(dir, "empty"));
  writeFileSync(join(dir, "only-files.txt"), "");
  const empty = list(join(dir, "empty"));
  assert.equal(empty.code, 0, empty.stderr);
  assert.deepEqual(decodeListing(empty.stdout).folders, []);
  const missing = list(join(dir, "nope"));
  assert.notEqual(missing.code, 0);
  assert.equal(errorText(missing.stderr), "No such folder");
  mkdirSync(join(dir, "locked"));
  chmodSync(join(dir, "locked"), 0o000);
  if (process.getuid?.() === 0) return; // root reads anything
  const locked = list(join(dir, "locked"));
  assert.notEqual(locked.code, 0);
  assert.equal(errorText(locked.stderr), "Permission denied");
});

test("decoding skips what can't be a folder name and sorts without regard to case", () => {
  const out = ["d", "beta", "g", "Alpha", "d", "..", "d", "", "d", "a/b", "d", "alpha", "d", "_tmp", ""].join("\0");
  assert.deepEqual(decodeListing(out), {
    folders: [{ name: "_tmp", git: false }, { name: "Alpha", git: true }, { name: "alpha", git: false }, { name: "beta", git: false }],
    capped: false,
  });
  assert.deepEqual(decodeListing(""), { folders: [], capped: false });
  assert.deepEqual(decodeListing(undefined), { folders: [], capped: false });
});

test("a parent, a join and a folder's own name, at the root too", () => {
  assert.equal(parentOf("/Users/sam/Desktop"), "/Users/sam");
  assert.equal(parentOf("/Users/sam/Desktop/"), "/Users/sam");
  assert.equal(parentOf("/Users"), "/");
  assert.equal(parentOf("/"), null);
  assert.equal(parentOf(null), null);
  assert.equal(joinPath("/Users/sam", "Desktop"), "/Users/sam/Desktop");
  assert.equal(joinPath("/Users/sam/", "Desktop"), "/Users/sam/Desktop");
  assert.equal(joinPath("/", "Users"), "/Users");
  assert.equal(baseName("/Users/sam/Desktop"), "Desktop");
  assert.equal(baseName("/Users/sam/"), "sam");
  assert.equal(baseName("/"), "/");
});

test("the home is shortened to ~, and only a whole home", () => {
  assert.equal(tilde("/Users/sam", "/Users/sam"), "~");
  assert.equal(tilde("/Users/sam/Desktop/Projects", "/Users/sam"), "~/Desktop/Projects");
  assert.equal(tilde("/Users/sam/Desktop", "/Users/sam/"), "~/Desktop");
  assert.equal(tilde("/Users/sam-old/x", "/Users/sam"), "/Users/sam-old/x");
  assert.equal(tilde("/Users", "/Users/sam"), "/Users");
  assert.equal(tilde("/etc", "/"), "/etc");
  assert.equal(tilde("/etc", null), "/etc");
});

test("an error reads as its reason", () => {
  assert.equal(errorText("ls: /Users/x/.Trash: Operation not permitted\n"), "Operation not permitted");
  assert.equal(errorText("ls: cannot open directory '/root': Permission denied"), "Permission denied");
  assert.equal(errorText("No such folder\n"), "No such folder");
  assert.equal(errorText("Error: machine studio is not reachable"), "machine studio is not reachable");
  assert.equal(errorText("first\n\nlast line\n"), "last line");
  assert.equal(errorText(""), "");
  assert.equal(errorText(undefined), "");
});

const FOLDERS = [
  { name: ".config", git: false },
  { name: "Desktop", git: false },
  { name: "Documents", git: false },
  { name: "my-desk", git: true },
  { name: "Projects", git: false },
];

test("the filter hides hidden folders unless it starts with '.', and puts names it starts first", () => {
  assert.deepEqual(names(filterFolders(FOLDERS, "")), ["Desktop", "Documents", "my-desk", "Projects"]);
  assert.deepEqual(names(filterFolders(FOLDERS, "desk")), ["Desktop", "my-desk"]);
  assert.deepEqual(names(filterFolders(FOLDERS, "DO")), ["Documents"]);
  assert.deepEqual(names(filterFolders(FOLDERS, "s")), ["Desktop", "Documents", "my-desk", "Projects"]);
  assert.deepEqual(names(filterFolders(FOLDERS, ".")), [".config"]);
  assert.deepEqual(names(filterFolders(FOLDERS, ".co")), [".config"]);
  assert.deepEqual(names(filterFolders(FOLDERS, "config")), []);
  assert.deepEqual(names(filterFolders(FOLDERS, "zzz")), []);
});

test("rows: `..` first while nothing is typed and not at the root, each folder leading into its listing", () => {
  const listing = { path: "/Users/r", folders: FOLDERS };
  assert.deepEqual(listRows("/Users/r", listing, "").map((r) => [r.name, r.path, r.up, r.git]), [
    ["..", "/Users", true, false],
    ["Desktop", "/Users/r/Desktop", false, false],
    ["Documents", "/Users/r/Documents", false, false],
    ["my-desk", "/Users/r/my-desk", false, true],
    ["Projects", "/Users/r/Projects", false, false],
  ]);
  assert.deepEqual(names(listRows("/Users/r", listing, "desk")), ["Desktop", "my-desk"]);
  assert.deepEqual(names(listRows("/", { path: "/", folders: [{ name: "Users", git: false }] }, "")), ["Users"]);
  assert.equal(listRows("/", { path: "/", folders: [{ name: "Users", git: false }] }, "")[0].path, "/Users");
  // While the next folder loads, the list still shows the last one, whose rows lead into it.
  assert.deepEqual(listRows("/Users/r/Desktop", listing, "").slice(0, 2).map((r) => r.path), ["/Users/r", "/Users/r/Desktop"]);
  // A failed listing (no folders) or none yet still offers `..`; an unknown folder offers nothing.
  assert.deepEqual(names(listRows("/Users/r/.Trash", { path: "/Users/r/.Trash", folders: [] }, "")), [".."]);
  assert.deepEqual(names(listRows("/Users/r", null, "")), [".."]);
  assert.deepEqual(listRows(null, { path: null, folders: [] }, ""), []);
});

test("the highlight starts on the folder just left, else the first folder, else `..`", () => {
  const rows = listRows("/Users/r", { path: "/Users/r", folders: FOLDERS }, "");
  assert.equal(startIndex(rows, "Projects"), 4);
  assert.equal(startIndex(rows, ".config"), 1); // hidden now: the first folder
  assert.equal(startIndex(rows, null), 1);
  assert.equal(startIndex(listRows("/Users/r/x", { path: "/Users/r/x", folders: [] }, ""), null), 0);
  assert.equal(startIndex([], null), -1);
});

test("the switch offers this computer first, then ready machines by name; Tab wraps", () => {
  const choices = machineChoices([
    { name: null, layout: "ready" },
    { name: "vps", layout: "ready" },
    { name: "studio", layout: "ready" },
    { name: "laptop", layout: "unavailable" },
    { name: "pi", layout: "loading" },
  ]);
  assert.deepEqual(choices, [null, "studio", "vps"]);
  assert.deepEqual(machineChoices(undefined), [null]);
  assert.equal(stepChoice(choices, null, 1), "studio");
  assert.equal(stepChoice(choices, "vps", 1), null);
  assert.equal(stepChoice(choices, null, -1), "vps");
  assert.equal(stepChoice(choices, "gone", 1), "studio");
  assert.equal(stepChoice([null], null, 1), null);
});
