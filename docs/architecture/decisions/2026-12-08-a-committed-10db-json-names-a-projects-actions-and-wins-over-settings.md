# A committed 10db.json names a project's actions and wins over Settings

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`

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
  key makes the whole file unusable.
- **An app `url`** names `${PORT}` or `${TENDB_COPY_ID}` and, filled in, is a loopback origin, so no two copies
  share an address. It is where a copy's app is looked for when the command prints none, and what sign-in and
  pictures are then told. The command itself is still told `TENDB_APP_URL=http://127.0.0.1:PORT`.
- **Precedence is per action.** What the file names wins; what it leaves out comes from Settings. A file that
  names `app` turns Copies Run Their Own App on when there is a teardown from either source; otherwise the
  builder's switch stands.
- **Only the project folder's committed HEAD is read**, never the working tree or a copy's branch. A missing
  file means Settings. A file 10db cannot use (not a regular file, too large, bad JSON or shape) means Settings,
  and Settings says why. The file is read at start, every minute, when a project is added, and before its
  commands are listed or tested and a pass opens.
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
  `make copy-teardown`, package scripts). It is opened once per checkout, marked by a git note.
- **A failed pass copy makes one Inbox card** naming the step and its output. It goes when the copy moves on.
- **`.worktreeinclude`** (gitignore syntax) names git-ignored files, such as `.env`, that are copied into each
  new copy from the project folder while the copy is seeded: regular files only, never links, never over a
  file the copy has. Like Claude Code, 10db reads `.worktreeinclude` from the project folder's working tree,
  not its HEAD, so a lane that works in Your folder can change which ignored files later copies get.

This is the daemon's work, the same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan.

**Designed, not built:** holding the agent until setup ends (`holdAgent`); the setup action in a lane's copy
and in Test in a Copy;
reading Conductor's settings; a block of ports; a line when a branch changes an action; Set Up Sign-In editing
the file.

## Why

The builder chose a committed file plus Settings. Commands that live in the repository are reviewed, versioned
and shared with the code they run, and need no typing into 10db. Settings stays for a repository without the
file.

Reading only the committed HEAD of the project folder means a lane's branch cannot change what 10db runs before
its work lands. The file gives no new power: its commands run in the same sandbox as the gate, which already
runs a Makefile an agent can write.

A strict schema that falls the whole file back to Settings was chosen over skipping unknown keys: a misspelt
role would otherwise be ignored in silence.
