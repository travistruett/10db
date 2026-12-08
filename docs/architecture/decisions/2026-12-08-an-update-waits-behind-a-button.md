# An update waits behind a button; installing by itself is a choice, off by default

- **Date:** 2026-12-08
- **Amends:** decisions/2026-11-03-app-follows-main-by-itself.md (the switch is on by default; with it off nothing
  is looked at or staged; turning it off kills a stage and forgets the staged build; the Factory view's note; the
  status is not polled with the switch off), decisions/2026-11-28-a-window-onto-another-mac-updates-by-hand.md (the
  mismatch screen's words about a Mac that updates by itself)

## Decision

- **The switch** (`app_settings` `self_update.enabled`, "Update 10db by itself") now says who starts an install.
  It is off unless the builder turns it on. Migration 0176 stores `true` for a database already in use that holds
  no choice, so an install that updated by itself keeps doing so.
- **Off:** 10db still checks main and stages its newest finished build. It holds nothing, drains nothing and never
  quits. The window's top right corner shows **Update** on every view. A staged build older than main's head is
  looked at again at most every 5 minutes.
- **Update** (and Install Now) is the same request as before: the drain, install and relaunch are unchanged, and
  the request skips the wait limit and the install window. The control then says what the update waits for. The
  request is kept in memory, so a daemon that restarts first waits to be asked again.
- **On:** as before, with its wait limit and windows. Turning the switch off ends a drain and forgets a request;
  the staged build stays and waits for Update. An install already started goes on.
- **After a relaunch from an update**, manual or automatic, the app says "Updated to <commit>" until the builder
  dismisses it (`self_update.updated_to`).
- **A failed install** leaves the running app, and the button comes back in red with the reason. Pressing it, or
  Try Again on the card, tries that head again.
- The startup and version mismatch screens have no usable daemon client, so they show no button.
- Nothing here depends on an account or provider.

## Why

On 2026-11-05 the builder saw 10db restart while they worked and could not tell whether it was crashing: self-update
had installed two builds, each about 7 minutes after a merge. They asked for what Chrome does, a button that says an
update is ready, with installing by itself kept as a choice for unattended runs and off by default.

Turned down: flipping the default alone (it would have switched off an install that relied on it); a separate
Cancel for a requested update (nothing asked for it, and the drain is already bounded); a second note in the
Factory view beside the button (two controls for one update).
