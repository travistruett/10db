# Task 3: pair the laptop with a host by typing its name and the code

Read the index's Brief and Global Constraints first. Size: Core (it makes a credential). Goal task
`tsk_01a21a42-37aa-7176-bbc4-cc0d5902ffa6`. Builds on tasks 1 and 2. No Rust.

**Files:**

- New `apps/desktop/src/hosts/pair-host.ts`, `host-fetch.ts`, `add-host-modal.tsx`, `pair-again.tsx`.
- `apps/desktop/src/daemon/connection.ts` (a host's connection carries `fetch: watchedHostFetch(host)` and is
  checked once by `/events/head`, as `served/served-connection.ts` does); `src/main.tsx` (Pair Again in place of
  the app when the selected host is unpaired); `views/settings/devices-section.tsx` (an Add Host button, shown
  when `hostsAvailable()`; task 4 gives it its lasting home).
- `apps/desktop/e2e/tls-standin.ts`, `tauri-window.ts`, `inbox.spec.ts`, `AGENTS.md`.

**Implements**, exactly: `parseHostAddress`, `pairWithHost`, `hostPairingFailureText`, `watchedHostFetch`,
`HostUnpairedError`. **Calls:** `saveHost`, `forgetHostToken`, `readHostState`, `isLeavingHost`, `remoteHost`
(all quoted at the end of this card);
`createAnonymousDaemonClient`; `PairRequest`, `PairResponse`, `DevicePlatform.Macos` from `@10db/contracts`.

**State-table rows:** quoted at the end of this card: the four Add Host rows, the 401 and 4401 rows, pair again,
and the window's half of a launch with no item and of the Keychain refusing.

**Pairing.** Add Host has two fields: the host's name, and the code. The name field takes
`studio.tail1a2b.ts.net`, the same with `:4319`, or the pairing link pasted whole, which fills the code too.
Another port is refused in the form: "10db reaches another Mac on port 4319 only." It
sends `POST /devices/pair { code, label: 'Mac', platform: 'macos' }` to that address with no credential (the
daemon replaces the label with the tailnet's name for this Mac), then `saveHost` with `host.name` from the
answer, which reloads onto the host. A wrong, used or expired code is one 401 and one sentence; 429 says to wait
a minute; anything else says the host can't be reached and to check Tailscale on both Macs. A failure keeps the
form and saves nothing.

**After pairing.** The health poll already sends the connection's token, and the stream already opens by ticket
(`daemon/events.ts`): change neither, and check the stream's address never holds the token. `/health` answers a
revoked token with the short form, which never parses as connected, so the resolver's one `/events/head` call
(3 s) is what finds a revoked token at launch. `watchedHostFetch` handles one found later: `forgetHostToken`,
then reload. It does nothing while `isLeavingHost()`, as the phone's watcher stands down for `isForgetting()`
(`served/device-session.ts`), so Remove Host's own `DELETE /devices/me` is never read as a revoke. Pair Again
shows the host's name, the code field and Use This Mac, and on success deletes the old device with the old
token, as `served/pairing.ts` does.

**When the Keychain refused.** `main.tsx` reads `readHostState()` before it mounts the app. With
`keychainError` set, Pair Again shows instead: "macOS wouldn't give 10db its key for <name>", the Keychain's
words, Retry (reads the state again) and Use This Mac. It offers no code field first: the item may be fine once
the Keychain unlocks, and pairing again would leave a second device on the host.

**Tests.** No unit or component test. Extend the phone test in `inbox.spec.ts` (the pairing flow), before its
stand-in closes:

- `startTlsStandIn` takes `windowOrigin`: requests go on with `Origin: tauri://localhost`, and the answer's
  `Access-Control-Allow-Origin` comes back as the page's own origin. It stands in for the app's origin.
- `fakeTauriWindow` answers the host commands through functions the spec exposes (`exposeBinding`): the host
  list and the token live in the spec's Node process, survive a reload, and never enter the page's storage.
  `daemon_connection` answers the selected host.
- The second window is its own `chromium.launch` with `--host-resolver-rules=MAP mac.e2e.ts.net:4319
  127.0.0.1:<the laptop stand-in's port>`, so the address it types is `mac.e2e.ts.net` on 4319 while nothing
  binds 4319. Its context sets `ignoreHTTPSErrors`, as the phone's does, since TLS still checks the original name.
  If the rule doesn't remap the port, forward with `page.route('https://mac.e2e.ts.net:4319/**')` and
  `routeWebSocket` to the stand-in instead; never loosen the port rule.
- In that window: Add Host with a wrong code keeps the form and says why; the right code lands on the host's
  Inbox with the seeded card; Devices on the main page lists a macOS device.
- **Where requests go.** Record every request the second window makes. Before Add Host, none goes to
  `mac.e2e.ts.net`. After it, every API request and the stream go there and none to the main daemon's address.
- **Where the token is.** No request's URL holds `tdb_`, and neither does the page's `localStorage` or
  `sessionStorage`.
- Revoke on the main page brings up Pair Again in the second window.
- Raise the test's timeout for the added steps (`test.setTimeout`), measured, not guessed.

Say in `e2e/AGENTS.md` that the phone test now ends with a second window.

**Spec:** "5.1 Pairing", "5.3 Tickets", "5.4 Revoking", "1. Decisions" (R6, R8).

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// apps/desktop/src/hosts/pair-host.ts
/** "studio.tail1a2b.ts.net", the same with ":4319", or the pairing link pasted whole (its code comes along). Any other port is null. */
export function parseHostAddress(typed: string): { url: string; code: string | null } | null;
export function pairWithHost(input: { address: string; code: string }): Promise<HostRef>;
export function hostPairingFailureText(error: unknown, name: string): string;
// apps/desktop/src/hosts/host-fetch.ts
/** A 401 from a paired host means it removed this Mac: forget the token, then reload to Pair Again. Does nothing while isLeavingHost(). */
export function watchedHostFetch(host: HostRef): typeof fetch;
export class HostUnpairedError extends Error { readonly host: HostRef }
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
// apps/desktop/src/hosts/remote-host.ts
export function remoteHost(): HostRef | null; // set once per load by resolveConnection
export function useRemoteHost(): HostRef | null;
```

**State-table rows** (the window's host; `S` is the selected entry of `window-hosts.json`).

| State | Event | Outcome |
| --- | --- | --- |
| any | launch, `S` has no item (deleted, restored Mac) | no sidecar; `paired: false`; the window shows Pair Again and Use This Mac |
| any | the Keychain refuses `S`'s item (locked, denied) | `host_state` answers `keychainError` and `paired: false`; Pair Again shows the Keychain's words with Retry and Use This Mac; nothing is deleted |
| This Mac | Add Host: wrong, used or expired code (401) | the form stays, with the reason; nothing saved |
| This Mac | Add Host: 429 | "Too many tries. Wait a minute"; nothing saved |
| This Mac | Add Host: no answer | "Can't reach <name>. Check Tailscale on both Macs"; nothing saved |
| This Mac | Add Host pairs | item written, entry saved, sidecar stopped, entry selected, window reloads onto the host |
| host, connected | any request answers 401 | item deleted, reload, Pair Again; the entry and name stay |
| host, connected | the stream closes 4401 | the next request's 401 does the same |
| host | pair again with the same url | the new item replaces the old; Pair Again holds no old token to delete (the host revoked it, or the item is gone); re-pairing a paired host from Add Host leaves the old device listed (follow-up) |
