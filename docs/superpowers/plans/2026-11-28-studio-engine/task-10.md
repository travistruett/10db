# Task 10: the host starts 10db at login and stays awake while it is shared

Read the index's Brief and Global Constraints first. Size: Feature. Goal task
`tsk_01a21a42-37a6-7770-b157-37cfdb8837d8` (its current text: the FileVault gap is part of it). Builds Rust:
start after task 1 is merged into the branch. One implementer, end to end.

**Files:**

- Shell: `Cargo.toml` and `Cargo.lock` (`tauri-plugin-autostart`, pinned exactly); `lib.rs` (the plugin, with a
  LaunchAgent and the argument `--at-login`; a launch with that argument leaves the main window hidden);
  `capabilities/default.json` (enable, disable, is-enabled); `apps/desktop/package.json`
  (`@tauri-apps/plugin-autostart`, pinned); new `apps/desktop/src/desktop/open-at-login.ts`.
- Daemon: `sharing/sharing-settings.ts` (`sharing.stayReachable`), `sharing-status.ts`, `sharing-service.ts`;
  new `sharing/power-facts.ts`; `keep-awake/index.ts`; `daemon/start.ts` (the wiring); `api/app.ts`;
  `packages/contracts/src/sharing.ts` and `system.ts`; `sharing/AGENTS.md`, `keep-awake/AGENTS.md`.
- Window: `views/settings/remote-access-section.tsx`, `keep-awake-section.tsx`, `daemon/sharing-queries.ts`;
  `views/settings/AGENTS.md`.

**Implements**, exactly: `SharingStatusDto.stayReachable`, `StayReachableBody`, `PowerFactsDto`,
`parseFileVault`, `parseAutoRestart`, `KeepAwakeStatus.reachable`, `openAtLoginAvailable`, `readOpenAtLogin`,
`setOpenAtLogin`. All are quoted at the end of this card.

**State-table rows:** none.

**What to build.**

- **Open at Login**, a switch in Remote Access, shown when `openAtLoginAvailable()`: the installed app only, so
  a dev build never registers itself. It is the shell's login item for this app; the daemon stores nothing.
- **Stay Reachable**, a switch in Remote Access, off until turned on. While it is on and sharing is enabled,
  keep-awake holds `caffeinate -i` with no lane running, whatever the Keep-Awake mode; off, or with sharing off,
  keep-awake is exactly as today. `refresh()` runs when the setting or `sharing.enabled` changes. Settings ›
  Keep-Awake says "Held awake by Stay Reachable" when `reachable` is why. `PUT /sharing/stay-reachable` takes
  only the window on this Mac, as `/sharing/connect` does.
- **After a restart or a power cut**, one block in Remote Access, read from `GET /sharing/power`:
  - Restart after a power failure: on, off, or "this Mac has no such setting" (a laptop: `pmset -g` has no
    `autorestart` line). Off shows `sudo pmset -a autorestart 1` with Copy Command, "run it once in Terminal".
    10db never runs sudo.
  - FileVault on: "After a restart this Mac waits at the macOS login screen, and 10db stays down until someone
    signs in." Then what each choice costs, without choosing: FileVault on keeps the disk encrypted and needs a
    sign-in after every restart (at the Mac, or over Screen Sharing once it is at the login window); FileVault
    off allows automatic login and leaves the disk readable to whoever holds the Mac.
  - Unreadable: "10db couldn't read this", never a guess.
- `power-facts.ts` runs `/usr/bin/fdesetup status` and `/usr/bin/pmset -g` with `execFile`, no shell, a 5 s
  limit, on macOS only; elsewhere both are null. It is read on request and cached for a minute.
- Both switches and the block show in every sharing state but "no Tailscale", so they can be set before Share.
- **Classify the new GET** (`/sharing/power`) in `screens/render-access.ts` and `dev-ui-access.ts`, and run the
  contracts generator.
- A Mac that never turns sharing on: no login item, no `caffeinate`, no command run unless the page is open.

**Tests.** One table on the two parsers (child-process output is a boundary): "FileVault is On.", "FileVault is
Off.", a deferred-enablement line, empty; a `pmset -g` with `autorestart 1`, with `autorestart 0`, with no such
line. Extend the existing keep-awake test with Stay Reachable on and sharing on, then off. Extend
`stakeholder-questions.spec.ts`, which already opens Settings › Remote Access on the fake Tailscale (near line
113): Stay Reachable saves and stays after a reload. No test of the login item: it waits for the Studio.

`Value: protects=the power lines say what the Mac reports and Stay Reachable holds the Mac awake only while
sharing; fails_when=a parser reads On for Off or a missing line as a value, or caffeinate is held with sharing
off; why_new=pure parsers of a child process's output, and keep-awake under a new input; no_claim=that the Mac
restarts, logs in or stays awake`.

**Spec:** "3.1 Remote Access" (the last bullet: Stay reachable and Open at login wait for slice 4), "7. States".

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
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
