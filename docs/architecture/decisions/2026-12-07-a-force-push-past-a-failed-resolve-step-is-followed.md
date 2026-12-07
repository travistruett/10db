# A force-push past a failed resolve step is followed

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-04-a-lane-resolves-a-pull-requests-conflict-before-any-card.md` (where the
  branch goes once the head moves, and how often a failed step's card is raised)

## Decision

- **Where the branch goes.** When a failed resolve step is ended, a local branch that still holds 10db's
  unpushed merge, or is still at the step's head, goes back to the newest commit that head shares with the
  pull request's head now. That is the step's head unless a force-push left it behind. What the branch held
  stays under `refs/10db/<worktree level>/superseded/`. The catch-up then fast-forwards it as usual.
- **A force-push back.** There is still one resolve step per head. Ending a step forgets that its card was
  raised, so when the pull request returns to that step's head, the card is raised once more.

## Why

Putting the branch at the step's head after a force-push left it holding commits the pull request had
dropped, and the catch-up then asked the builder to push or drop commits only 10db's old step head held. A
force-push back to an ended step's head found that step, said nothing, and left the pull request conflicting
with no session and no card. Turned down: a second session for the same head, which would spend again on a
conflict that already beat one.
