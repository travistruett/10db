# The pull request watch reads again after its own slow work

- **Date:** 2026-12-04
- **Amends:** `decisions/2026-12-04-github-reads-are-batched-conditional-and-paced.md`

## Decision

- A round still reads a repository's pull requests in one query when it reaches the first of them.
- After the watch merges a pull request, runs a check again, downloads a job log or gives up a copy,
  the next pull request's turn queries again, for it and those of its repository not yet reached. So
  a round that does such work can make more than one query per repository.
- A read of the base's checks or of a cancelled job does not count as such work.

## Why

The shipper can push while that work runs, and the watch would then merge, rerun or start a fix from
a head that is gone.

A round with no such work costs what it did. Counting the base read would add a query to every round
while a pull request stays failing, for a call about as short as the query itself. Judging a read's
age by the clock was turned down: a short slow call can still span a push.
