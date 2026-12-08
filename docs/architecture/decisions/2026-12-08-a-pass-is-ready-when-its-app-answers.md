# A pass is ready when its app answers, and says what blocks its pictures

- **Date:** 2026-12-08

## Decision

A pass's copy is `ready` once its app answers its first page route below 500. What lies after the app (the dev
login, the first page, the picture) is the pass's `verify`, which runs after `ready` and leaves the copy ready
whatever it finds:

- **A verdict on every exit.** `verify` writes an `AppVerdict` to the pass (`passes.copy_verdict`) at each exit,
  unless a newer check superseded it. A check that throws writes a `picture` verdict ("The check stopped: …"). A
  copy's verdict is null only while a check runs, so a ready copy with no verdict is "Checking pictures…".
- **Blocked pictures.** A verdict that failed after the app answered blocks the pass's pictures, which are
  skipped with the verdict's sentence, and the header says "Pictures blocked: <why>" with Try Again. Pages can
  still be edited. The next verdict that passes asks the skipped pictures again.
- **A sign-in failure no longer fails the start.** The app starting is the only step that fails a pass's copy
  (`blocksStart`); the setup session is no longer sent to fix a sign-in.
- **Start-up** checks every ready pass again, after its app starts again.
- **Try Again** on a ready copy checks again, or answers the memory ask the copy shows; it is refused (409) while
  a check runs.
- **A pass's app starts under the copy apps' memory budget.** A start that does not fit writes
  `passes.copy_wait` (`memory`, with the ask) and ends; the builder's answer comes back through Try Again.
  Cancel fails the copy at the app with "Not started: <sentence>". A copy waiting in the cut queue or for Allow
  Localhost writes its wait too.
- **Storage:** one migration adds `passes.copy_verdict`, `copy_phase_at` (when the copy entered its state, which
  the progress clock reads, so reopening the Workbench never restarts it) and `copy_wait`.
- **A failure in a copy counts toward the repair, once per check,** when the project's own folder check last
  passed, worded "In a copy: …". A passing check of the folder does not clear it; a passing check in a copy does.

This is the daemon's own work with no model, the same on every provider.

## Why

A pass whose app answered but whose dev login failed used to fail its start and send a setup session after a
login that only needed fixing. The builder could not edit a page at all, though the pages worked. Ready now means
what the builder needs to start: an app to edit, with the pictures' state said plainly beside it.

## Cost if wrong

A copy can be ready with a login that never works, which is said in the header. A project whose first page loads
slowly shows "Checking pictures…" for as long as that takes.
