# A broken shared folder or a crashing gate is one card per project

- **Date:** 2026-12-02
- **Amends:** `docs/superpowers/specs/2026-12-02-a-card-names-its-cause-design.md` §3 (the Folder and Gate crash rows are built)

## Decision

A project has at most one open folder cause card (fold key `cause:folder:<projectId>`) and one gate-crash card
(`cause:gate-infra:<projectId>`), both the builder's under "your hands" (`inbox/project-cause.ts`).

- **Folder opens** when a gate hold on others' files (or on the project's fix task) has stood 15 minutes, when
  the third write inside another task's claim lands within an hour, or when a `workspace` proposal arrives. The
  runner's `holdGate` and the shipper's hold sites call `HeldCauses.holdStarted`: a cause already open takes the
  hold at once, otherwise a 15-minute timer on the injected clock opens it with the hold on it, then touches it
  every 15 minutes while the hold stands. The timer lives in the runner's process, so a restart starts the 15
  minutes over (recovery re-runs `holdGate`, which re-arms it).
- **Gate crash opens** at once on the timed rerun of an infrastructure line (the blame table already needs a
  second run with the same line within the hour), from the runner and from ship.
- **Titles** count only held tasks (`gate-held:` lines): "<name>'s shared folder is holding N tasks"; claim
  writes and workspace asks are listed beside them and counted apart. A `workspace` proposal never becomes a task
  or a card: `propose` attaches it as `workspace-ask:<proposalId>` with the lane's reason, marks the proposal
  accepted and answers with a note.
- **Closes**: the folder after an hour with no hold, claim write or ask and no workspace ask standing on it, or
  when the project's workspace setting changes (`patchProject`); the gate-crash card once two gates of the
  project have passed since it opened (`cause-sweep.ts`, a minute sweep on the injected clock). A builder's
  answer closes either. `closeCause` records `cause_closed.<key>` in the app settings; a cause that opens
  within 24 hours of it carries `detail.noPush`, which `shouldNotifyOpened` reads, so the desktop and the phone
  skip it.
- **First button** is the recommended answer. Run Gate Again ends every held gate wait of the project
  (`Runner.releaseHeldGates`; a cancel or stop still wins over a release). Open Settings › Workspace has no
  daemon action: the card's `detail.opens` links General, which holds the workspace settings, and the desktop
  navigates there once the answer lands.

## Why

In Ampsio's shared folder one broken folder raised about 50 of 87 cards in a day. The card per task asked the
builder the same question a task at a time. Holding the cause on one card and listing what it holds up answers it
once.

Turned down: a registry plus sweep that opens the folder cause (more state to recover than a timer that the
hold's own `finally` disarms); a Settings "Workspace" section (the settings live in General); letting a stuck
workspace ask hold the card open past the builder's answer (every answer closes; a fault that persists reopens it
unpushed). Left out, filed as follow-ups: a run whose prerequisite only the workspace setting can satisfy waiting
on the folder cause; Run Gate Again for ship-gate holds (they rerun every 15 minutes meanwhile); waits-on status
cards attaching to a failed run's cause.
