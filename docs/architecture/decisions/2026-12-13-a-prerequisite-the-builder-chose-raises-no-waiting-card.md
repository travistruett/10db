# A prerequisite the builder chose raises no waiting card

- **Date:** 2026-12-13
- **Amends:** `2026-12-06-a-lanes-prerequisite-is-filed-whatever-its-kinds.md` and
  `2026-12-11-a-chain-of-prerequisites-asks-the-builder-once.md` (what answering a question's prerequisite option does)

## Decision

When the builder's answer picks the option that files a prerequisite, 10db files or reuses the task, makes the asking
task depend on it and raises no `waits-on` status card. The task and the Factory show the wait. A prerequisite a run
declares itself with `wait_on_prerequisite` still raises its card
(`2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`), and a prerequisite that
failed, was cancelled or closed unmerged still gets its ended-prerequisite card.

## Why

The status card exists to say what a run waits for when nobody asked. On Ampsio, answering File It as a Task closed
the question and at once raised a card saying "you chose" and "It starts again by itself": a second thing to read and
dismiss that told the builder only what they had just done.
