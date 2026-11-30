# A setting a pass needs is asked for in place, never granted implicitly

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md` (its refusal without Allow
  localhost becomes an ask for a pass)

## Decision

Spec: `docs/superpowers/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §7.1.

- A pass copy's app, and the copy setup, run with the project's Allow localhost (`sandboxLoopback`) and nothing
  more. No run gets loopback the project hasn't turned on.
- Where it is off, the pass stops at `needs_localhost` before the app step. On the start page, for a pass the
  builder started there: one plain line saying why the app needs it, the primary Turn On Allow Localhost and Start
  (the existing project patch, then the start goes on) and Cancel (Discard).
- A pass the builder didn't start at the start page (a follow-on pass) waits and leaves one Inbox item per project
  with the same line and the same one-click answer, which the daemon applies and continues.
- The builder never goes to Settings and never types a command for it.

## Why

The builder's ruling on the review's call: localhost reach for code agents wrote is a hard-limit question, so it
stays the builder's switch, and zero setup is kept by bringing the switch to the builder at the moment it matters
rather than by granting it silently. Unattended work skips what it can't do and leaves one Inbox item, as the
trust rule asks.

Turned down: an implicit grant for the copy's app (agent-written app code could reach local services without the
builder's word); sending the builder to Settings (a detour, and setup).
