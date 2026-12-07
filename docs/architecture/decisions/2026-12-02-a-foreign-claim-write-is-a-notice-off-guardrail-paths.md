# A write inside another task's claim is a notice unless its path is sensitive or a guardrail

- **Date:** 2026-12-02
- **Amends:** `2026-12-01-a-foreign-claim-write-is-judged-against-the-lanes-running-when-it-was-written.md`

## Decision

- A write inside another task's claim that survives the writer and committed-content checks of the 2026-12-01
  decision is an Activity notice, not an Inbox card, when its path is neither sensitive nor a guardrail
  (`isSensitivePath`, `isGuardrailPath` in `watcher/strays.ts`). A sensitive or guardrail path keeps the builder's
  Guardrails card, single or bulk, as before.
- The notice names the lanes that wrote and the tasks holding the claim, is told once per path and checkout (one
  notice for several new paths at once), and carries the stray-write rule's decision with an undo that is final:
  10db changed nothing. Keys are `foreign-claim-write:<scope>:<path>` and `foreign-claim-write:<scope>:bulk`.
- A builder who set the stray-write rule to ask gets the cards again, as for a write outside every claim.
- Open single cards of this kind on an ordinary path are closed once at the daemon's start
  (`daemon/notice-sweep.ts`). A bulk card may hold a guardrail path and is left to its answer.

## Why

- 29 such cards reached the builder in one day on one project, and every one was answered Keep It. A card that
  only ever gets one answer asks nothing; what it protected, a lane overwriting a file another lane is still
  editing, is found by that lane's gate or merge.
- The same split already holds for a write outside every claim, so the two cases now agree: only a path that can
  change what runs, or read secrets, is the builder's.
- Turned down: attaching these notices to a folder cause card. That card does not exist yet; a later stage adds it
  and these notices become lines on it (`~/Agents/notes/10db/specs/2026-12-02-a-card-names-its-cause-design.md`).
