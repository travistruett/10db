# The Mac Studio is the engine; the laptop and phone are the UI

Goal `gol_01a21a42-37a5-77b2-ab72-a57ea85d1073`, slice 4 of
`docs/superpowers/specs/2026-11-25-10db-remote-host-design.md`. Status: designed, not built. This pull request
holds the plan only.

**Sizes.** Core: tasks 1, 2, 3 and 7 (a credential in the Keychain, the window's allowed origins, pairing, a new
cell in the auth matrix). Feature: tasks 4, 5, 6, 8, 9, 10 and 11. Eleven cards, one per task of the goal, in two
tracks. No migration and no `PROTOCOL_VERSION` change: contracts change by addition only.

## Brief

**What changes for the builder.**

- The laptop's 10db gets **Add Host**: type the Studio's tailnet name and the 8-character code from its Pair a
  Device dialog. The window then shows the Studio's projects, lanes and Inbox, names the Studio in the sidebar,
  and runs no daemon of its own. Switching back to This Mac starts the laptop's daemon again.
- The laptop's token for the Studio is in the login Keychain, never in a file or the webview's storage.
- On the Mac that hosts: Remote Access gains **Open at Login** and **Stay Reachable**, a line on FileVault and
  restart after a power failure, and an "always-on host" checklist. Capacity gains **Gates at Once**, this Mac's
  cores and memory, and a suggested value for each limit.
- From a remote window, what only works on the host says so and names the Studio's way: the folder panel, Open in
  Terminal, Open Page, account sign-ins, Remote Access itself. Plan chats still see screens: the laptop's visible
  window draws them.
- A laptop app older than the Studio says which side is older, the Studio's commit and how to update.

**What it buys.** The Studio works all day with its cores in use, and the laptop is a window that can close.

**What could go wrong, and how we'd know.**

- _The window shows one Mac's data under another's name._ Every switch reloads the window, so no cache, socket or
  query outlives it; the e2e pairs a second window and checks the name beside the data.
- _A token leaks._ Task 1's Rust test fails when a token reaches the hosts file; the pair e2e checks the stream
  opens by ticket.
- _Screens stop drawing on This Mac._ The auth matrix's table test and `see-screen.spec.ts` cover both paths.
- _The real WKWebView, Keychain and sidecar differ from the stand-ins._ Nothing built tonight meets them; the
  checks under "What waits" find out.

**Calls the builder might disagree with** (each with its cost if wrong).

1. **The window's policy allows `https://*.ts.net:*`, not `https://*.ts.net`.** A CSP source with no port means
   port 443, and sharing answers on 4319. Cost: the window may call any port of a tailnet name.
2. **A paired laptop's visible window may draw `see_screen`** (amends spec §4.3). It reads with its own device
   token, held to a screen's reads by the daemon; a render token still never works on the share listener. Cost:
   one more route a device can call.
3. **A visible window is asked before a hidden one.** The Studio's own window is hidden at login and would
   otherwise take the laptop's requests and refuse them. Cost: up to 3 s more before a hidden window refuses.
4. **Stay Reachable is off until you turn it on,** so a laptop that shares for the phone doesn't stay awake on
   battery. The checklist asks for it. Cost: a Studio sleeps until it is set.
5. **The checklist is its own card, "Always-On Host";** the Ready state and the title bar's icon keep their
   meaning. Cost: Remote Access reads Ready on a Studio that still lacks Open at Login.
6. **The switcher and Add Host ship without your screenshots first** (the run is unattended); the pull request
   carries them. Cost: restyling one menu and one dialog.
7. **An old laptop app is updated by `make install-app REF=<commit>` (copied from the screen) or by Use This
   Mac,** whose own daemon updates the app as today. No new installer in the shell. Cost: two clicks, not one.
8. **You type the Studio's full tailnet name,** or paste the pairing link whole. No picker of your tailnet's Macs.
9. **Suggested limits:** lanes `min(cores / 2, GB / 4)` between 4 and 32, gates `min(cores / 8, GB / 8)` between 1
   and 8. Shown with a Use button, never applied alone.

**What waits for the real Studio** (nothing below blocks tonight's run).

- Tonight's proof is the e2e's stand-ins: one daemon plays both Macs, and a second browser window plays the
  laptop's app. The dev window can't stand in for it: its origin is `http://localhost:1420`, which the share
  listener refuses, and it never runs a sidecar.
- Needs a built app and a second daemon, so the Studio (or, untried, the installed app pointed at a `pnpm dev`
  daemon shared on a second port): the request from the real `tauri://localhost` origin is accepted; the built
  window's policy lets it through; the Keychain item survives a restart; `ps` shows the app and no daemon.
- Needs the Studio itself: a restart with Open at Login; a night idle with Stay Reachable; the `pmset` and
  FileVault lines; the gate queue wait with 8 queued tasks, before and after; the ChatGPT and Claude plan
  sign-ins; a Studio update that restarts its daemon; and the goal's acceptance: one task run from the laptop,
  answered from the phone, merged.

**Needed from the builder before the run:** nothing. Calls 2 and 6 are the two worth a glance.

---

The rest is for agents.

## What main already has (checked at `e670fc3ef`)

| Task | On main                                                                                                    | Left                             |
| ---- | ---------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1    | `daemon_connection` reads the local files only; no host list, no Keychain use in the shell                  | all of it                        |
| 2    | The share listener allows `tauri://localhost`; `sharing/AGENTS.md` records that serve forwards `Host` as sent | the CSP and its test             |
| 3    | `POST /devices/pair` with `macos`, tickets, 429, revoke closing sockets with 4401, the phone's 401 pattern  | the laptop's side                |
| 4    | `VersionMismatch`, the reconnecting indicator                                                               | all of it                        |
| 5    | `canChooseFolder()` and "or type a path"; `TerminalApp.Copy`; `previewAvailable()`                           | the remote answers               |
| 6    | Keyed accounts work over any connection; GitHub's sign-in is a device code                                  | the words for the two plans      |
| 7    | Nothing: the share listener answers 404 to `/screens/claim`                                                  | all of it                        |
| 8    | `/health` carries the commit                                                                                | the screen                       |
| 9    | #1047: Settings › Capacity sets the lane cap and disk floor, read every tick                                | gate slots, the facts, a suggestion |
| 10   | `KeepAwakeMode.Always` by hand; no login item                                                               | all of it                        |
| 11   | Every reading it lists already has a route                                                                  | the card and the guide           |

The goal's text says the load hold is above 4x cores. On main it is 2x, ending below 1.5x
(`load/AGENTS.md`). It scales with cores either way, so task 9 builds nothing for it.

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md`. A commit that adds a test carries its value card.
- **No migration, no new table or column.** Daemon settings are `app_settings` keys; the host list is the
  shell's own file. `PROTOCOL_VERSION` stays: every contract change is a new optional field, route or constant.
- **A device token is only ever in three places:** the login Keychain, the shell's memory and the window's
  memory. Never a file, `localStorage`, `sessionStorage`, a URL, a log line or an error message.
- **The host list names no machine in the daemon's database** (spec R11). It is `window-hosts.json` in the data
  directory, written by the shell only.
- **A switch of host reloads the window** (`window.location.reload()`), always. Nothing is patched in place.
- **On This Mac nothing changes** in behavior or words unless a card says so. A browser build (`pnpm dev`, the
  e2e's main page) has no hosts: `hostsAvailable()` is false and every remote branch is off.
- **Remote means `useDaemon().connection.host !== undefined`** (`remoteHost()` outside React). No other test of
  "is this remote", and never a comparison of addresses.
- Every new Tauri command is named in `src-tauri/build.rs` and in `capabilities/default.json`, for the main
  window only. New crates and packages are pinned exactly, latest stable, and pass `make deny`.
- Words shown to the builder name the host (`host.name`), never "the Studio": any Mac can host.
- Labels are Title Case; a refusal says what to do next.
- Module notes go in the nearest `AGENTS.md` (`apps/desktop/src/hosts/AGENTS.md` is new; keep each under its
  word budget, `tests/repo/src/agent-docs.test.ts`).

## Provider parity

Hosts, pairing and screens touch no account: a remote window drives the host's daemon, which runs every session
with the host's credentials, so a Claude plan, Bedrock, an API key, OpenRouter and a ChatGPT/Codex plan run the
same from the laptop as on the host. The one difference is signing in (task 6):

| Account kind                         | From a remote window                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| Anthropic API key, Bedrock, OpenRouter | typed into Settings › Billing, as on This Mac; no extra step                       |
| ChatGPT/Codex plan                   | the callback is port 1455 on the host: sign in on the host, or forward the port   |
| Claude plan                          | its terminal steps run on the host; whether a login completes remotely is unverified |

Lacks: a browser sign-in can't complete from the laptop alone. The window says so and names both ways. Closing
the gap is spec slice 5 (ports over the tailnet), outside this goal.

## Interfaces

```rust
// apps/desktop/src-tauri/src/hosts.rs: pure rules and the file. A host's id is its url.
pub struct Host { pub name: String, pub url: String }             // url: https://<name>.ts.net:<port>
pub struct HostList { pub hosts: Vec<Host>, pub selected: Option<String> } // None: This Mac
pub enum HostError { BadAddress(String), Unknown(String), Store(String) }
/// https only, a host ending `.ts.net`, a port from 1024 (4319 when none), no path, query or user.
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
    fn read(&self, url: &str) -> Result<Option<String>, HostError>;
    fn write(&self, url: &str, token: &str) -> Result<(), HostError>;
    fn delete(&self, url: &str) -> Result<(), HostError>;   // an item already gone is Ok
}
pub struct LoginKeychain { /* generic password; service "<bundle identifier>.hosts", account = url */ }
// Tauri commands (lib.rs). daemon_connection keeps its fields and gains `host`, null on This Mac.
daemon_connection() -> { url, token, protocolVersion?, pid?, host: { name, url } | null }
host_state() -> { hosts: [{ name, url, paired }], selected: String | null }
save_host(name, url, token)   // validates url, writes the Keychain item, lists and selects it, stops the sidecar
select_host(url: Option<String>)   // a host stops the sidecar; None starts it
forget_host_token(url)        // deletes the Keychain item, keeps the entry: paired becomes false
remove_host(url)              // deletes the entry and the item; the selected one falls back to This Mac
```

```ts
// apps/desktop/src/daemon/connection.ts
export interface HostRef { readonly name: string; readonly url: string }
export interface DaemonConnection { /* url, token, readOnly?, fetch? as today */
  /** The Mac this window shows when it is not this one. */ readonly host?: HostRef;
  /** A frame drawing a screen over the window's own token: the daemon holds it to a screen's reads. */
  readonly screenRead?: boolean;
}
// apps/desktop/src/hosts/host-store.ts: the only module that invokes the host commands
export const HostEntry = z.object({ name: z.string().min(1), url: z.url(), paired: z.boolean() });
export const HostState = z.object({ hosts: z.array(HostEntry), selected: z.string().nullable() });
export function hostsAvailable(): boolean; // isTauri()
export function readHostState(): Promise<HostState>;
export function saveHost(input: { name: string; url: string; token: string }): Promise<void>;
export function selectHost(url: string | null): Promise<void>; // then reloads the window
export function forgetHostToken(url: string): Promise<void>;
export function removeHost(url: string): Promise<void>; // then reloads when it was selected
// apps/desktop/src/hosts/remote-host.ts
export function remoteHost(): HostRef | null; // set once per load by resolveConnection
export function useRemoteHost(): HostRef | null;
// apps/desktop/src/hosts/pair-host.ts
/** "studio.tail1a2b.ts.net", the same with ":port", or the pairing link pasted whole (its code comes along). */
export function parseHostAddress(typed: string): { url: string; code: string | null } | null;
export function pairWithHost(input: { address: string; code: string }): Promise<HostRef>;
export function hostPairingFailureText(error: unknown, name: string): string;
// apps/desktop/src/hosts/host-fetch.ts
/** A 401 from a paired host means it removed this Mac: forget the token, then reload to Pair Again. */
export function watchedHostFetch(host: HostRef): typeof fetch;
export class HostUnpairedError extends Error { readonly host: HostRef }
```

```ts
// packages/contracts/src/shape-screens.ts
/** What a window says with its ask. Absent reads as visible, as a window that says nothing does. */
export const ScreenClaimInput = z.object({ visible: z.boolean() });
/** `token` of a request handed to a paired device: the frame reads over the window's own connection. */
export const WINDOW_READS = 'window';
/** On a device's request: hold it to what a screen may read (`screens/render-access.ts`). */
export const SCREEN_READ_HEADER = 'Tendb-Screen-Read';
// apps/daemon/src/screens/broker.ts
export const VISIBLE_WINDOW_GRACE_MS = 3_000;
claim(signal?: AbortSignal, ask?: { readonly visible: boolean }): Promise<ScreenRenderRequest | null>;
// apps/daemon/src/api/auth-matrix.ts
[Listener.Share]: { [RouteClass.ScreensClaim]: pass(Credential.Device), /* the rest unchanged */ }

// packages/contracts/src/admission.ts
export const GATE_SLOTS_MAX = 64;
export const CapacitySettingsDto = z.object({ machineLaneCap, diskFloorGb, // as today, then:
  gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX).default(1) });
export const MachineFactsDto = z.object({ cores: z.int().positive(), memoryBytes: z.number().positive(),
  suggested: z.object({ machineLaneCap: z.int(), gateSlots: z.int() }) }); // GET /settings/capacity/machine
export function suggestedCapacity(cores: number, memoryBytes: number): { machineLaneCap: number; gateSlots: number };
// apps/daemon/src/verify/gate-slots.ts
setLimit(limit: number): void; // more slots grant waiters at once; fewer let running gates finish

// packages/contracts/src/sharing.ts
SharingStatusDto: stayReachable: z.boolean().default(false) // added
export const StayReachableBody = z.object({ enabled: z.boolean() }); // PUT /sharing/stay-reachable, this Mac only
export const PowerFactsDto = z.object({ fileVault: z.boolean().nullable(),
  restartsAfterPowerFailure: z.boolean().nullable() }); // GET /sharing/power; null: unreadable or no such setting
// apps/daemon/src/sharing/power-facts.ts (pure parsers of `fdesetup status` and `pmset -g`)
export function parseFileVault(stdout: string): boolean | null;
export function parseAutoRestart(stdout: string): boolean | null;
// packages/contracts/src/system.ts
KeepAwakeStatus: reachable: z.boolean().default(false) // held because Stay Reachable is on while sharing
// apps/desktop/src/desktop/open-at-login.ts
export function openAtLoginAvailable(): boolean; // the installed app, never a browser or a dev build
export function readOpenAtLogin(): Promise<boolean>;
export function setOpenAtLogin(on: boolean): Promise<void>;
```

## State tables (design, not a test list)

**The window's host.** `S` is the selected entry of `window-hosts.json`.

| State                        | Event                                         | Outcome                                                                                   |
| ---------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| any                          | launch, no file or `S` is null                | This Mac: the sidecar starts, as today                                                     |
| any                          | launch, `S` has a Keychain item               | no sidecar; `daemon_connection` answers the host                                          |
| any                          | launch, `S` has no item (deleted, restored Mac) | no sidecar; `paired: false`; the window shows Pair Again and Use This Mac                 |
| any                          | the Keychain refuses (locked, denied)         | the window says so in the Keychain's words, with Retry and Use This Mac; nothing is deleted |
| This Mac, lanes running      | select a host or Add Host                     | a confirm names how many tasks stop on this Mac; yes stops the sidecar as Quit does        |
| This Mac                     | Add Host: wrong, used or expired code (401)   | the form stays, with the reason; nothing saved                                            |
| This Mac                     | Add Host: 429                                 | "Too many tries. Wait a minute"; nothing saved                                            |
| This Mac                     | Add Host: no answer                           | "Can't reach <name>. Check Tailscale on both Macs"; nothing saved                         |
| This Mac                     | Add Host pairs                                | item written, entry saved and selected, sidecar stopped, window reloads onto the host     |
| host, never connected        | no health answer                              | "<name> is unreachable", how long, Retry, Use This Mac; never the app                      |
| host, connected              | health stops                                  | Reconnecting with the host's name and Use This Mac; the views stay                         |
| host, connected              | any request answers 401                       | item deleted, reload, Pair Again; the entry and name stay                                  |
| host, connected              | the stream closes 4401                        | the next request's 401 does the same                                                      |
| host                         | protocol versions differ                      | the mismatch screen: which side is older, the host's commit, how to update, Use This Mac   |
| host                         | Use This Mac or select This Mac               | `S` null, sidecar starts, reload                                                          |
| host                         | Remove Host                                   | best-effort `DELETE /devices/me`, item and entry deleted, This Mac, reload                 |
| host                         | pair again with the same url                  | the new item replaces the old; the old device is deleted on the host once the new one holds |
| `TENDB_EXTERNAL_DAEMON=1`    | any switch                                    | no sidecar is ever started or stopped; the selection still applies                         |

**A screen's hand-off** (`broker.ts`). A waiter is visible, hidden, or silent (an older window: treated as visible).

| Waiting when a request arrives                     | Outcome                                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| a visible or silent waiter                         | handed to it, oldest first                                                  |
| only hidden waiters; a visible ask within the grace | held; the next visible ask takes it; at the grace's end a hidden waiter does |
| only hidden waiters; no visible ask within the grace | handed to a hidden waiter, which refuses with `WINDOW_HIDDEN`, as today     |
| none, and no ask within `rendererFreshMs`          | refused at once: "10db's window isn't open", as today                       |
| a device's ask                                     | the request's `token` is `WINDOW_READS`; the render token stays in the daemon |
| a window that turns hidden after it asked          | it refuses itself, as today                                                 |
| a revoked device's ask or answer                   | 401                                                                         |

## Tracks and tasks

One integration branch, `feat/studio-engine`, pushed as a draft pull request in the first hour. Each task is a
worktree off it, merged back when its checks pass; the cards are numbered in build order.

| Track | Order                    | Notes                                                                             |
| ----- | ------------------------ | --------------------------------------------------------------------------------- |
| A     | 1 → 2 → 3 → 4 → 7        | the window; tasks 1 to 3 and 7 are Core, a fresh implementer each; Rust in 1 only |
| B     | 9 → 10 → 11 → 5 → 6 → 8  | the host, then what a remote window says; one implementer may carry 5, 6 and 8    |

- **Task 10 starts after task 1 is merged into the branch:** both edit `Cargo.toml`, `Cargo.lock`, `lib.rs`,
  `build.rs` and `capabilities/default.json`. Task 9 has no Rust and fills that wait.
- **Tasks 5, 6 and 8 start after task 4 is merged:** they read `useRemoteHost()` and stand in a remote window.
- Only tasks 1 and 10 build Rust; give no other worktree a `target/`.
- The landing is the coordinator's call. The default: land the branch once 1 to 4 and 9 to 11 are green, then
  5 to 8 as a second pull request.

1. `task-1.md` (Core): the shell's host list, the Keychain, `daemon_connection`, the sidecar that stops.
2. `task-2.md` (Core): the window's policy allows the tailnet, and nothing else new.
3. `task-3.md` (Core): Add Host pairs by name and code; a 401 leads to Pair Again; the e2e's second window.
4. `task-4.md` (Feature): the switcher, the host's name in the sidebar, unreachable, which side is older.
5. `task-5.md` (Feature): local-only controls say so and offer the host's way.
6. `task-6.md` (Feature): sign-ins name the host, per account kind.
7. `task-7.md` (Core): a paired laptop's visible window draws screens.
8. `task-8.md` (Feature): the mismatch screen names the host's commit and how to update.
9. `task-9.md` (Feature): Gates at Once, cores and memory, suggestions.
10. `task-10.md` (Feature): Open at Login, Stay Reachable, the power and FileVault lines.
11. `task-11.md` (Feature): the Always-On Host card and the guide for moving a project.

**Checks.** An implementer runs `vitest related <files> --maxWorkers=2`, typecheck and lint of what it changed,
`cargo test` in `apps/desktop/src-tauri` when it changed Rust, and the e2e spec it extended. Before a push,
`make precheck`. CI runs the suite. Never `make check-changed` on the integration branch.

**The e2e's stand-ins for a second Mac.** One daemon is both Macs: sharing on through `fake-tailscale.mjs`, a
`tls-standin.ts` in front of its share listener, and a second window in Chromium (mapped to `mac.e2e.ts.net`)
whose Tauri IPC is `tauri-window.ts` with an in-memory host store. Task 3 builds this; tasks 4, 5 and 7 extend
that same test. The main WebKit page stays the This Mac window.

**Review.** Tasks 1, 2, 3 and 7: full review, then converge. The Feature tasks: one review per slice after its
click-through or e2e ran, blocking only on bugs. Screenshots of the switcher, Add Host, the unreachable screen and
the Always-On Host card go in the pull request; the remote ones come from the e2e's second window, since a
browser build has no hosts.

Follow-ups, not built here: a picker of the tailnet's Macs in Add Host; a memory-based hold (lanes on 48 GB); the
phone's push arriving beside the laptop's own notification; selections the window remembers (the project, panel
widths) kept per host.
