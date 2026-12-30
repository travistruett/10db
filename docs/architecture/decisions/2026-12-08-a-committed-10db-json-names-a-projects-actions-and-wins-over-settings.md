# A committed 10db.json names a project's actions and wins over Settings

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`
- **Amended by:** `decisions/2026-12-30-a-proof-that-a-copy-cleans-up-lets-copies-run-the-app.md`, for when a file that names
  `app` turns Copies Run Their Own App on

## Decision

**Built.**

- **The file** is `10db.json` at the repository root, at most 64 KB:

  ```json
  {
    "actions": {
      "setup": { "name": "Install", "command": "make setup", "holdAgent": false },
      "app": { "name": "Start", "command": "make up", "url": "http://localhost:${PORT}" },
      "signIn": { "name": "Sign in", "command": "make dev-login" },
      "teardown": { "name": "Remove", "command": "make copy-teardown" }
    }
  }
  ```

- **Four roles**, each optional, each a name and a command: `setup` prepares a new copy, `app` starts its app,
  `signIn` prints one sign-in link, `teardown` removes what the copy started. The schema is strict: an unknown
  key makes the whole file unusable. A top-level `"$schema"` is the one key allowed beside `actions`.
- **An app `url`** names `${PORT}` or `${TENDB_COPY_ID}` and, filled in, is a loopback origin, so no two copies
  share an address. It is where a copy's app is looked for when the command prints none, and what sign-in and
  pictures are then told. The command itself is still told `TENDB_APP_URL=http://127.0.0.1:PORT`.
- **Precedence is per action.** What the file names wins; what it leaves out comes from Settings. A file that
  names `app` turns Copies Run Their Own App on when there is a teardown from either source; otherwise the
  builder's switch stands.
- **Only origin's base branch is read**, at the commit `refs/remotes/origin/<base>` names by that exact name,
  as the Docker switch reads a gate's files. Never the project folder's HEAD, its working tree or a copy's
  branch. A project with no such ref (no origin, or a base never fetched) runs by Settings, and so does one
  with no file there. A file 10db cannot use (not a regular file, too large, bad JSON or shape) means Settings,
  and Settings says why. The file is read at start, every minute, when a project is added, and before its
  commands are listed or tested and a pass opens; a file merged on origin counts from the next fetch.
- **An app command the file names gets Docker in the project folder only with the project's Docker switch
  on.** One typed into Settings is the builder's own and still runs there with Docker allowed.
- **10db never writes a command into Settings beside one the file names.** Copy setup and `save_dev_login`
  answer that it is changed in `10db.json`.
- **Settings › App Preview says where each command comes from**, and shows the file's read-only.
- **The `setup` action runs in a pass's copy before its app**, under the gate's sandbox with the copy's id and
  the port the app is then started on, once per command in a daemon run. It is its own Setup stage in the
  Workbench while it runs, and its output is the copy's live log. A failure fails the copy at that step, and
  Try Again runs the action again. Settings shows its last run beside the command.
- **A failure of what the file names is not handed to a setup session**, which may not change the file. A
  failing `app` command or `signIn` the file names fails the pass at its app step, with what it printed.
- **10db proposes the file.** A GitHub project that delivers by pull request and has no `10db.json` gets one
  pull request adding it, naming the intent-named targets 10db detects (`make up`, `make dev-login`,
  `make copy-teardown`, package scripts). It is opened once per checkout, marked by a git note. Its body names,
  by label and without their text, the Settings commands the merge replaces.
- **A failed pass copy makes one Inbox card** naming the step and its output. It goes when the copy moves on.
- **`.worktreeinclude`** (gitignore syntax) names git-ignored files, such as `.env`, that are copied into each
  new copy from the project folder, whether or not the copy's ignored directories were cloned from it:
  regular files only, never over a file the copy has. Which files is decided by origin's base branch alone:
  its `.worktreeinclude` names them and its `.gitignore` files say they are ignored, both read at the commit
  `refs/remotes/origin/<base>` names. With no such ref nothing is copied. Unlike Claude Code, 10db does not read
  the working tree's `.worktreeinclude`, which a lane in Your folder can edit. The source is held to the
  project folder: no link anywhere on its path, every folder above it really inside the folder, and no second
  hard link, which could be a file outside it. The file is opened once, by the open that refuses a link
  anywhere in the path (`openInRoot`), and that open file is what is checked and copied.

This is the daemon's work, the same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan.

**Designed, not built:** holding the agent until setup ends (`holdAgent`); the setup action in a lane's copy
and in Test in a Copy;
reading Conductor's settings; a block of ports; a line when a branch changes an action; Set Up Sign-In editing
the file.

## Why

The builder chose a committed file plus Settings. Commands that live in the repository are reviewed, versioned
and shared with the code they run, and need no typing into 10db. Settings stays for a repository without the
file.

Reading only origin's base branch means a lane cannot change what 10db runs before its work lands there. The
project folder's HEAD would not do: a local-delivery lane and a Your-folder lane commit on the folder's own
branch, so a file read there could be one a lane wrote minutes ago, and its app command would run in the
folder. `refs/remotes/origin/<base>` moves only by a fetch of what origin holds, which a pull request's merge
or the builder's own push put there. The cost is that a project with no origin, or one that delivers locally
and never pushes, does not get the file and keeps Settings.

The file gives no new power: its commands run in the same sandbox as the gate, which already runs a Makefile
an agent can write, and its app command gets Docker only where the builder turned Docker on.

`.worktreeinclude` files are copied even when the seed is not cloned. The clone is skipped once a lane has
worked in the folder because a lane writes its ignored directories; the files `.worktreeinclude` is for are
secret files such as `.env`, which the sandbox never lets a lane write, and without them a copy's app cannot
start. What a lane could do is name more files, or link a name to a file elsewhere. So the list comes from
origin's base branch, where the builder's own `.worktreeinclude` landed, and the source checks refuse a link.

A strict schema that falls the whole file back to Settings was chosen over skipping unknown keys: a misspelt
role would otherwise be ignored in silence.
