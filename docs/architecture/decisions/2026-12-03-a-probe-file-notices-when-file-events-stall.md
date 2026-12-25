# A probe file notices when the system stops delivering file events

- **Date:** 2026-12-03
- **Amended by:** `decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`, when the card is raised

## Decision

- While the watcher watches any checkout, the daemon writes one small file every 30 seconds in a folder of its
  own (`<dataDir>/file-event-probe`, never in a checkout) and watches that folder with the same recursive watch.
  Two writes in a row whose event does not arrive within 15 seconds are a stall (`createFileEventProbe`,
  `watcher/file-event-probe.ts`). A wait that ran twice as long as set (the machine slept, the daemon was
  blocked) is not counted. With nothing watched, nothing is probed, so a quiet machine writes nothing and raises
  nothing.
- A stall raises one status card per project with a watched checkout, "Your Mac has stopped telling 10db about
  file changes" (`watcher/event-stall-card.ts`, fold key `file-events-stall:<project>`). It says that a write a
  lane makes outside its claims may be flagged late, that 10db looks again, and that restarting the Mac clears
  it, since the system's file-event service is not 10db's to restart. It has no escalation: nothing is asked.
- The first event after a stall, however late, closes the card and queues every file git reports changed in a
  watched checkout whose write time is no earlier than five seconds before the last event heard, so a write made
  during the stall is judged as a batch would judge it. A deletion has no write time and is left to the step's
  end, which reads git's changes whole. A daemon restart closes a card left open by the last run at its first
  event, and a card is closed when nothing is watched.

## Why

- On 2026-11-05 fseventsd sat near 100% CPU and the real-watch test saw no event for 15 seconds, twice. Whether
  the daemon's own recursive `fs.watch` was also blind then was never measured, and it shares the FSEvents path,
  so the watcher could have said nothing about writes it never heard.
- A probe in the daemon's folder proves the system path works without a write in a lane's copy, which would be
  a stray write itself. FSEvents is one daemon per machine, so one probe stands for every copy.
- Two misses in a row, not one, because a single late event is common under load and a false card would tell
  the builder to restart a healthy Mac.
- Turned down: probing inside each checkout (a stray write and a git status change), and polling git status
  on a timer in place of events (it costs a scan of every copy at every tick, the cost the watch exists to avoid).
- Not established: what drives fseventsd up. The suite's and lanes' many temporary repositories and worktrees
  are a guess; nothing here measures it.
