# Copy apps share a memory budget taken from the Mac

- **Date:** 2026-12-08
- **Amended by:** `decisions/2026-12-31-a-start-that-waits-for-memory-says-why-and-can-start-anyway.md`, what a wait looks at and when

## Decision

The apps the runtime runs for task, scratch and onboarding copies share one memory budget:

- **The budget** is half the Mac's memory, less 1 GB for each other lane, gate or ship check that runs (the run a
  hold is for is not counted).
- **A copy's cost** is its peak over the first two minutes of a start, its processes and its containers kept
  apart, cold (first start) and warm (from stopped containers), per project (`app-cost:<projectId>`). Before one
  is measured an app served alone is expected to take 1 GB and one with a compose file 2.5 GB.
- **A start is admitted** when the apps in use plus its expected need fit the budget, macOS pressure is not
  critical (a warning is only said) and the container engine keeps `memoryFloorGb` free, by the same check the
  lane memory hold makes. Otherwise a builder is asked, on the task card or in Settings' Test in a Copy: stop the
  idlest, stop one named app, wait, start anyway, or cancel. Unattended work never asks: it stops idle apps that
  may be stopped, least recently seen first, when that is enough, and else skips with a sentence.
- **A wait** has no deadline and looks again whenever an app stops, a lease ends or the meter samples.
- **An app no one looked at for 15 minutes stops**, its containers parked under the owner they started under. A
  notice, not a card, says so. It is never stopped while a lease holds it, a Preview window shows it (the shell
  reports open windows every minute) or a lane, gate or ship check of its batch runs. One opened in the browser
  stops only for the budget.
- **A standing lane copy's containers are never parked** by an idle or budget stop, which ends the app's processes
  only: its batch may start a lane in it at any moment and nothing wakes the containers for it. Only a copy the
  runtime made is parked. Where no process ledger is open, the app's processes read as 0 bytes.
- **Outside the budget:** copy setup's own check and a gate's own `compose up`.

This is the daemon's own work with no model, the same on a Claude plan, through Bedrock or an API key, and on a
ChatGPT/Codex plan.

## Why

A cold Ampsio copy is about 2 GB with its database clone. Three of them on a 16 GB Mac, with lanes running,
swapped the machine. Half the Mac leaves the builder's own apps their room; the lane reserve keeps a start from
taking what a running lane needs.

## Cost if wrong

The first estimate is a default, so the ask says "about". A budget that is too tight asks more than it should: the
builder answers Start anyway. A budget too loose is what the engine floor and critical pressure still catch.
