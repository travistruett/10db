# 10db workspace modes: one lane in Your Folder, many in Separate Copies

**Status:** designed 2026-12-02, not built. Sizes: parts 1 and 2 Core (scheduler, git, recovery), part 3 Feature.
**From:** the workspace modes audit (`~/Agents/notes/10db/2026-12-02-workspace-modes-audit/`).
**Extends:** `2026-11-24-10db-local-copy-landing-design.md` (local copies; this lifts its "one copy at a time"),
`2026-10-29-10db-task-placement-design.md` (placement per task).

## Brief

**What changes for you.**

- **Your Folder runs one task at a time.** The scheduler starts a task in your checkout only when no other task has
  work there. Areas no longer decide which folder tasks may run together, because only one does.
- **Separate Copies run in parallel under Commit Directly**, as they already do under pull requests: each task in its
  own copy with its own database on your one Docker stack, up to the project's Most Tasks at Once, held back when
  memory is short.
- **Separate Copies can be the project's default under Commit Directly**, with a Move Open Tasks button, so nobody
  places 99 tasks by hand.
- **Settings and project setup explain the choice.** One row, Where Tasks Work, for both deliveries, with a guide
  and the pros and cons; project setup asks the same question.

**What it buys.** In Ampsio, 53% of folder gates failed against 18% in copies over the same four days, half of the
folder failures on another task's files. One folder lane makes a folder gate test exactly what lands. Parallel
copies give back the throughput.

**What could go wrong, and how we'd know.**

- **Memory.** Five copies on a 32 GB Mac fit only with one picture app and one gate at a time (about 14.8 GiB of a
  15.6 GiB Docker VM, estimated, not measured). The new memory hold shows as "Memory Low" in Factory; if it holds
  most of the day, the cap is too high.
- **Landings queue.** Copies land one after another, each behind a 13 to 30 minute gate on Ampsio. A base that moved
  costs a second gate. We'd see copies sitting in "landing" in the board.
- **A folder task that waits on you holds the folder.** Other folder tasks wait behind it; copies do not.
- **Removal.** Part 2 deletes code written in the last two weeks. If serial folders prove too slow for some project,
  that code does not come back; the relief is copies.

**Calls you might disagree with** (each with its cost if wrong).

1. **Default: Separate Copies for new pull-request projects now; for Commit Directly once part 1 has run two days on
   Ampsio and only when the project has a gate.** No existing project changes by itself. Cost if wrong: a new user
   starts in the mode that hides work until it lands, and switches in Settings.
2. **A copy's Teardown Command becomes optional.** Today copies can't be turned on without one, which blocks every
   project that has no per-copy database. Cost: a project that needs one and forgets leaks databases until it sets it.
3. **A task that can't run in a copy runs in Your Folder and says why** (no review step in its process, or it names
   the `deps` hazard), instead of being refused. Cost: such tasks queue for the one folder lane.
4. **A failed copy does not count against the cap.** It keeps its folder and database until you retry or abandon it.
   Cost: disk (about 1 GB each); the disk floor still holds new work.
5. **Add a Fix Task joins only a failed copy.** An open copy takes dependents and follow-ups only. Cost: you can no
   longer pour tasks into one open copy to share its lanes.
6. **The memory floor is one number, 2 GB, in Capacity.** No per-project budgets, no resource broker. Cost: it holds
   late on a project whose gate needs more than the floor.
7. **A folder task waiting on you keeps the folder** rather than being parked after a while. Cost: folder tasks
   queue behind an unanswered card.

**What's needed from you.** A yes or no on call 1. Everything else goes ahead.

## 1. Parallel copies under Commit Directly (Core)

### 1.1 The cap and the queue

- `copyInProgressOf` (`packages/db/src/store/local-copies.ts`) becomes `copiesInProgressOf`: the project's copies
  in CUTTING, OPEN or SHIPPING whose journal step is not `queued`. FAILED is not counted (call 4).
- `startLocalCopy` and `advanceCopyQueue` (`apps/daemon/src/delivery/start.ts`) cut while the count is below
  `project.maxLanes`; past it a copy waits with step `queued`, oldest first, as today. No new setting: Most Tasks at
  Once already caps a project's lanes across the folder and copies (`countLanes`, `roomForLane`).
- The queue-wait line names the count: "for one of N copies to land or be abandoned".
- Landings already serialize: the ship queue is keyed per project (`delivery/jobs.ts`), promotion takes the repo
  lock, and a base that moved sends the landing back to merge and gate (`copy-landing.ts` `raced`). A landing parked
  on a wait frees the queue for the next copy; that stays.
- `prepareShared`'s check that no copy is live-promoting before a folder start reads every copy in progress.
- Two copies that both add a migration: the second's landing gate runs on the merged commit and fails on two leaves;
  its fix loop renumbers. Projects with `@10db/db`'s generator keep the existing renumbering.

State and event table (design, not a test list):

| State of the project | Event | Outcome |
| --- | --- | --- |
| below the cap | copy task starts | cut now |
| at the cap | copy task starts | row with step `queued`; wait line names the count |
| at the cap | a copy ships, is abandoned or fails | oldest queued copy is cut |
| at the cap, one FAILED | Retry on the failed copy | it reopens even past the cap; the next cut waits for room |
| any | Most Tasks at Once lowered below the count | nothing is stopped; no new cut until below |
| any | daemon restart | queued rows skipped by recovery; `advanceCopyQueue` runs once after it |
| two copies gated | both reach promote | one promotes; the other sees `base_moved`, merges and gates again |
| copy A landing waits on folder edits | copy B ready to land | B lands; A retries on its timer |
| memory hold on | room below the cap | nothing is cut and no lane starts until it clears |

### 1.2 Copy as the default, and moving tasks

- `ProjectInput`'s refine, `updateProject` and `placementFor` accept `workspaceMode: worktree` for a local project
  with `localCopies` on and a gate command. `proposePlacement` and Shape's `draftPlace` treat such a project as they
  treat a pull-request one (default, isolate list, `ownCopy` kinds).
- A task whose process has no review step, or whose areas name a `deps`-scoped hazard, is placed in Your Folder with
  a stored reason (call 3). The start-time checks stay as the backstop.
- `POST /projects/:id/placement { workspaceMode }` moves every open task whose latest run is not active and that
  `placementRefusal` allows; it answers how many moved and how many stayed, with reasons. The builder MCP's
  `edit_task` gains `workspaceMode`.
- `copyTeardownCommand` is optional (call 2); with none, retiring a copy skips the teardown step.
- Turning the default back to Your Folder moves nothing that exists, as today.

### 1.3 Memory in admission

- `load/memory.ts`, shaped like `load/disk.ts`: `MemoryHold { holding(); reading() }`, sampled with the load guard.
  It holds while either is true:
  - macOS reports memory pressure above normal (`kern.memorystatus_vm_pressure_level`);
  - a project with Docker on is asking, and the engine's memory limit less its containers' use is under the floor
    (engine `info` and container stats over the socket, `sandbox/engine-call.ts`; no CLI).
- It clears with a margin, like the disk hold. A read that fails never holds.
- The floor is `memoryFloorGb` in Capacity, default 2 (call 6).
- It feeds `admission.held()` (no lane, no cut) and the gate and picture-app slots' `hold`. `AdmissionHoldKind`
  gains `memory`; Factory's pill reads "Memory Low".

### 1.4 A copy's app, for pictures only

- A task copy's app is started the way a pass copy's is: 10db picks a port and passes `app` to `runCopyApp`, so the
  command gets `PORT` and `TENDB_APP_URL` (`pictures.ts` `resolveSite`; today it passes none and Ampsio's command
  exits at once).
- One picture app at a time, daemon-wide: a slot of one around start, sign-in, pictures and stop, behind the memory
  hold.
- When the pictures are taken, or fail, 10db stops what the command started: its process group, and the containers
  marked with the run's id, as a gate's end does (`sandbox/gate-container-work.ts`). A daemon restart stops
  leftovers at start, as it does for pass apps.
- A command that fails puts a notice on the task ("pictures come after it lands") instead of only a log line.

### 1.5 Migrate after landing

- `migrateAfterLanding` runs the Migrate Command in a scratch worktree of the landed commit
  (`delivery/scratch-gate.ts`'s pattern, as the teardown does), not in the folder, so a half-written file in the
  folder cannot break it. The dev database it migrates is unchanged.
- A project whose command runs inside containers mounted on the folder (Ampsio's `make db-prepare`) must run it from
  the working directory instead; that is an Ampsio task (§4).

### 1.6 Add a Fix Task

`isCopyFixStart` accepts a local copy only while its batch is FAILED (call 5). The modal says so.

## 2. Your Folder is serial (Core, mostly removal)

### 2.1 The rule

A run that works in the project's folder (no batch worktree, not a pass page) launches only when no run of
**another task** occupies the folder. A run occupies it while it is Starting, Running, Handing off, Verifying,
Waiting on a person, Paused, Recovering or Taken over, or holds claims while not running (its work is still in the
folder until its park). All steps of a task, read-only ones included, run inside its turn.

- Enforced in `scheduler.ts` `launchLine`, before the claims check, with a new `QueueWaitKind` `folder_turn`: "waits
  for <task> in Your Folder".
- It applies to both deliveries: a pull-request batch in the folder runs its lanes one at a time.
- The order is the queue's order; a run that fails or is cancelled is parked and frees the folder, as today.
- The idle-run sweep (#1252) keeps the invariant true for runs that lost their claims.
- Passes keep their own folder rule (a pass holds the folder off its branch); a pass page is not a folder lane here.

| Folder | Event | Outcome |
| --- | --- | --- |
| free | folder task queued | launches |
| task A occupies | task B (folder) queued | waits `folder_turn` on A |
| task A occupies | task C (copy) queued | launches in its copy |
| A waiting on a person | B queued | B waits (call 7) |
| A fails | park moves A's work out | B launches |
| A queued for its gate, holding claims | B queued | B waits; A's gate reads only A's work |
| restart mid-run | recovery | A keeps the folder (state and claims are in the database) |

### 2.2 What is retired

Once the rule is live, these have no caller that can reach them, and go in a second pull request:

- gate blame's `foreign` and `unowned` outcomes, `gate-foreign-owner.ts`, `gate-foreign-hold.ts`, and the unowned
  fix task (`delivery/unowned-fix.ts`; `INFRA_RERUN_MS` moves to the infra path);
- prerequisite lookup by lane owner for folder lanes (`mcp/lane-owner.ts`) and the prerequisite park reason;
- park reasons `claim_wait`, `yield` and `taken` between folder lanes, and the claim-deadlock rule for them;
- claim yield while waiting (`runner/claim-yield.ts` `yieldClaimsWhileWaiting`), since a waiting run keeps the folder.

Kept: lane branches, park on failure or cancel, put-back at start, start dirt, Save and Clear, the watcher's stray
cards, and claims themselves. Claims still scope what a run may write, still lock project-wide hazards between a
folder lane and copies (migrations), and still drive Workbench pages and the isolate list.

Open pull request #1248 builds its folder cause card on the foreign and unowned holds this removes; its gate-crash
card is independent. The coordinator decides whether it lands first or is cut down.

## 3. Settings and onboarding (Feature)

- **One row, Where Tasks Work**, in Settings › General › Running Tasks, for both deliveries, replacing Default for
  New Tasks: Your Folder or Separate Copies. Under Commit Directly, choosing Separate Copies turns `localCopies` on
  and needs a gate command; the row says so when there is none. The separate Separate Copies switch goes.
- **Help text true per delivery.** Four short texts (folder or copies, by delivery): where commits go, what you see
  and when, what runs at once, what it can't do. "One copy runs at a time" goes.
- **A guide, "How Your Folder and Separate Copies work"** (`general-guide.tsx`, `PageGuide`): three steps with
  stills (one task in your folder; several copies on one stack; a copy landing), and the audit's pros and cons table
  as its example. Opened from the row's hover card and the page header.
- **Move Open Tasks** sits beside the row and shows the count before it moves anything.
- **Project setup** asks Where Tasks Work after When Work Is Finished, as two cards with two lines each and the
  recommended one marked (call 1). Commit Directly without a gate offers only Your Folder and says why.
- The first-run e2e flow picks a mode; the loop flow's copy section uses the default instead of the drawer.

## 4. Ampsio's side (tasks filed in Ampsio, not built here)

- `copy-teardown` removes `amps-web-<id>` and `amps-ui-<id>`.
- The upload store is per copy.
- The copy app command fits in 120 s.
- `make db-prepare` runs from the working directory it is called in.

## 5. Provider parity

Nothing here depends on the account. Placement, the scheduler rule, the copy queue, the memory hold, picture apps and
the migrate step run in the daemon, the same for a Claude plan, Claude through Bedrock or an API key, and a
ChatGPT/Codex plan. `TENDB_COPY_ID`, `PORT` and `TENDB_APP_URL` reach commands through the existing env builders for
both lane kinds.

## 6. Out of scope

`TENDB_COPY_ID` for pull-request copies; a resource broker with per-project budgets; dependency changes from a
copy; several folder lanes on areas that "never collide".

## 7. Build order

| # | Milestone | Size | You can run |
| --- | --- | --- | --- |
| 0 | Idle-run sweep (#1252) | Core, small | Ampsio's folder clears itself |
| 1 | Folder turn rule (§2.1) | Core | Most Tasks at Once back above 1 without folder collisions |
| 2 | Copy cap and queue, fix-task rule (§1.1, §1.6), memory hold (§1.3) | Core | several Ampsio copies at once |
| 3 | Copy default, placement, Move Open Tasks, optional teardown (§1.2) | Core | Ampsio's open tasks moved in one click |
| 4 | Picture app start and stop, migrate in scratch (§1.4, §1.5) | Feature | before-landing pictures from a copy |
| 5 | Where Tasks Work row, guide, setup (§3) | Feature | a new user picks a mode knowingly |
| 6 | Retirement (§2.2) | Core, removal | nothing new; less code |

Each milestone is one pull request, installed and run on Ampsio, 10db and orgtools before the next starts.
