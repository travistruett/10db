# Lane calls per task, before and after chained commands

## Brief for the builder

- **What is measured.** How many model responses a judged lane makes per task and per session, and how
  many of its Bash calls chain commands with `&&`. Each response resends the whole context, so fewer
  calls per task cut cost as much as a shorter start does. A judged lane is a sandboxed Claude lane whose
  brief names its judge (Claude Code's auto mode or 10db's judge); since this change its brief lets it
  chain plain commands with `&&` and asks for independent reads in the same turn.
- **Before and after.** A session counts as after when its brief holds the chain sentence, so one run over
  the last 14 days gives both sides.
- **The result, counted 2026-11-30.** Per task, the median fell from 75 responses to 31 and the mean from
  109.6 to 67.0. Bash calls per task fell from 59.6 to 37.7, and the share of them that chain with `&&`
  rose from 4% to 27%. For implement sessions alone the median fell from 21 to 13.5.
- **How far to trust it.** The before side is 185 tasks and the after side is 9 (31 sessions), all from
  the first day on the new brief, so the direction is clear and the size is not. The after tasks are also
  not the same kind of work as the before ones: a task that needs many sessions is still running and so
  is undercounted. Rerun it after a week of lanes for a firmer number.
- **How to rerun it.** From your own session, not a lane (a lane's sandbox can't read
  `~/.claude/projects`):

  ```sh
  pnpm --filter @10db/daemon measure:lane-calls --write
  ```

  It replaces the tables between the markers below, not the result line above. `--days <n>` changes the
  window.

- **What it doesn't cover.** Codex lanes keep their transcripts elsewhere, and an unsandboxed lane's brief
  doesn't name its judge, so neither is counted. Tasks before and after are not matched one to one; the
  medians compare like roles over a window.
- **Needed from you.** Nothing.

## How the numbers are made

`apps/daemon/scripts/lane-calls.ts` reads each lane transcript under `~/.claude/projects` (a lane's
worktree is under `~/.10db/worktrees`, so its project folder's name holds `10db-worktrees`). It keeps a
transcript when its first user prompt is a lane brief whose limits line names a judge, and takes the role
from the brief's "Your step" line. A response is a distinct assistant message id, as the lane-context
script counts them. Per task sums a task's judged sessions in a period (one project folder is one task's
worktree); per role counts each session alone.

<!-- lane-calls:begin -->

Counted 2026-11-30 over the last 14 days of judged lane transcripts.

Per task (its judged sessions in the period summed):

| Period | Tasks | Sessions | Median responses | Mean responses | Bash calls | Bash chained with `&&` |
| ------ | ----: | -------: | ---------------: | -------------: | ---------: | ---------------------: |
| before |   185 |      768 |             75.0 |          109.6 |       59.6 |                     4% |
| after  |     9 |       31 |             31.0 |           67.0 |       37.7 |                    27% |

Per session, by role:

| Role, period        | Tasks | Sessions | Median responses | Mean responses | Bash calls | Bash chained with `&&` |
| ------------------- | ----: | -------: | ---------------: | -------------: | ---------: | ---------------------: |
| implement, before   |   185 |      389 |             21.0 |           34.2 |       21.8 |                     6% |
| implement, after    |     7 |       14 |             13.5 |           27.2 |       17.1 |                    25% |
| plan, before        |    67 |       99 |             28.0 |           35.1 |       10.0 |                     0% |
| plan, after         |     5 |        9 |              4.0 |           14.8 |        4.3 |                    38% |
| plan_review, before |    12 |       18 |              6.5 |            7.6 |        1.2 |                     0% |
| plan_review, after  |     0 |        0 |              0.0 |            0.0 |        0.0 |                      - |
| qa, before          |     1 |        3 |             10.0 |           20.0 |        7.0 |                     0% |
| qa, after           |     0 |        0 |              0.0 |            0.0 |        0.0 |                      - |
| review, before      |   172 |      259 |             11.0 |           12.8 |        5.8 |                     0% |
| review, after       |     5 |        8 |             11.0 |           11.1 |        7.6 |                    30% |

<!-- lane-calls:end -->
