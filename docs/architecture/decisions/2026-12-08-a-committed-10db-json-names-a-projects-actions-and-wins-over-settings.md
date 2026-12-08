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

This is the daemon's work, the same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan.

**Designed, not built:** running the `setup` action, async or holding the agent (`holdAgent`); 10db opening a
pull request that adds the file; copy stages and one Inbox card for a failed step; copying `.worktreeinclude`'s
files into a copy; reading Conductor's settings; a block of ports; a line when a branch changes an action; Set
Up Sign-In editing the file.

## Why

The builder chose a committed file plus Settings. Commands that live in the repository are reviewed, versioned
and shared with the code they run, and need no typing into 10db. Settings stays for a repository without the
file.

Reading only the committed HEAD of the project folder means a lane's branch cannot change what 10db runs before
its work lands. The file gives no new power: its commands run in the same sandbox as the gate, which already
runs a Makefile an agent can write.

A strict schema that falls the whole file back to Settings was chosen over skipping unknown keys: a misspelt
role would otherwise be ignored in silence.
