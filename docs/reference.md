# Curfew reference

The details behind the [README](../README.md): what each piece is, the install step by step, the
Claude Code launcher, new worktrees, removing a project, quiet hours, what Curfew runs and writes,
and how to remove it.

## What's in it

| Folder | What it is |
|---|---|
| `layouts/curfew.json`, `curfew.svg` | the window, and its picture in herdr's settings. Under the sidebar's projects it puts herdr's own agents list (the shipped `agents` mod, unchanged: every agent, the ones that need you first or grouped by space; a click goes to it) in a third of the height; the boundary between them drags |
| `themes/curfew.json` | the dark palette: `#111111` sidebars, `#181818` work area, `#272727` hairlines, `#3fcdb4` accent |
| `mods/curfew-sidebar` | TERMINALS (spaces outside any repo) and PROJECTS (git repos, their worktree spaces under them), scrolling together, each folding at its head bar, which shows its count; a status dot or the working mark per row, a project's `+` for a new worktree and `⋯` for its menu; the title strip's search and the foot's settings |
| `mods/curfew-project` | a project's `⋯` menu (New workspace…, Remove project…), a space's `⋯` menu (herdr's items, with Close asking about its worktree), the Remove project dialog and the Close dialog |
| `mods/curfew-tabs` | the one tab row: the shown space's tabs named by what runs in them, `+`, split beside and below |
| `mods/curfew-pane` | the 1 px accent edge on the focused pane of a split tab |
| `mods/curfew-bar` | the review pane's strip (Pull requests, Changes, Files, with counts; the button left of » opens the worktree in your code editor, » folds it) and its 40 px folded rail |
| `mods/curfew-prs` | the session's pull requests: checks, review state, changed files, comments |
| `mods/curfew-changes` | the worktree's changes against its base branch, comment-only files last, a commit box |
| `mods/curfew-files` | the worktree's files, changed ones marked; a changed file opens its diff tab, any other its file tab |
| `mods/curfew-diff` | a diff tab in the middle, one file per tab: unified or split, wrap, whitespace, comment lines dimmed, shown or folded, a pull request's review threads inline; `Edit` opens a worktree's file in its file tab |
| `mods/curfew-file` | a file tab in the middle, one file per tab, with line numbers and syntax colors: edit it and save with ⌘S or Save; closing the tab saves too |
| `mods/curfew-usage` | Claude Code's 5-hour and weekly usage in the sidebar foot |
| `mods/curfew-new-session` | the `+` menu (Terminals and each project): a terminal or an agent as a new session, or in a new worktree; with another machine connected, the Terminals `+` has an `On` row that picks where the session starts |
| `mods/curfew-folder` | the Add project dialog shown while another machine is connected: pick the machine in its `On` row, browse that machine's folders, and open one as a space there |
| `mods/curfew-claude` | the Claude Code launcher (below) |
| `mods/quiet-hours` | quiet hours: the chip in the sidebar foot and the night board |

## Install, step by step

herdr's gallery installer copies only `layouts/` and `mods/`, so `themes/curfew.json` has to be
copied too; without it Curfew falls back to herdr's default theme.

1. Check the names are free; this should list nothing:

   ```sh
   H=~/.config/herdr-app
   ls -d "$H/layouts/curfew.json" "$H/themes/curfew.json" "$H"/mods/curfew-* "$H/mods/quiet-hours" 2>/dev/null
   ```

2. Copy the theme and the layout, then the mod folders through a staging folder in the app
   home, so herdr never sees a mod folder before its `mod.json` (it would dock it into the
   shown layout):

   ```sh
   cp themes/curfew.json "$H/themes/"
   cp layouts/curfew.json layouts/curfew.svg "$H/layouts/"
   mkdir "$H/.incoming" && cp -R mods/* "$H/.incoming/" \
     && mv "$H/.incoming"/* "$H/mods/" && rmdir "$H/.incoming"
   ```

3. Check every mod, then switch:

   ```sh
   for m in "$H"/mods/curfew-* "$H/mods/quiet-hours"; do herdr-app check "$m"; done
   herdr-app do layout.switch '{"name":"curfew"}'
   herdr-app status   # "errors": []
   ```

Your own layout stays as it was: `ctrl-shift-l` (or the palette) switches back.

## Fonts

The terminals and the mods' mono text (labels, counts, diffs, file tabs, the usage readout) are
in your terminal font: pick it in herdr's Settings > Look (Terminal font) and both follow at
once. Until you pick one it is herdr's default, JetBrains Mono. The mods' other text is the
system UI font. A font much wider than JetBrains Mono, or a proportional one, wraps diff lines
late and can clip the usage readout.

The terminals' text size is yours too: the stepper beside Terminal font, 14 px until you change
it. The mods keep their own text sizes; herdr's zoom scales everything together.

## Claude Code sessions: the launcher

Claude Code started from the sidebar's `+` menus (Terminals, and a project's) goes through
`mods/curfew-claude/claude` when that file is there, which it is after the install. The
launcher finds your real `claude` and runs it with:

- `--settings mods/curfew-claude/settings.json`, which adds two things to the session:
  - **a status line** that records the plan usage Claude Code reports
    (`<app home>/curfew/usage.json`, read by the usage readout), then runs your own status line
    (the first `statusLine` in the project's `.claude/settings.local.json`,
    `.claude/settings.json`, then `~/.claude/settings.json`) and shows its output;
  - **a hook** after each Bash call that records the URL a `gh pr create` printed
    (`<app home>/curfew/prs.jsonl`), so the Pull requests pane knows which pull requests the
    session opened.

  Your Claude Code settings files are never written.
- `--append-system-prompt-file <file>`, when `<app home>/curfew/launcher.json` names one, so
  every session starts with your own instructions:

  ```json
  { "instructions_file": "~/path/to/instructions.md" }
  ```

  Without the file or the key, the flag is left out.

`<app home>` is herdr's home, `~/.config/herdr-app`.

**Optional: herdr's own `+` menu.** To start Claude Code from herdr's menus through the launcher
too, merge this into `~/.config/herdr-app/programs.json`, with `<app home>` written out as an
absolute path (herdr runs `run` without a shell):

```json
{ "programs": { "claude": { "run": ["sh", "<app home>/mods/curfew-claude/claude"] } } }
```

A `claude` typed by hand in a terminal runs the real one, unwrapped;
`mods/curfew-claude/README.md` has an opt-in shell function for that. Without the launcher
(delete `mods/curfew-claude`) the sidebar starts Claude Code the way herdr's menu does, the
usage readout stays at `5h — wk —`, and the Pull requests pane finds pull requests by the
worktree's branches only.

## New worktrees

A project's `+` opens the same menu as the Terminals `+`: Terminal, then "Start an agent" with
the installed agents (keys 1 to 9), and at the bottom "Named worktree…" and "Open worktree…",
which open herdr's own worktree dialog. Picking Terminal or an agent makes a worktree at once:

- a generated `adjective-adjective-noun` name, used for the branch and for the folder
  `~/.herdr/worktrees/<repo>/<name>`;
- based on `origin/<default branch>` after a fetch, else on the local default branch;
- the gitignored files listed in the repo's `.worktreeinclude` (or `worktree_include` in a
  `que.toml`) copied in, and a `que.toml`'s `setup` run in the new terminal before the agent
  starts;
- a "preparing" row under the project until the new space opens.

A project on another machine works the same way. The menu lists that machine's agents, and the
worktree is made on that machine: under its own `~/.herdr/worktrees/<repo>`, from its
checkout's `origin`, with its `.worktreeinclude` and `que.toml`. Claude Code starts plainly
there, since the launcher is a path on this computer.

Once a Claude Code session in the new space names itself (from its first prompt, or
`/rename`), the row takes that name; the branch is in the row's tooltip. A space you rename
keeps your name.

A session (a space outside any project, under TERMINALS) is named the same way, except that
until a Claude Code session in it names itself, its row says what runs in it, as its tab does: the
tab's name if it has one (`Claude Code` for an agent the `+` menu started), else the program
(`caffeinate`, `nvim`). With only a shell in it, the row shows its folder; its tooltip always does.

Claude Code asks whether to trust each new folder. A worktree uses its main repository's answer,
so trust a project once from its main folder and its new worktrees start straight away.

## Removing a project

A project's `⋯` (beside its `+`, under the pointer), or a right-click on the project's name, opens
a small menu: "New workspace…" (the same as the `+`) and "Remove project…". Remove project… asks
first, in a dialog that says what will happen:

- **Closed:** every space of the project. Their terminals end, and with them whatever runs in
  them, agents included.
- **Deleted, only if you tick the box** ("Also delete its worktree …", off by default): the
  project's worktrees in `~/.herdr/worktrees/`, open or not. Ticked, the dialog lists them,
  marks those with no space open as `closed` and those with uncommitted changes, which go with
  them; a line also counts the project's worktrees elsewhere that have a space open: those are
  only closed.
- **Never touched:** the repository itself (its main checkout, history and settings), every
  branch (a deleted worktree's branch stays, so `git worktree add <path> <branch>` brings it
  back), and anything outside `~/.herdr/worktrees/`, worktrees you made elsewhere included.

Enter removes, Esc cancels, Space ticks the box. While a workspace of the project is still being
made, Remove is off until it is.

After Remove the spaces close at once. A terminal's own process, or the program in front of it,
still running 5 seconds later is killed by the process id read from that terminal just before it
closed, never by name. Then each worktree is deleted in turn (`git worktree remove --force`,
which takes untracked files and submodules with it), shown as a row under the project with its
step (`stopping`, `waiting`, `deleting`) until it is gone. A worktree that can't go, a locked one
for instance, keeps its row with git's reason until you dismiss it with `×`. Last, git forgets
the deleted worktrees (`git worktree prune`) and the emptied `~/.herdr/worktrees/<repo>` folder
is removed. A project on another machine only has its spaces closed.

The project leaves the sidebar with its last space: it was only ever the spaces open in it, and
opening a folder of the repository again brings it back. `curfew-sidebar.remove-project` (a key,
or `herdr-app do`) asks to remove the shown space's project; while the dialog is open,
`curfew-project.toggle`, `curfew-project.remove` and `curfew-project.cancel` do what Space, Enter
and Esc do.

## Closing a workspace

A space's `⋯` (or a right-click on its row) opens a menu with herdr's items: Rename, New worktree and
Open worktree (in a git repo), Remove worktree (a linked worktree) and Close. Close on a workspace
(a space in a linked worktree under `~/.herdr/worktrees`) asks first: "Close <name>?", "Its
terminals are killed.", and a box "Also delete its worktree" (on by default) with the worktree's
path and an `uncommitted changes` tag when it has any. Ticked, the dialog adds that the branch is
kept and, if there are uncommitted changes, that they are lost. Enter confirms ("Close", or "Close
and delete" ticked), Esc cancels, Space ticks the box.

Unticked, the space closes. Ticked, it goes as in Remove project, for this one workspace: the
terminals' processes are recorded, the space closes, a row under the project shows `stopping`,
`waiting` and `deleting` (5 seconds for the processes to end, then they are killed), and the
worktree is deleted with `git worktree remove --force`; the branch is kept. A failure stays on the
row with its reason until you dismiss it.

The worktree can be deleted only when the space is on this computer, is in a linked worktree under
`~/.herdr/worktrees`, and no other open space is in that worktree; any other space's Close is
herdr's own "Close space?", and nothing is deleted. `curfew-sidebar.close-workspace` (a key, or
`herdr-app do`) asks the same for the shown space; while the dialog is open, `curfew-project.toggle`,
`curfew-project.close` and `curfew-project.cancel` do what Space, Enter and Esc do. Closing a space's
last tab (⌘W or a tab's `×`) still goes through herdr's own confirmation, which has no such option.

## Quiet hours

The chip at the foot of the sidebar is the quiet-hours mod, the same one as
[quiet-hours](https://github.com/curfew-herdr/quiet-hours), shipped here so the layout
works out of the box. At night it shows a dim board instead of your terminals, turns herdr's
sounds off, and logs every unlock. **The schedule starts off:** click the clock at the chip's
right end to turn it on and set your hours. `Quiet 30m 1h 2h` works any time. Quiet hours follow
you into every layout; the settings' `Only in layouts with the quiet chip` (off by default) keeps
them to layouts that have the chip: other layouts are left alone, board and sounds both, and a
switch to one from the board at night is logged as a bypass. Details:
`mods/quiet-hours/README.md`.

## What it runs

These mods run programs, reach GitHub through `gh`, and read and write files outside their
folders:

- **git, reading** in each space's folder: status, diffs against the merge base of the default
  branch, branch and upstream distance, the HEAD reflog, the worktree list (curfew-sidebar,
  -bar, -changes, -files, -diff, -prs). The quiet board runs `git rev-parse --git-common-dir`
  once in each agent's folder, for its project's name (quiet-hours).
- **git, writing**, only when you ask: the Changes commit box runs `git add -A` and
  `git commit -m <message>` when you click Commit; a project's `+` (Terminal or an agent)
  fetches from `origin` (network), adds a branch and a worktree under
  `~/.herdr/worktrees/<repo>/`, copies the gitignored files its `.worktreeinclude` (or
  `que.toml` `worktree_include`) lists, and runs the repo's `que.toml` `setup` commands in the
  new terminal. "Named worktree…" and "Open worktree…" are herdr's own dialog.
- **Remove project… and Close and delete:** when the dialog opens, `git worktree list --porcelain -z` in the main
  checkout and `git status --porcelain` in each worktree it could delete. On Remove,
  `hc get <terminal>` for each of the project's terminals before they close (their process ids),
  then `ps -o pid=,lstart= -p <ids>` about four times a second for up to 5 seconds, and
  `kill -KILL <ids>` for those still running, matched by start time too: only the closed
  terminals' own processes, never a name or a pattern. With the box ticked, then
  `git worktree list --porcelain -z` again, `git worktree remove --force <path>` for each
  worktree under `~/.herdr/worktrees/` that list still has, `git worktree prune`, and `rmdir` on
  the emptied `~/.herdr/worktrees/<repo>` folder. Close and delete does the same for the one
  workspace's worktree and keeps its branch.
- **gh** (GitHub, over the network): `gh pr list`, `gh pr view`, `gh api
  repos/<owner>/<repo>/pulls/<n>/comments|files` for the Pull requests pane, about every 2.5
  minutes while it shows; `gh pr diff` and `gh api graphql` (review threads) for a pull
  request's diff tab. Apart from that fetch and gh, nothing reaches the network.
- **node:** curfew-bar runs `node mods/curfew-prs/check.mjs <folder>` every 2.5 minutes for its
  pull request count (git and gh as above); the launcher's status line and hook are node
  scripts; the quiet watcher is a node process.
- **sh:** curfew-tabs runs `sh -c 'basename "$SHELL"'` once (to name a shell tab `zsh`);
  curfew-files lists folders with `sh -c` (PowerShell on Windows); the launcher is `sh`.
- **Open in editor** (the review strip's button left of `»`): once per run, unless
  `settings.json` names the editor, `mktemp -d`, `touch` on nine empty probe files there
  (`probe.ts`, `.py`, `.rs`, `.go`, `.c`, `.sh`, `.json`, `.md`, `.txt`), one `osascript -l
  JavaScript` that asks macOS which app opens each, then `rm -f` on those files and `rmdir` on
  the folder. The app that opens the most of them is the editor (never a browser, a terminal
  or QuickTime; TextEdit only if nothing else). On a click, `git rev-parse --show-toplevel`
  when the strip hasn't found the repo yet, then `open -a <editor> <folder> [<file>]`: the
  folder Changes and Files show, and the shown file tab's or diff tab's file when it is in it.
  With no editor found, plain `open`. To choose the editor yourself, put an app name or path
  in `~/.config/herdr-app/settings.json`: `{ "curfew": { "editor": "Zed" } }`; read once per run.
- **Files written** under `~/.config/herdr-app`: `curfew/usage.json`, `curfew/prs.jsonl` (the
  launcher's scripts), `curfew/pr-store/*.json` (the pull requests found per worktree);
  `quiet-hours/*`, `settings.json`'s `sounds.enabled`, `layouts/quiet-hours.json` and
  `layouts/quiet-hours.svg` (quiet hours). Elsewhere: new worktrees in `~/.herdr/worktrees/`,
  and your commits; the files you edit in file tabs, in your repositories (only a file under
  the worktree, and only while it is still what the tab last read); Remove project and Close and delete, with the box ticked, delete worktrees there; Open in
  editor's empty probe files in a `mktemp -d` folder, removed at once. Nothing is
  written to a mod folder or to your Claude Code settings.
- **Files read** outside the app home: your repositories (diffs, file tabs), your Claude Code
  settings files for your own status line (read only), the instructions file named in
  `curfew/launcher.json`, and `PATH`, `~/.local/bin` and `~/.claude/local` to find `claude`.
- **A background process:** the quiet watcher (`node mods/quiet-hours/quietd.mjs`), a hidden
  herdr-core terminal named `quiet-hours-watcher`, started when the chip shows. To stop it,
  switch to a layout without the chip, then `hc kill quiet-hours-watcher`.

## Requirements

- herdr (built against herdr-app 0.1.14), on macOS: the layout uses your terminal font
  (JetBrains Mono, which ships with herdr, unless you pick another) and the system UI font, and
  leaves room for the window buttons. Elsewhere herdr substitutes the UI font; untried.
- git; gh, signed in (`gh auth login`), for pull requests (GitHub only); node 18 or later.
- Claude Code, for the launcher and the usage readout.

## Uninstall

Switch to another layout, stop the quiet watcher (above), then delete `layouts/curfew.json`,
`layouts/curfew.svg`, `themes/curfew.json`, `mods/curfew-*`, `mods/quiet-hours`,
`layouts/quiet-hours.json`, `layouts/quiet-hours.svg`, and the data folders `curfew/` and
`quiet-hours/` from `~/.config/herdr-app`, and the `claude` entry from `programs.json` if you
added it.

## Tests

From the repo root, with node 22.15 or later:

```sh
npm test
```

It runs every `mods/**/*.test.mjs` with `node --test`. CI runs the same on macOS on every push to
`main` and every pull request.
