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

**Implements**, exactly: `SHARE_PORT`, `Host`, `HostList` and its five methods, `HostError`, `host_url`, `sidecar_wanted`, `TokenStore`,
`LoginKeychain`, the commands `daemon_connection`, `host_state`, `save_host`, `select_host`,
`forget_host_token`, `remove_host`; `HostRef`, `HostEntry`, `HostState`, `hostsAvailable`, `readHostState`,
`saveHost`, `selectHost`, `forgetHostToken`, `removeHost`, `isLeavingHost`, `remoteHost`, `useRemoteHost`, and
`resolveConnection`'s pin. All are quoted at the end of this card.

**State-table rows:** quoted at the end of this card: the launch rows, the Keychain refusing, a switch in
flight, Use This Mac, both Remove Host rows (the shell's half) and `TENDB_EXTERNAL_DAEMON=1`.

**The shell.**

- The Keychain crate is `security-framework`, pinned exactly at its latest stable, under the macOS target as
  `objc2` is. The item is a generic password in the login Keychain. The service comes from the bundle identifier,
  so the dev shell and the installed app never share items. An unsigned dev build is asked by macOS at each
  rebuild; say so in `hosts/AGENTS.md`.
- A token is read from the Keychain once per launch and kept in the shell's memory; `save_host` and
  `forget_host_token` update both. After a refusal, the next `host_state` reads the Keychain again, so Retry
  can succeed. A token never goes into `window-hosts.json`, a log line or an error's text.
- `daemon_connection` with a host selected answers `{ url, token, host }` and reads no `daemon.json`. With no
  item it fails; the window asks `host_state` first, so it never calls it for an unpaired host.
- `host_state` never fails. When the Keychain refuses the selected host's item (locked, denied) it answers
  `keychainError` with the Keychain's own words and `paired: false` for that host, and deletes nothing. A refusal
  is never read as "no item".
- **Order inside a switch.** To a host: stop the sidecar, then write the selection. To This Mac: write the
  selection, then start the sidecar. A command returns once that has ended. So no reader ever sees a host
  selected while this Mac's daemon still answers.
- The sidecar's state becomes a `Mutex<Option<Supervisor>>`. Stopping it is the stop Quit makes (it waits up to
  `STOP_TIMEOUT`), run off the main thread; starting it makes a fresh `Supervisor`. With
  `TENDB_EXTERNAL_DAEMON=1` it is never touched.
- The tray needs no change: the window reports the counts of whichever daemon it shows.

**The window.** `resolveConnection`, in the app: `readHostState()`; a selected host with `paired: false` throws
`HostUnpairedError`; else `daemon_connection`, whose `host` sets `remoteHost()`. `selectHost` and `removeHost`
set `isLeavingHost()`, run the command and reload the window once it returns; a failed command clears
`isLeavingHost()` too. Every switch command, failed or not, ends by reconciling the sidecar to
`sidecar_wanted` of the selection on disk, so a failure after the stop never leaves This Mac with no daemon.

**The pin.** `DaemonProvider.attempt()` (`daemon/provider.tsx`) calls the resolver again on every failed health
tick, and a switch stops this Mac's daemon for up to 30 s, so a tick lands inside every switch. The resolver
therefore remembers the selection its first call of the load read. A later call whose `readHostState()` names
another selection calls `window.location.reload()` and returns a promise that never settles: the provider can
then never build a client for another Mac under this load's caches and `remoteHost()`.

**Tests** (Rust, in the two new files).

- One table on `host_url` and the list's rules: an http address, a name outside `.ts.net`, a path, a user name
  and any port but 4319 (443 and 8443 among them) are refused; the default port; upsert replaces by url; removing the selected host selects
  This Mac; selecting an unknown url fails; `sidecar_wanted` over its four cases.
- One test with an in-memory `TokenStore` (the Keychain is the boundary): after `save_host`'s steps the bytes of
  `window-hosts.json` hold no token, `remove` deletes the item, and a store that refuses a read yields
  `keychainError` with nothing deleted.

`Value: protects=a host's token stays out of every file and a bad address is never saved;
fails_when=window-hosts.json holds a token, or an http or non-tailnet address is accepted; why_new=security (a
credential's storage); no_claim=that the real Keychain or the sidecar's stop behave, which wait for a
second Mac`.

**Not checked tonight.** The dev shell always runs with `TENDB_EXTERNAL_DAEMON=1`, so nothing on this laptop
shows the sidecar stopping and starting; every start and stop goes through `sidecar_wanted`, which the table
covers, and "`ps` shows only the app" is on the index's list of what waits. Say so in the report.

**Spec:** "1. Decisions" (R1, R7, R11), "Builder's cut" row 4.

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```rust
// apps/desktop/src-tauri/src/hosts.rs: pure rules and the file. A host's id is its url.
pub const SHARE_PORT: u16 = 4319; // the only port the window's policy allows
pub struct Host { pub name: String, pub url: String }             // url: https://<name>.ts.net:4319
pub struct HostList { pub hosts: Vec<Host>, pub selected: Option<String> } // None: This Mac
pub enum HostError { BadAddress(String), Unknown(String), Store(String) }
/// https only, a host ending `.ts.net`, port 4319 (named or left out) and no other, no path, query or user.
pub fn host_url(address: &str) -> Result<String, HostError>;
impl HostList {
    pub fn read(dir: &Path) -> HostList;                     // a missing or unreadable file is empty, This Mac
    pub fn write(&self, dir: &Path) -> Result<(), HostError>; // window-hosts.json, written whole, then renamed
    pub fn upsert(&mut self, name: &str, url: &str);          // the same url replaces its entry
    pub fn remove(&mut self, url: &str) -> bool;              // removing the selected host selects This Mac
    pub fn select(&mut self, url: Option<&str>) -> Result<(), HostError>; // Unknown for a url not listed
}
/// Whether the shell runs its own daemon: never with TENDB_EXTERNAL_DAEMON=1, never while a host is selected.
pub fn sidecar_wanted(external_daemon: bool, selected: Option<&str>) -> bool;
// apps/desktop/src-tauri/src/host_tokens.rs
pub trait TokenStore: Send + Sync {
    fn read(&self, url: &str) -> Result<Option<String>, HostError>; // Ok(None): no item; Err: the Keychain refused
    fn write(&self, url: &str, token: &str) -> Result<(), HostError>;
    fn delete(&self, url: &str) -> Result<(), HostError>;   // an item already gone is Ok
}
pub struct LoginKeychain { /* generic password; service "<bundle identifier>.hosts", account = url */ }
// Tauri commands (lib.rs). daemon_connection keeps its fields and gains `host`, null on This Mac.
daemon_connection() -> { url, token, protocolVersion?, pid?, host: { name, url } | null }
// Never fails. `keychainError` is the Keychain's own words when it refused the selected host's item; that host
// then reads `paired: false`, and nothing is deleted.
host_state() -> { hosts: [{ name, url, paired }], selected: String | null, keychainError: String | null }
save_host(name, url, token)   // validates url, writes the item, lists the host, stops the sidecar, then selects it
select_host(url: Option<String>)   // a host: stops the sidecar, then writes the selection. None: writes it, then starts the sidecar
forget_host_token(url)        // deletes the Keychain item, keeps the entry: paired becomes false
remove_host(url)              // deletes the entry and the item; the selected one falls back to This Mac
// Each command returns only once its sidecar stop or start has ended.
```

```ts
// apps/desktop/src/daemon/connection.ts
export interface HostRef { readonly name: string; readonly url: string }
export interface DaemonConnection { /* url, token, readOnly?, fetch? as today */
  /** The Mac this window shows when it is not this one. */ readonly host?: HostRef;
  /** A frame drawing a screen over the window's own token: the daemon holds it to a screen's reads. */
  readonly screenRead?: boolean;
}
/**
 * In the app, the first call of a load pins `HostState.selected`. A later call that reads another selection
 * reloads the window and never resolves, so a client is never swapped onto another Mac in place.
 */
export const resolveConnection: ConnectionResolver;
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
// apps/desktop/src/hosts/remote-host.ts
export function remoteHost(): HostRef | null; // set once per load by resolveConnection
export function useRemoteHost(): HostRef | null;
```

**State-table rows** (the window's host; `S` is the selected entry of `window-hosts.json`).

| State | Event | Outcome |
| --- | --- | --- |
| any | launch, no file or `S` is null | This Mac: the sidecar starts, as today |
| any | launch, `S` has a Keychain item | no sidecar; `daemon_connection` answers the host |
| any | launch, `S` has no item (deleted, restored Mac) | no sidecar; `paired: false`; the window shows Pair Again and Use This Mac |
| any | the Keychain refuses `S`'s item (locked, denied) | `host_state` answers `keychainError` and `paired: false`; Pair Again shows the Keychain's words with Retry and Use This Mac; nothing is deleted |
| any | a switch command is in flight and a health tick re-resolves | before the selection is written the resolver answers the pinned Mac (its daemon may be stopping: Reconnecting); once it reads another selection it reloads and returns no connection |
| host | Use This Mac or select This Mac | `S` null, sidecar starts, reload |
| host | Remove Host, the selected one | `isLeavingHost()` first, so the 401 watcher stands down; best-effort `DELETE /devices/me`; item and entry deleted; This Mac; reload |
| any | Remove Host, one not selected | item and entry deleted; no request is sent; the confirm says to revoke this Mac on that host's Devices page |
| `TENDB_EXTERNAL_DAEMON=1` | any switch | no sidecar is ever started or stopped; the selection still applies |
