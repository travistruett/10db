# Lane calls per task, before and after chained commands

## Brief for the builder

- **What is measured.** How many model responses a judged lane makes per task and per session, and how
  many of its Bash calls chain commands with `&&`. Each response resends the whole context, so fewer
  calls per task cut cost as much as a shorter start does. A judged lane is a sandboxed Claude lane whose
  brief names its judge (Claude Code's auto mode or 10db's judge); since this change its brief lets it
  chain plain commands with `&&` and asks for independent reads in the same turn.
- **Before and after.** A session counts as after when its brief holds the chain sentence, so one run over
  the last 14 days gives both sides. The tables are empty until lanes have run on the new brief.
- **How to rerun it.** From your own session, not a lane (a lane's sandbox can't read
  `~/.claude/projects`), at least a day after the release that carries the new brief:

  ```sh
  pnpm --filter @10db/daemon measure:lane-calls --write
  ```

  It replaces the tables between the markers below. `--days <n>` changes the window. The follow-up task
  "Lane calls per task before and after chained commands are measured and written to the note" runs it.

- **What it doesn't cover.** Codex lanes keep their transcripts elsewhere, and an unsandboxed lane's brief
  doesn't name its judge, so neither is counted. Tasks before and after are not matched one to one; the
  medians compare like roles over a window.
- **Needed from you.** Nothing now.

## How the numbers are made

`apps/daemon/scripts/lane-calls.ts` reads each lane transcript under `~/.claude/projects` (a lane's
worktree is under `~/.10db/worktrees`, so its project folder's name holds `10db-worktrees`). It keeps a
transcript when its first user prompt is a lane brief whose limits line names a judge, and takes the role
from the brief's "Your step" line. A response is a distinct assistant message id, as the lane-context
script counts them. Per task sums a task's judged sessions in a period (one project folder is one task's
worktree); per role counts each session alone.

<!-- lane-calls:begin -->

Not yet counted.

<!-- lane-calls:end -->
