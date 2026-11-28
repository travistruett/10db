# Task 4: a host switcher shows which Mac the window is a window onto

Read the index's Brief and Global Constraints first. Size: Feature. Goal task
`tsk_01a21a42-37ac-7799-a195-0c88a851d323`. Builds on task 3. No Rust. One implementer, end to end.

**Files:**

- New `apps/desktop/src/hosts/host-switcher.tsx`, `host-unreachable.tsx`; `apps/desktop/src/shell/rail.tsx` (the
  footer, above Settings); `shell/reconnecting-indicator.tsx`; `shell/version-mismatch.tsx`;
  `daemon/provider.tsx`; `src/main.tsx`.
- `views/settings/`: a **Host** section under Connections (`sections.ts`, a new `host-section.tsx`), which takes
  over task 3's Add Host button; `views/settings/connection-status.tsx`; the `AGENTS.md` of `shell` and
  `settings`.

**Calls:** `readHostState`, `selectHost`, `removeHost`, `useRemoteHost`, `hostsAvailable` (quoted at the end of
this card); task 3's `add-host-modal.tsx`.

**State-table rows:** quoted at the end of this card. For "protocol versions differ" this task says which side
is older; task 8 adds the rest.

**What to build.**

- **The switcher.** A menu listing This Mac, each host (an unpaired one marked "Pair Again") and Add Host. In
  the rail's footer it shows only once a host is saved, as the selected Mac's name; in the icons-only rail, an
  icon with the name in its tooltip. Settings › Host always shows it, with Remove on each host behind a confirm. Removing the selected host tells
  the host first (`DELETE /devices/me`, best effort). Removing another sends nothing, since the window holds no
  token for it, and its confirm says: "<name> will still list this Mac. Revoke it in Devices there."
  In a browser build neither appears.
- **Leaving This Mac with work running.** The confirm says how many tasks are running here and that they stop.
  The count is the one the tray gets.
- **Unreachable.** `DaemonProvider` takes an optional `connectingScreen`; for a host, `main.tsx` passes
  `HostUnreachable`: "<name> is unreachable", for how long, the last error behind Details, Retry (an attempt
  now) and Use This Mac. It shows from the first failed attempt, never "Starting 10db…", and never the app.
- **Reconnecting.** With a host, the indicator names it and offers Use This Mac.
- **Which side is older.** The `mismatch` status carries the daemon's version (as today) and `host`. Higher on
  the daemon: "This app is older than <name>'s 10db." Lower: "<name>'s 10db is older than this app; it updates
  itself from main." On This Mac the words stay as they are.
- `connection-status.tsx` names the Mac it is connected to.
- Stored selections (`shell/selected-project.ts` and its like) are per window, not per host. Check that an id the
  host doesn't know falls back as a removed project does; fix only what shows a blank page.

**Tests.** No unit or component test. Extend task 3's second window: the rail names the host; the switcher's
This Mac reloads onto the main daemon's own data, the name is gone, and from then on no request goes to
`mac.e2e.ts.net` (task 3's record of requests); with the stand-in closed, a load shows
the unreachable screen with Retry and Use This Mac.

**Screenshots** for the pull request, taken in the e2e's second window (a browser build has no hosts, so the
`screens` skill's Chrome can't show them; attach, don't assert): the switcher open, Add Host, unreachable, Settings ›
Host. They reach the builder in the morning, after the build (the index's call 6, the coordinator's); keep the menu
and the dialog easy to restyle.

**Spec:** "Builder's cut" row 4; "1. Decisions" (R1).

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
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
```

**State-table rows** (the window's host; `S` is the selected entry of `window-hosts.json`).

| State | Event | Outcome |
| --- | --- | --- |
| This Mac, lanes running | select a host or Add Host | a confirm names how many tasks stop on this Mac; yes stops the sidecar as Quit does |
| host, never connected | no health answer | "<name> is unreachable", how long, Retry, Use This Mac; never the app |
| host, connected | health stops | Reconnecting with the host's name and Use This Mac; the views stay |
| host | protocol versions differ | the mismatch screen: which side is older, the host's commit, how to update, Use This Mac |
| host | Use This Mac or select This Mac | `S` null, sidecar starts, reload |
| host | Remove Host, the selected one | `isLeavingHost()` first, so the 401 watcher stands down; best-effort `DELETE /devices/me`; item and entry deleted; This Mac; reload |
| any | Remove Host, one not selected | item and entry deleted; no request is sent; the confirm says to revoke this Mac on that host's Devices page |
