# Task 8: a laptop app that is older than the host says how to update itself

Read the index's Brief and Global Constraints first. Size: Feature, and small. Goal task
`tsk_01a21a42-37b1-738e-a38c-cb9d5fcb6d0e`. Builds on task 4. No Rust.

**Files:** `apps/desktop/src/shell/version-mismatch.tsx`; `apps/desktop/src/daemon/provider.tsx` (the `mismatch`
status gains `commit`, from the health answer it already reads); `apps/daemon/src/self-update/AGENTS.md`.

**Calls:** `useRemoteHost()`, `selectHost(null)`.

**State-table rows:** "protocol versions differ".

**The screen, for a host** (task 4 already says which side is older).

- **This app is older.** It shows the host's commit (short, with the full one behind Copy), then two ways:
  1. `make install-app REF=<commit>` with Copy Command and "run it in your 10db checkout; it quits this app
     first". When the host's commit is null (a source run), the command has no `REF`.
  2. **Use This Mac**: "This Mac's own 10db updates this app from main within minutes. Switch back to <name>
     after." It calls `selectHost(null)`.
- **The host is older.** "<name>'s 10db updates itself from main. Install Now is in Settings › Updates there."
  Retry, and Use This Mac.
- On This Mac the screen is as today.

The builder's ruling on the update path is the goal's default: no installer in the shell. Record it as a decision
file in `docs/architecture/decisions/`, named for "a window onto another Mac updates by hand", with its cost (two
clicks) and what would change it (a shell that stages its own build).

**The second criterion needs no code.** A host that restarts for an update keeps its devices (their hashes are in
its database) and restores sharing at start, so the window shows Reconnecting, takes a new ticket and goes on
with the same token. Read `sharing-service.ts`'s start and `devices/` to confirm, and write the one sentence in
`self-update/AGENTS.md`. The real check waits for the Studio (the index's list).

**Tests.** None: no core rule and no flow changes. Force the screen once in the dev UI (a daemon on another
protocol version is the only way, so a screenshot from a hand-edited `PROTOCOL_VERSION` in a scratch run is
enough; do not commit the edit).

**Spec:** "4.4 `/health`".
