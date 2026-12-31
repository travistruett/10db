# A start that waits for memory says why, looks every five seconds and can start anyway

- **Date:** 2026-12-31
- **Amends:** `decisions/2026-12-08-copy-apps-share-a-memory-budget-from-the-mac.md`, for what a wait looks at and when

## Decision

- **Memory is read afresh before a start is let in or refused**, not taken from the last 30 s sample.
- **While a start waits, memory is read again every 5 s.** The 30 s samples stay for everything else.
- **The wait says what is short.** The app setup checklist shows the admission rule's own sentence: Docker's free
  memory, what the start takes and what is kept free, or the budget when that is what is short.
- **The app setup checklist offers Start anyway**, as the other asks do, unless the Mac is critically short.
- **A review link's first start waits for memory** as its restarts do, and the Share window says why.
- **The floor stays.** Docker keeps `memoryFloorGb` free on top of what a start takes, for the builder's starts too.

## Why

An app setup sat for two minutes on "the apps running now use X of the Y GB 10db allows" with nothing running: Docker
was what was short, and the free memory had to be sampled on one 30 s timer and noticed on another.

Letting a builder's start use the floor was turned down. Docker's memory is a fixed part of the Mac's, shared with the
builder's own containers, and containers' swap is not in what Docker reports as used, so its free figure reads high.
The same day Docker ran out with a copy running and Linux killed the builder's own dev server.

## Cost if wrong

A read asks Docker about each running container, so a wait costs one small round of calls every 5 s. Start anyway can
make Docker run out; the sentence beside the button says so.
