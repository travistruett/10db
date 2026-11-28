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

**Calls:** `readHostState`, `selectHost`, `removeHost`, `useRemoteHost`, `hostsAvailable`; task 3's
`add-host-modal.tsx`.

**State-table rows:** "This Mac, lanes running", "host, never connected", "host, connected: health stops",
"protocol versions differ" (which side is older; task 8 adds the rest), "Use This Mac", "Remove Host".

**What to build.**

- **The switcher.** A menu listing This Mac, each host (an unpaired one marked "Pair Again") and Add Host. In
  the rail's footer it shows only once a host is saved, as the selected Mac's name; in the icons-only rail, an
  icon with the name in its tooltip. Settings › Host always shows it, with Remove on each host behind a confirm.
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
This Mac reloads onto the main daemon's own data and the name is gone; with the stand-in closed, a load shows
the unreachable screen with Retry and Use This Mac.

**Screenshots** for the pull request, taken in the e2e's second window (a browser build has no hosts, so the
`screens` skill's Chrome can't show them; attach, don't assert): the switcher open, Add Host, unreachable, Settings ›
Host. The builder sees them after, not before (the index's call 6); keep the menu and the dialog easy to restyle.

**Spec:** "Builder's cut" row 4; "1. Decisions" (R1).
