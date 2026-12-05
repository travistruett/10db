# 10db's GitHub reads are batched, conditional and paced by what is left of the rate limit

- **Date:** 2026-12-04

## Decision

- The pull request watch reads one GraphQL query per repository per round, for every followed pull
  request's state, mergeability, head, required checks and merge queue place. It keeps its 2-minute
  round for all of them, a pull request waiting on running checks included.
- A REST read that repeats is conditional (ETag, `If-None-Match`). `gh auth status` is asked only
  until it succeeds once, and again after a call is refused for auth.
- The daemon reads the account's limits (`gh api rate_limit`) after each round. Below a fifth of the
  REST or GraphQL limit left, background reads come up to five times less often; below a twentieth
  they stop until the reset. A `github_limit` status line says which and until when. No card is
  raised.
- Paced: the watch's rounds and the self-update's looks at main, its stage included. What a round
  does waits with it (retrying a merge, a stalled auto-merge, catch-ups, CI restarts and fixes), and
  so does an update check the builder asked for (Try Again, the Settings switch). Shipping's own calls
  and pushes don't ask the budget, and a poke (as after a ship) still reads at once.
- A stage that found no build to install is not run again for 5 minutes, so a build can be picked up
  that much later. This does not slow the watch's reaction to a merge or a failed check.

## Why

Every caller on the token shares one limit. For 8 open pull requests in two repositories the watch and
the update check made 840 `gh` calls an hour: 720 from three calls per pull request per round, and
120 from reading main's head and comparing it once a minute. They now make 151, of which 62 count
against the limit: 60 queries, one head read and one comparison; the rest are 304 answers and the
free limit read. These are calls counted against a fake `gh` with main unmoved, not a live
measurement.

While main is ahead with no newer finished build that has green CI (CI or the build still running, or
main red), the update also runs its stage: 4 `gh` commands, or 5 when a newer green commit has no
finished build, counted by running `install-app.sh --stage` against a fake `gh`. Once a minute that
was 240 to 300 an hour, so 1080 to 1140 in all; once in 5 minutes it is at most 48 to 60, so 199 to
211 in all, under a fifth. These count commands: one `gh` command may make more than one request.

Reading a waiting pull request less often than a changed one was turned down. In a shared query,
leaving one out saves nothing, and reading a repository whose pull requests all wait less often would
show a failed check or a merge later.

The limits are read with `gh api rate_limit` and not from each answer's headers: it costs nothing,
covers what every other caller spent, and needs no change to the calls that don't print headers.

The thresholds leave the account's other callers the last of the limit: 10db's own reads are small by
then, so slowing them mostly keeps 10db from being the one that runs it out.
