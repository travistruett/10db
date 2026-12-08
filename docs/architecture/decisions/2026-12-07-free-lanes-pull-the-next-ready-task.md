# A free lane starts the next Ready task when the project's Auto-start is on

- **Date:** 2026-12-07

## Decision

- Each project has an **Auto-start** switch (`projects.auto_start`, off by default, so every existing project stays
  off after the update) and **Tasks a Day** (`projects.auto_start_per_day`, default 10, at least 1). Both are in
  Settings › This Project › General, for either delivery mode.
- The lane pull (`apps/daemon/src/scheduler/lane-pull.ts`) runs after every scheduler tick that did not stop, never
  overlapping itself, and a project patch asks for a tick. A pass starts at most one task, in the project with the
  fewest lanes of those it can start in. It reads each project's switch fresh. Turning the switch off stops new
  starts on the next pass and writes nothing to running work.
- **Which task** (`apps/daemon/src/picker/pull.ts`, `nextToPull`): the Ready tasks the start sheet's picker proposes
  (`proposeCandidates` with size 0), taken in Board order, not the sheet's resumed-first and unblocks order. The
  first one is pulled that has no conflict (a plan error, over budget, or an area active work holds), no run yet,
  no pass, no sizing owed, no batch-joining problem, is not set to Your Folder, and has not already been tried while
  the switch was on. Icebox and Backlog tasks (unfinished dependencies) and held tasks are never in Ready, so they
  are never pulled. A task of a kind that sends a card to the Inbox (security, auth, migration, dependency) **is**
  pulled, like any other: its rigor and watchpoints already decide what reaches the builder.
- **Never Your Folder.** A run there checks out a branch in the builder's own checkout, which other sessions and a
  dev stack may be using, so only the builder's Start does that. All four ways a pull could end up there are closed,
  and the builder's Start behaves as before:
  - a task set to Your Folder is not taken (`nextToPull`);
  - in a local project, a copy task that can't be a copy (`copyUnfit`), which Start would move to the folder, is
    placed there with the reason and left;
  - in a pull-request project, a copy task whose landing's open batch works in Your Folder (`folderLanding`), which
    Start would join, is placed there with the reason and left;
  - a pulled run queued for a copy that stops being able to be one is cancelled, its task is placed there with the
    reason and no new run, and an Inbox card says so (`divertUnfit` in `delivery/start.ts`). The card is marked
    `START_REFUSED_OF_THESE_TASKS`, so it holds nothing else back.
- **What the builder sees**: the Board card of a Ready task set to Your Folder says "Auto-start won't start it in
  Your folder", and Settings counts the open tasks set to Your Folder beside Auto-start, with Move when the
  project's tasks work in separate copies. A local project without separate copies therefore auto-starts nothing.
- **When a project is left alone**, with nothing written: a capacity hold (load, disk, memory) or a waiting update;
  a `QUEUED` run in the project that waits for a lane (below), or a batch still `Cutting` (the cut is asynchronous,
  so this keeps a second pull from starting before the first run exists); no room for a lane (`roomForLane`: the
  global cap, Most Tasks at Once and the account's lane cap); the account paused, not ready or signing in (read
  through the quiet checks, never `AccountRuntime.blocked`, which raises cards); and an open refused-start card
  (`closesWhen` `tasks_started`) naming a task the pull started, since what refused it (a dirty checkout, no GitHub
  sign-in) would refuse the next task too. A Workbench pass's pages are not counted as queued, and its copy's cut is not counted as a cutting batch: a
  page waits for the builder to write to it, and runs in the pass's own lanes, as `countLanes` counts it. A refusal
  whose cause is in its task alone (a dependency's code not on the base branch, a landing branch missing on
  origin, dependencies in another placement) holds nothing; the task stays tried and the next one is pulled.
- **A queued run holds the project only while it waits for a lane** (`waitsForLane`). One that waits for another
  task or for the builder could not take the free lane, so the pull goes on beside it: a run whose task has an
  unmet dependency (`dependencyWaits`: a prerequisite that failed, asked a question, or was waited on through
  `wait_on_prerequisite`), a run whose task is parked in a Board column, a run whose wait the tick found endless,
  and a run that waits for a claim or its turn behind a run that is `WAITING_HUMAN`, `HELD` or `FAILED`. The claim
  and turn waits are read from the tick's own `QueueWaits`, recorded just before the pull runs. Every other wait
  (a lane, the account, Your folder, a copy being cut or a checkout to be read, a claim behind a run that is
  working) still holds the project. So does a run the pull itself started that has not launched yet, whatever it
  waits for: without that, a pulled run that can't launch would have each pass pull another task into the queue
  behind it until the day's limit was spent.
- **Starting** goes the way the Board's Start does: `startBatch` in a pull-request project, so the task joins the
  open or cutting batch exactly as a pressed Start would, and `startTask` in a local one. There is no separate
  "related task" rule. In a pull-request project one kind of task is skipped without counting as tried, so it is
  pulled once its cause clears: a task with a dependency whose code is not on the base branch by the rows
  (`awaitsMergedDependency`: its batch abandoned or unshipped, or its pull request not read as merged by the PR
  watch, which counts one it has not read yet as not merged). Start would refuse it with a card; the pull passes it
  over and starts it after the PR watch reads the merge.
- **Tried tasks** are kept in memory per project, so a start that was refused, or a join that wrote no run, is not
  retried every tick. The set is cleared while the switch is off.
- **Daily limit**: runs with `pulled_at` in today's day (`dayOf`) count. At Tasks a Day the pull stops and raises
  one flag card per project per day naming the count and where to raise it; it folds and closes earlier days as the
  spend ceiling's card does. The spend ceiling (`AutoCeiling`) is separate and also applies: over it the pull
  makes no run and raises the ceiling's own card.
- **The mark**: a pulled run is `selfStarted` and also carries its own `workstreams.pulled_at`, because
  `selfStarted` also marks CI and gate fixes. The Board card shows an "Auto-started" indicator and says it in its
  summary, the drawer says "10db started this: the lane pull, allowed by Auto-start." (from the run, so a Done task
  keeps it), and the Factory line shows an "Auto-started" badge.
- **Provider parity**: the pull is daemon-side and provider-neutral. It uses the account checks Start and the
  scheduler already use, so it behaves the same on a Claude plan, Bedrock or an API key, and a Codex plan. A Codex
  plan has no share reading, so its spend ceiling counts sessions; the daily task count is the same everywhere.

## Why

The builder ran the factory overnight with an orchestrator session whose main job was starting the next batch when
the queue drained. A per-project switch does that job in the daemon, where capacity, accounts and the Board's order
are already known, and it is off by default because it starts work, and spends money, without a click.

The builder answered the three open questions: risk-tagged kinds are pulled (their rigor and watchpoints guard
them, and skipping them would leave Ready blocked behind them every night); batches join exactly as pressing Start
does, rather than by a new relatedness rule; and the default is 10 tasks a day, separate from the spend ceiling.

A task with an earlier run (cancelled, refused or failed) is never pulled: something stopped it, and starting it
again unattended would repeat whatever did. The builder restarts it from its card.

Turned down: following the picker's resumed-first and unblocks order, which is for a sheet the builder reads, not
the Board order the builder sets; retrying a refused start, which burns through Ready on a dirty checkout; and
reusing `selfStarted` as the mark, which would label gate and CI fixes as auto-started. For a task waiting on its
dependency's merge, also turned down: asking GitHub from the pull, which must stay synchronous and off the network;
predicting Start's landing and goal joins for a task in a separate copy, which would copy `start.ts`'s preparation
(so such a task waits for its dependency to merge, and the builder can still press Start); and closing the refusal
card when the dependency merges, which a card's one `closesWhen` can't say and would leave the task tried.
