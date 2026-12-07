# A failing teardown can be skipped, and a copy runs one teardown at a time

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-06-a-pull-request-batchs-worktree-is-a-separate-copy.md`

## Decision

The same for Claude and Codex lanes and every account kind.

- **Remove anyway.** The teardown card of a local, pull-request or pass copy offers it beside Retry, and only the
  builder answers it. The copy forgets the commit its teardown was pinned at (`skipTeardown`), so no later
  retirement or catch-up runs it, and is then retired as Retry would retire it, with the same protection of
  uncommitted and ignored files. What the command would have dropped stays.
- **One teardown at a time.** `runPinnedTeardown` runs under a lock per batch (`withTeardownLock`), whoever
  asks: a settled CI fix, the card, recovery or a pass.
- **A stop.** A pull-request copy with no teardown to run is removed even by a retirement that was stopped. A
  catch-up whose worktree stays puts its unpushed merge back in that worktree.
- **Names.** A catch-up that sets a retired copy live again gives it a new name when a live copy holds its old
  one. Its id stays, so the databases its commands make by id are the same ones.
- **QA starts no app** in a pull-request copy (`qaAppCommandFor`); it checks by reading.
- **Precedent candidates** of a run in a pull-request or pass copy are listed as a copy's (`batchInCopy`), as an
  approval saves them.

## Why

A pinned teardown that cannot succeed left Retry as the only exit, and the worktree it kept held the pull
request's branch, so catch-ups and CI fixes stopped. Reading the project's command again on Retry was turned
down: the pinned one is what made the copy's databases, and a later command may drop something else. The skip is
stored rather than passed along because a worktree kept for its files is retired again from another card.
Dropping what Remove anyway leaves behind is not attempted: only the failing command knows what that is, so a
later copy that takes the same name may meet it.
