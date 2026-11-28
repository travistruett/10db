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
`HostUnpairedError`. **Calls:** `saveHost`, `forgetHostToken`, `readHostState`, `remoteHost`;
`createAnonymousDaemonClient`; `PairRequest`, `PairResponse`, `DevicePlatform.Macos` from `@10db/contracts`.

**State-table rows:** the four "Add Host" rows, "any request answers 401", "the stream closes 4401", "pair again
with the same url", and the window's half of "launch, `S` has no item".

**Pairing.** Add Host has two fields: the host's name, and the code. The name field takes
`studio.tail1a2b.ts.net`, the same with `:port`, or the pairing link pasted whole, which fills the code too. It
sends `POST /devices/pair { code, label: 'Mac', platform: 'macos' }` to that address with no credential (the
daemon replaces the label with the tailnet's name for this Mac), then `saveHost` with `host.name` from the
answer, which reloads onto the host. A wrong, used or expired code is one 401 and one sentence; 429 says to wait
a minute; anything else says the host can't be reached and to check Tailscale on both Macs. A failure keeps the
form and saves nothing.

**After pairing.** The health poll already sends the connection's token, and the stream already opens by ticket
(`daemon/events.ts`): change neither, and check the stream's address never holds the token. `/health` answers a
revoked token with the short form, which never parses as connected, so the resolver's one `/events/head` call
(3 s) is what finds a revoked token at launch. `watchedHostFetch` handles one found later: `forgetHostToken`,
then reload. Pair Again shows the host's name, the code field and Use This Mac, and on success deletes the old
device with the old token, as `served/pairing.ts` does.

**Tests.** No unit or component test. Extend the phone test in `inbox.spec.ts` (the pairing flow), before its
stand-in closes:

- `startTlsStandIn` takes `windowOrigin`: requests go on with `Origin: tauri://localhost`, and the answer's
  `Access-Control-Allow-Origin` comes back as the page's own origin. It stands in for the app's origin.
- `fakeTauriWindow` answers the host commands from a store kept in the page's `sessionStorage`, so a reload
  keeps it; `daemon_connection` answers the selected host.
- A second Chromium context opens the Vite UI with that stand-in: Add Host with a wrong code keeps the form and
  says why; the right code lands on the host's Inbox with the seeded card; Devices on the main page lists a
  macOS device; no request's URL holds `tdb_`; Revoke on the main page brings up Pair Again in the second window.

Say in `e2e/AGENTS.md` that the phone test now ends with a second window.

**Spec:** "5.1 Pairing", "5.3 Tickets", "5.4 Revoking", "1. Decisions" (R6, R8).
