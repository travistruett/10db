# Task 8: a laptop app that is older than the host says how to update itself

Read the index's Brief and Global Constraints first. Size: Feature, and small. Goal task
`tsk_01a21a42-37b1-738e-a38c-cb9d5fcb6d0e`. Builds on task 4. No Rust.

**Files:** `apps/desktop/src/shell/version-mismatch.tsx`; `apps/desktop/src/daemon/provider.tsx` (the `mismatch`
status gains `commit`, from the health answer it already reads); `apps/daemon/src/self-update/AGENTS.md`.

**Calls:** `useRemoteHost()`, `selectHost(null)`, quoted at the end of this card.

**State-table rows:** "protocol versions differ".

**The screen, for a host** (task 4 already says which side is older).

- **This app is older.** It shows the host's commit (short, with the full one behind Copy), then two ways:
  1. `make install-app` with Copy Command. Read `scripts/release/install-app.sh` before wording it: today it
     takes a branch or tag, not a commit, installs the newest finished build of main, refuses while 10db runs
     and never quits it. So the words are "Quit 10db, then run this in your 10db checkout", and the host's
     commit is shown to compare with the commit the script prints, not passed to it.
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

**Tests.** None: no core rule and no flow changes. Force the screen once with a scratch spec, kept in the scratch
folder and never committed, that answers `/health` with another protocol version in the e2e's second window and
saves a screenshot.

**Spec:** "4.4 `/health`".

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// apps/desktop/src/hosts/remote-host.ts
export function remoteHost(): HostRef | null; // set once per load by resolveConnection
export function useRemoteHost(): HostRef | null;
// apps/desktop/src/hosts/host-store.ts: the only module that invokes the host commands
export const HostEntry = z.object({ name: z.string().min(1), url: z.url(), paired: z.boolean() });
export const HostState = z.object({ hosts: z.array(HostEntry), selected: z.string().nullable(),
  keychainError: z.string().nullable() });
export function hostsAvailable(): boolean; // isTauri()
export function readHostState(): Promise<HostState>;
export function saveHost(input: { name: string; url: string; token: string }): Promise<void>;
export function selectHost(url: string | null): Promise<void>; // then reloads the window
export function forgetHostToken(url: string): Promise<void>;
export function removeHost(url: string): Promise<void>; // then reloads when it was selected
/** True from the start of selectHost or removeHost until the reload: the 401 watcher stands down. */
export function isLeavingHost(): boolean;
```

**State-table rows** (the window's host; `S` is the selected entry of `window-hosts.json`).

| State | Event | Outcome |
| --- | --- | --- |
| host | protocol versions differ | the mismatch screen: which side is older, the host's commit, how to update, Use This Mac |
