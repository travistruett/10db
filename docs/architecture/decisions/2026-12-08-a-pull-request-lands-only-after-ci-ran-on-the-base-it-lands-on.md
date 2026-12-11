# A pull request lands only after CI ran on the base it lands on

- **Date:** 2026-12-08
- **Amends:** decisions/2026-11-02-main-has-no-merge-queue.md and
  decisions/2026-11-01-a-conflicting-pull-request-gets-its-base-merged-in.md

## Decision

Where a base branch requires branches to be up to date (a ruleset's `strict_required_status_checks_policy`
or classic protection's `strict`), 10db keeps one of its own pull requests per base moving: it asks GitHub
to merge the base into that pull request's branch (`PUT pulls/{n}/update-branch` with `expected_head_sha`),
CI runs on exactly what will land, and auto-merge lands it. The next pull request is moved only after that
one has landed, left the line, or been skipped.

- **It plays the queue's part, where there is no queue.** `decisions/2026-11-02-main-has-no-merge-queue.md`
  keeps its choice (no GitHub merge queue on a user-owned repository); the landing line is what stops two
  pull requests that were each green alone from breaking the base together. A base that does have a merge
  queue is left to it: the line does nothing there.
- **Update branch, narrowly.** `decisions/2026-11-01-a-conflicting-pull-request-gets-its-base-merged-in.md`
  turned GitHub's update-branch API down for a conflicting pull request, because it makes a merge commit
  nobody checked. Under a strict base CI checks that commit before GitHub will merge it, so the line uses
  update-branch for a pull request that is only behind. A pull request that conflicts keeps the catch-up.
- **Merge, never rebase.** A rebase rewrites the head and breaks kept worktrees, never-force pushes and CI
  fixes (`decisions/2026-10-27-worktree-never-rebased.md`).
- **No local gate before an update.** CI is the gate; GitHub will not merge an up-to-date head without it. A
  merge that leaves generated files or migration numbers out of step goes red in CI and takes the CI-fix path.
- **No switch in 10db, and no nightly nag.** The line acts only where GitHub would otherwise stall a pull
  request for ever; the repository's rule is the switch and belongs to its owner. 10db never writes a
  repository setting. A project whose base has no such rule gets one line in its settings saying how to turn
  it on, not a night-report line.
- **Bounds, so nothing jams behind one pull request.** One update request per base per round and one
  outstanding per base; an update that leaves the head unchanged for 15 minutes is asked once more, then
  skipped. A head in flight (up to date, checks pending or passed) leaves the line after an hour. A pull
  request that is stuck (a review pending, a draft, held for the builder, a required check that never
  reported, a CI fix or conflict session running, or a local branch that holds commits GitHub lacks) is never
  updated and holds nothing.
- **General.** Any repository, base, merge method and CI provider; only the root pull requests 10db opened,
  never a person's or another bot's; the base's behind count is read in the pull request watch's own query,
  so no call is added per pull request. Where a base's rules can't be read, a pull request that GitHub itself
  reports as behind is taken as proof the base is strict.
- **Throughput cost.** Landings on a strict base become serial, about one CI run per pull request: a night of
  15 to 20 pull requests takes hours. The board says "waiting its turn" instead of a red "behind".

## How each wait ends

A pull request is **held for its turn** when its base is stored as requiring up-to-date branches, it reads
behind, and the line has not skipped it at this head (an update refused, conflicting, with nothing to merge or
that didn't take, or a local branch that is not free). GitHub may leave the behind count unsaid for up to 30
reads in a row, about an hour, before that stops counting as held.

- **Wait on a red base:** an hour, then the base gets a fix of its own, or the failure counts as the pull
  request's. Once the base has recovered and the pull request waits to run on it, the hour does not run while it
  is held for its turn.
- **Wait on another pull request's CI fix:** three hours. The time does not run while that fix has merged and the
  pull request is held for its turn.
- **A skipped pull request** gets both bounds back, counted from when each wait began, so one already past its
  bound ends at the next round.
- **A stored protection** that can no longer be read becomes unknown after 24 failed reads in a row, counted at
  most once an hour. A definite read starts the count over; GitHub being unreachable counts for nothing.

## Why

Pull requests that each passed CI alone broke `main` together (#414 and #422 on 2026-11-01, an Ampsio
duplicate registry entry since). The only complete fix is that CI runs on the base a pull request will land
on. GitHub offers that as "Require branches to be up to date", but under it a behind pull request waits
until someone clicks Update branch, and a green behind one sat for ever, which is why it was never turned on.
The line is the missing mover. The queue was the alternative; it is not available on a user-owned
repository. A local gate before each update was turned down: 18 to 49 minutes per update for 10db, serial.
