# A failed card that tasks wait on takes no Later

- **Date:** 2026-12-13
- **Amends:** `decisions/2026-12-05-a-prerequisite-that-ended-puts-what-waits-on-one-card.md`

## Decision

While a failed task's card holds up other tasks, it does not offer Later.

- **The answer is held back, not removed** (`apps/daemon/src/inbox/failed-card-choices.ts`). The card keeps
  Later in `detail.heldLater` and offers it again when the last waiting task stops waiting. A failed card with
  nobody waiting keeps its Later.
- **The card says what being left does:** nothing runs until it is answered, the waiting tasks stay paused and
  the failed task's work stays in its drawer.
- **A stale Later is refused** before anything acts, read from the store: a screen loaded before the wait began
  still offers it. The card stays open and nothing is redelivered, retried, dropped or cancelled.
- **A stored card that still offers Later** is settled on the next stall sweep.
- A task that starts waiting after Later closed the card is a new blocker, and gets a card of its own.

## Why

Later closed the card without fixing the failure, so the next sweep found a failed prerequisite with waiting
tasks and no open card, and raised a second card and a second notification for the same decision. Turned down:
muting or delaying the second card (a real new blocker must still notify), and hiding the card on screen (a
live decision stays visible).
