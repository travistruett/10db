# A failure card closes with its task, and a batch card with its batch

- **Date:** 2026-12-05
- **Amends:** `decisions/2026-10-30-cards-close-when-their-cause-is-gone.md` (who closes a failed-run card
  and which batch cards a batch's end closes)

## Decision

- **A failure card is found by its fold key, not its title.** The card of a task's failed run carries the fold
  key `failed:<taskId>`; `failedCardTaskId` (`inbox/failed-card.ts`) parses it. `resolveFinishedFailedCards`
  and `resolveRerunFailedCards` pick cards by it, so a failure card with its own title ("Nothing was built:
  ...") closes like any other.
- **A closed task settles it.** `resolveFinishedFailedCards` closes the card of a task that is done, as before,
  or cancelled (reason "The task was closed").
- **A batch's end closes every card that waits on the batch.** `resolveOverBatchCards` reads `branch_ready`
  and `batch_shipped` cards as well as `batch_over`: once the batch's pull request merged, or it was closed or
  abandoned, they close. A `batch_shipped` card of a failed batch stays open; a failed batch is not over.

## Why

Two cards stayed open in the live database after their cause was gone: a failure card whose task was closed
with `--release-dependents` ("Nothing was built:" is not a failed-run title), and a `branch_ready` card whose
batch was abandoned. Matching by title breaks on every new wording; the fold key is the card's identity.
