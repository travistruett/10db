# Activity and rule stats read notices through a partial index

- **Date:** 2026-11-28
- **Amends:** `decisions/2026-11-17-every-card-has-a-tier.md` (its "No migration and no index" for Activity)

## Decision

- Migration 0127 adds `events_notice_idx`, a partial index on `events(type, seq) WHERE type = 'notice.posted'`. It
  is an index only, with no column or row changes.
- Two reads walk it newest first: the all-projects Activity page (`pageActivity` with no task or project) and the
  rule stats (`ruleStats`, Settings › Decisions › Rules), in both scopes. Each states the type through the shared
  literal term `isPostedNotice` (`packages/db/src/store/activity.ts`), `type = 'notice.posted'` written into the
  SQL. With the literal, SQLite matches the index when it prepares the statement. The index's WHERE in `schema.ts`
  is built from the same `EventType.NoticePosted`.
- Every read of notices by entity stays on `events_entity_idx`: a task's or project's Activity page,
  `noticesByKey` and `hasNoticeKey`. Each states the type as `isPostedNoticeByEntity`,
  `type = cast('notice.posted' as text)`. SQLite can't match that term to the index's WHERE, and it is still the
  third column of the entity index's seek. `getPostedNotice` reads by `seq` and keeps its bound value.
- Readers of every other type are unchanged. Their bound type is never `'notice.posted'`, so they can never use the
  partial index.

## Why

- **The two reads scanned the whole log.** On a copy of the live database the audit measured Activity's page at
  35 ms and rule stats at 25 ms. With a full `events(type, seq)` index they fell to 2 ms and 1 ms.
- **Partial, not full.** No table has planner statistics: 10db never runs ANALYZE. Without them, SQLite prices a
  seek on the type alone below the entity index for a read of two or more ids (`noticesByKey` below shows it). A
  full type index would draw readers of every type onto it. A partial index can be used only by a query whose
  WHERE implies `type = 'notice.posted'`. That leaves the other readers' plans alone, and EXPLAIN with their
  values bound confirms it.
- **A bound value is matched once bound.** The bundled SQLite (better-sqlite3 13.0.3, without
  `SQLITE_DBCONFIG_ENABLE_QPSG`) marks a statement for re-prepare when a bound variable is compared with the
  literal in a partial index's WHERE. When it plans again with the value bound, the index is usable. The measured
  cost of that re-prepare for other types is within noise: `listTurnActivity` with one session took 0.06 ms
  before and 0.07 ms after.
- **Why the by-entity reads use a cast.** Some reads kept a bare bound `eq` at first. Two of them moved onto the
  new index and got slower:
  - `noticesByKey` with 2 ids went from 0.10 to 9.26 ms, and with 50 ids from 0.64 to 9.77 ms.
  - A project with one notice went from 0.10 to 10.54 ms.

  On the new index, each of these walked every notice in the log instead of seeking its own entities. The cast
  keeps them on their old plans. A unary `+type` would also keep them off the index, but it drops the type column
  from the entity seek.

- **Measured.** The sandbox refused both the live database and the audit's replay scripts. The figures below come
  from a synthetic database instead: 250,000 events, 400 tasks in four projects (one archived), and no ANALYZE.
  Each is a median of 20 runs in ms, with "before" measured on the same database after the index was dropped.

  | Read                                     | 888 notices, before | 888 notices, after | 10,497 notices, before | 10,497 notices, after |
  | ---------------------------------------- | ------------------- | ------------------ | ---------------------- | --------------------- |
  | Activity, all projects                   | 3.06                | 0.63               | 0.85                   | 0.76                  |
  | Activity, middle page                    | 3.19                | 0.67               | 0.81                   | 0.73                  |
  | Activity, all projects, search, no match | 23.06               | 1.30               | 27.83                  | 18.91                 |
  | Rule stats, all projects                 | 20.56               | 0.91               | 24.58                  | 15.28                 |
  | Rule stats, one project                  | 24.17               | 0.62               | 21.31                  | 12.48                 |

  Rule stats over 10,497 notices stays above 5 ms. It reads every notice in the log and filters the 30-day window
  on `at`, so its cost grows with the log's notices. Bounding it to the window is a change to the query, not to
  the index.

- **Measured against the audit's figures.** The live database could not be read from the lane, so its own
  before and after are the audit's: 35 to 2 ms for Activity's page and 25 to 1 ms for rule stats, with a full
  `events(type, seq)` index. Two further runs tie the partial index to those figures. Each is a median of 20 runs
  of `pageActivity` and `ruleStats` in ms, on the same file with no index, the partial index, and the audit's
  full index.
  - A synthetic database sized to the audit's "before": 160,000 events and 600 notices that fold into 40 rows, so
    the page reads every notice in the log.

    | Read                     | No index | Partial index | Full index |
    | ------------------------ | -------- | ------------- | ---------- |
    | Activity, all projects   | 26.70    | 1.99          | 1.95       |
    | Rule stats, all projects | 24.72    | 0.48          | 0.44       |
    | Rule stats, one project  | 25.69    | 0.25          | 0.24       |

  - The partial index was never more than 0.4 ms slower than the full one in seven shapes, from 100,000 to 400,000 events and 500
    to 3,000 notices. The slowest read with it was a first page that folds 1,500 notices, 5.74 ms against 5.41 ms
    with the full index and 77.82 ms with none.

  Both reads cost what the log's notices cost, not what the log costs. A measurement on the live database itself is
  still owed; the audit's replay scripts make it.

- **Turned down:** the full `events(type, seq)` index the task first named; ANALYZE or `PRAGMA optimize`, which
  would change every plan in the database at once; and a unary `+type` for the by-entity reads.
