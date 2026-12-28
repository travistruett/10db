# A copy setup session works out how a stack project's copy runs, and saves it to the project's settings

- **Date:** 2026-11-29
- **Amended by:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`, for the separate Copy App Command setting
- **Superseded by:** `decisions/2026-12-25-the-copy-setup-agent-is-removed.md`

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §5.3.

- Before a pass's first `ready`, when a stack is seen (a compose service holding the web package, an
  `appStartCommand`, or a served app that answers but fails health) and the project has no app start command that copies run (`copyStartCommand`), one
  lane of a setup task runs in the pass's copy on the project's account, before any page lane runs there. It
  also runs at a later pass's open when a saved app start command that copies run (`copyStartCommand`) fails there, from that failure. Never once a pass
  is `ready`.
- It tries, in order: the frontend against the builder's running stack; a database of the copy's own on the
  builder's database server through the repository's copy-aware targets; a stack of the copy's own under its own
  compose project name with no fixed host port, container name or shared volume.
- Every try is the lane's own Bash call, judged by its provider's judge (Claude Code's auto mode or Codex's
  Auto-review, with 10db's broker and guard). Its session has the project's Allow localhost (the setup waits at the same ask in place as the app) and Docker
  switches.
- `save_copy_setup` takes only commands the session ran itself, allowed and exiting 0, and ends the session.
  `cannot_set_up_copy` takes plain sentences, and a line that reads as a command is replaced before it is stored.
- After the session 10db runs the last teardown that exited 0, restores the copy to its start (every untracked
  file removed, ignored ones too, but the seeded directories), and only then runs the handed app command once in
  that fresh copy. Healthy, it saves the app start command with Copies Run Their Own App on (`appStartCommand`, `copiesRunApp`); `copyTeardownCommand` only when the builder set none;
  `devLoginCommand` only when it still signs in at the project's own address. Not healthy, nothing is saved and
  the copy is `failed`; only Try Again starts the setup again. The setup lane gets `PORT`, so a saved command
  names `$PORT`. At most 20 minutes or 8 app tries. A joining task's saved work is put back only after all this.

## Why

Ampsio's frontend needs its backend behind a proxy and a session, so no rule over `package.json` serves it; its
repository already has copy-aware targets (`TENDB_COPY_ID` names `amps_lane_<id>`). Reading a repository and
trying commands until one comes up is what a lane does well, and it runs on every provider 10db supports. Having
the lane run each try as its own Bash call means each is judged by the judge that provider already runs, which
the daemon can't call on a string for every account kind. The settings it fills exist (`copyAppCommand`,
`copyTeardownCommand`, `devLoginCommand`), so the builder can read and change what it chose, and a teardown the
builder wrote is never replaced. Restoring the copy keeps the setup's writes out of the pass. A guided setup
(shared or per-copy database) is later work.

Turned down: asking the builder for the commands (setup, and a raw command); a fixed per-project recipe in 10db;
a daemon tool that runs the model's command strings (no judge on every provider); letting the setup run once a
pass is `ready` (it would share a copy with page lanes).
