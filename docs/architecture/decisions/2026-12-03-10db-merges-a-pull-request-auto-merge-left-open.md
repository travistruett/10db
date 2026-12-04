# 10db merges a pull request GitHub's auto-merge left open

- **Date:** 2026-12-03

## Decision

The pull request watch merges a shipped batch's pull request itself when GitHub's auto-merge has left it open
(`apps/daemon/src/delivery/stalled-auto-merge.ts`). It does so only for a root batch that lands itself, whose
open pull request GitHub reports with auto-merge on (`PullRequestStatus.autoMergeOn`; null when unread, and
never read as on), merge state CLEAN, mergeable, checks passing and every required check passing, outside the
merge queue and not a draft. Once `STALLED_AUTO_MERGE_MS` (ten minutes, `stalledAutoMergeMs` on the watch) has
passed since the last check finished (`checksFinishedAt`; the first read that found it ready when no check
gives a time), it squash-merges it with `Gh.prMerge` and leaves an info `auto-merge-stalled` notice on the
batch saying 10db merged it because auto-merge had not.

It never merges a pull request whose auto-merge a person turned off (or the guardrail hold left off), one that
is not CLEAN, or one with a required check pending, cancelled or failing. A refusal from GitHub is a warning
notice whose record is the head, and the rule does not ask again for that head.

## Why

On 2026-11-04 GitHub's auto-merge did not merge two 10db pull requests, #507 and #519, whose required checks
had all passed and whose merge state was CLEAN; both waited until a person merged them by hand, about 30 and 50
minutes later. Auto-merge on is the builder's standing word that the pull request may merge once green, so
merging it when GitHub fails to keeps that word without a new permission. The conditions are GitHub's own for
auto-merge, read by 10db, so the rule merges nothing auto-merge would not have. Ten minutes leaves GitHub time
to act first. Merging on the first read that looks ready was turned down: it would race GitHub's own merge for no
gain.
