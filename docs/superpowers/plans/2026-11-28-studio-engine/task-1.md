# Task 1: the laptop app can point at a host, keeping its token in the Keychain

Read the index's Brief and Global Constraints first. Size: Core (a credential; a shell that stops starting its
own daemon). Goal task `tsk_01a21a42-37a9-7680-9ebf-6849f4d15a8d`. Builds Rust. Nothing in the window offers a
host until task 3, so behavior does not change.

**Files:**

- New `apps/desktop/src-tauri/src/hosts.rs` (the list, its file, `host_url`) and `host_tokens.rs` (`TokenStore`,
  `LoginKeychain`); `lib.rs` (the five commands, `daemon_connection`, the sidecar's state); `connection.rs`
  (`DaemonConnection` gains `host`); `build.rs`; `capabilities/default.json`; `Cargo.toml` and `Cargo.lock`.
- `apps/desktop/src/daemon/connection.ts` (`HostRef`, `host`, the zod parse); new
  `apps/desktop/src/hosts/host-store.ts`, `remote-host.ts` and `AGENTS.md`.
- `apps/desktop/AGENTS.md` (the connection line); `docs/security.md` ("One macOS user": where a host's token is).

**Implements**, exactly: `Host`, `HostList` and its five methods, `HostError`, `host_url`, `sidecar_wanted`, `TokenStore`,
`LoginKeychain`, the commands `daemon_connection`, `host_state`, `save_host`, `select_host`,
`forget_host_token`, `remove_host`; `HostRef`, `HostEntry`, `HostState`, `hostsAvailable`, `readHostState`,
`saveHost`, `selectHost`, `forgetHostToken`, `removeHost`, `remoteHost`, `useRemoteHost`.

**State-table rows:** every "launch" row, "the Keychain refuses", "Use This Mac or select This Mac", "Remove
Host" (the shell's half) and `TENDB_EXTERNAL_DAEMON=1`.

**The shell.**

- The Keychain crate is `security-framework`, pinned exactly at its latest stable, under the macOS target as
  `objc2` is. The item is a generic password in the login Keychain. The service comes from the bundle identifier,
  so the dev shell and the installed app never share items. An unsigned dev build is asked by macOS at each
  rebuild; say so in `hosts/AGENTS.md`.
- A token is read from the Keychain once per launch and kept in the shell's memory; `save_host` and
  `forget_host_token` update both. A token never goes into `window-hosts.json`, a log line or an error's text.
- `daemon_connection` with a host selected answers `{ url, token, host }` and reads no `daemon.json`. With no
  item it fails; the window asks `host_state` first, so it never calls it for an unpaired host.
- The sidecar's state becomes a `Mutex<Option<Supervisor>>`. Stopping it is the stop Quit makes (it waits up to
  `STOP_TIMEOUT`), run off the main thread; starting it makes a fresh `Supervisor`. With
  `TENDB_EXTERNAL_DAEMON=1` it is never touched.
- The tray needs no change: the window reports the counts of whichever daemon it shows.

**The window.** `resolveConnection`, in the app: `readHostState()`; a selected host with `paired: false` throws
`HostUnpairedError`; else `daemon_connection`, whose `host` sets `remoteHost()`. `selectHost` and `removeHost`
reload the window after the command returns.

**Tests** (Rust, in the two new files).

- One table on `host_url` and the list's rules: an http address, a name outside `.ts.net`, a path, a user name
  and a port below 1024 are refused; the default port; upsert replaces by url; removing the selected host selects
  This Mac; selecting an unknown url fails; `sidecar_wanted` over its four cases.
- One test with an in-memory `TokenStore` (the Keychain is the boundary): after `save_host`'s steps the bytes of
  `window-hosts.json` hold no token, and `remove` deletes the item.

`Value: protects=a host's token stays out of every file and a bad address is never saved;
fails_when=window-hosts.json holds a token, or an http or non-tailnet address is accepted; why_new=security (a
credential's storage); no_claim=that the real Keychain or the sidecar's stop behave, which wait for a
second Mac`.

**Not checked tonight.** The dev shell always runs with `TENDB_EXTERNAL_DAEMON=1`, so nothing on this laptop
shows the sidecar stopping and starting; every start and stop goes through `sidecar_wanted`, which the table
covers, and "`ps` shows only the app" is on the index's list of what waits. Say so in the report.

**Spec:** "1. Decisions" (R1, R7, R11), "Builder's cut" row 4.
