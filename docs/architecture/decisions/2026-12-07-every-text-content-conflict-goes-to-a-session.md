# Every text content conflict of a base merge goes to a session, whatever the file's size

- **Date:** 2026-12-07
- **Amends:** `2026-11-01-a-session-resolves-the-conflicts-of-the-base-merge.md` (its list of what stays the
  builder's) and `2026-12-01-a-base-no-merge-step-can-settle-stops-the-run-once-with-a-card.md` (its "a binary or
  oversized file")

## Decision

Built. With `resolve.leaveMarkers`, a conflict in a text file's content is laid out as git's markers (`resolveFile`):

- A file is binary as git judges it: a NUL byte in the first 8000 of any side or of the ancestor. Characters such as
  U+FFFD, and bytes that aren't UTF-8, don't make it binary.
- 10db reads a merged file of up to 32 MiB (`MARKABLE_BYTES`). Saved work put back over a file on disk keeps its own,
  smaller limit.
- A mode change beside an edit, both sides adding a file, a merged JSON file that doesn't parse, and text that looks
  like a stray marker line (a heading underlined with seven `=`) are the session's too.
- What stays out: a binary file; a file one side deleted and the other changed; `pnpm-lock.yaml` and a drizzle journal
  outside a generated directory, which a tool writes; and what no marker can show, namely a symlink or submodule, a
  rename the sides made differently, a file over 32 MiB, and a file whose own lines already open and close a conflict
  (10db could not tell when it is resolved).
- A run stopped as `base_not_merged`, and a lane's `merge_base` answer, name each such file with which of these it is
  (`BaseHeld.unmarkable`, `heldFiles`).
- Nothing is provider-specific: the merge is 10db's own git, before any session of either kind.

## Why

A batch's run failed `base_not_merged` on a one-hunk conflict in `apps/daemon/src/git/git.ts`, which the coordinator
resolved by hand in two minutes. The file read as "not text" because the check for it rejected U+FFFD, a character the
check itself spells. The 1 MB limit would also have kept out a long source file, since it measured the merged blob,
which can hold a hunk three times over.
