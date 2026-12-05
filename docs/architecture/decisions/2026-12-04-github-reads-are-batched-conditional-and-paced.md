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
  raised. Shipping, merges and pushes are never held, and a poke (as after a ship) still reads at
  once.

## Why

Every caller on the token shares one limit. For 8 open pull requests in two repositories the watch and
the update check made 840 `gh` calls an hour: 720 from three calls per pull request per round, and
120 from reading main's head and comparing it once a minute. They now make 151, of which 62 count
against the limit: 60 queries, one head read and one comparison; the rest are 304 answers and the
free limit read. These are calls counted against a fake `gh` with main unmoved, not a live
measurement.

Reading a waiting pull request less often than a changed one was turned down. In a shared query,
leaving one out saves nothing, and reading a repository whose pull requests all wait less often would
show a failed check or a merge later.

The limits are read with `gh api rate_limit` and not from each answer's headers: it costs nothing,
covers what every other caller spent, and needs no change to the calls that don't print headers.

The thresholds leave the account's other callers the last of the limit: 10db's own reads are small by
then, so slowing them mostly keeps 10db from being the one that runs it out.
