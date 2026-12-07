# Lane calls per task, before and after chained commands

## Brief for the builder

- **What is measured.** How many model responses a judged lane makes per task and per session, and how
  many of its Bash calls chain commands with `&&`. Each response resends the whole context, so fewer
  calls per task cut cost as much as a shorter start does. A judged lane is a sandboxed Claude lane whose
  brief names its judge (Claude Code's auto mode or 10db's judge); since this change its brief lets it
  chain plain commands with `&&` and asks for independent reads in the same turn.
- **Before and after.** A session counts as after when its brief holds the chain sentence, so one run
  gives both sides.
- **Comparable tasks.** A task counts when all its sessions ran on one of the two briefs, none ran in the
  last 24 hours, it started inside the window, and tasks on the other brief ran the same steps (say
  implement and review). Each set of steps has its own before and after rows.
- **First count, 2026-11-30: not over comparable tasks.** Per task, the median fell from 75 responses to
  31, and the share of Bash calls chained with `&&` rose from 4% to 27%. Read it as a direction only: it
  added up every task that shared a lane's copy of the repository, counted unfinished tasks, and had 9
  after against 185 before, all from the first day.
- **Not counted yet.** No count over comparable tasks exists until the command below runs. It has to run
  from your own session, because a lane's sandbox can't read `~/.claude/projects`:

  ```sh
  pnpm --filter @10db/daemon measure:lane-calls --write
  ```

  It replaces everything between the markers below. The window is 30 days (`--days <n>`), and it must
  reach tasks from before 2026-11-30. Claude Code deletes old transcripts, so run it before late December
  2026 or the before side is gone.

- **What it doesn't cover.** Codex lanes keep their transcripts elsewhere, and an unsandboxed lane's brief
  doesn't name its judge, so neither is counted, nor are a task's Codex steps. The same steps don't mean
  the same size of work, and other changes to lanes in the same weeks move the numbers too.
- **Needed from you.** That one run.

## How the numbers are made

`apps/daemon/scripts/lane-calls.ts` reads each lane transcript under `~/.claude/projects` (a lane's
worktree is under `~/.10db/worktrees`, so its project folder's name holds `10db-worktrees`). It keeps a
transcript when its first user prompt is a lane brief whose limits line names a judge, and takes the role
from the brief's "Your step" line. A response is a distinct assistant message id, as the lane-context
script counts them. A task is the project and the title on the brief's "Task:" line, since one worktree
can hold several tasks. Per task sums its sessions; per role counts each session alone. Both count only
comparable tasks.

<!-- lane-calls:begin -->

Counted 2026-11-30 over the last 14 days of judged lane transcripts, the first way: every task, with
sessions grouped by worktree.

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
