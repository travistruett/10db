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
- **A folder task that is not working is moved aside when another needs the folder.** Its work goes to its lane
  branch and comes back at its next start, so you stop seeing it in your editor until then. A project with no gate
  has no lane branches: there a waiting task with uncommitted work holds the folder.
- **Removal.** Part 2 deletes the gate's blame for another task's files and its fix task. If serial folders prove
  too slow for some project, that code does not come back; the relief is copies.

**Calls you might disagree with** (each with its cost if wrong).

1. **Default: Separate Copies for new pull-request projects now; for Commit Directly once part 1 has run two days on
   Ampsio and only when the project has a gate.** No existing project changes by itself. Cost if wrong: a new user
   starts in the mode that hides work until it lands, and switches in Settings.
2. **A copy's Teardown Command becomes optional.** Today copies can't be turned on without one, which blocks every
   project that has no per-copy database. Cost: a project that needs one and forgets leaks databases until it sets it.
3. **A task that can't run in a copy runs in Your Folder and says why** (no review step in its process, or it names
   the `deps` hazard), instead of being refused. Cost: such tasks queue for the one folder lane.
4. **Only copies that are being cut or worked on count against the cap.** A copy that is landing or has failed
   holds no lane, so it does not hold a place, and the number of copies waiting to land is bounded only by the disk
   floor. Cost: disk (about 1 GB each).
5. **Add a Fix Task joins only a failed copy.** An open copy takes dependents and follow-ups only. Cost: you can no
   longer pour tasks into one open copy to share its lanes.
6. **The memory floor is one number, 2 GB, in Capacity.** No per-project budgets, no resource broker. Cost: it holds
   late on a project whose gate needs more than the floor.
7. **The migrate command after a landing stays in your folder and takes the folder's turn**, rather than running in
   a scratch checkout of the landed commit as the audit proposed. A scratch checkout has no `.env`, virtualenv or
   `node_modules`, so most migrate commands would fail there. Cost: the dev database is migrated only after the task
   working in the folder ends its turn.

**What's needed from you.** A yes or no on call 1. Everything else goes ahead.

## 1. Parallel copies under Commit Directly (Core)

### 1.1 The cap and the queue

- `copyInProgressOf` (`packages/db/src/store/local-copies.ts`) becomes `copiesAtWorkOf`: the project's copies in
  CUTTING or OPEN whose journal step is not `queued`. SHIPPING and FAILED copies hold no lane and are not counted
  (call 4), so copies waiting on serial landings never hold back a cut while lanes sit idle.
- `startLocalCopy` and `advanceCopyQueue` (`apps/daemon/src/delivery/start.ts`) cut while the count is below
  `project.maxLanes`; past it a copy waits with step `queued`, oldest first, as today. No new setting: Most Tasks at
  Once already caps a project's lanes across the folder and copies (`countLanes`, `roomForLane`).
- The queue-wait line (`scheduler.ts` `copyWait`) names the count: "for one of N copies to finish its work".
- `advanceCopyQueue` runs on batch and run events today. It also runs when Most Tasks at Once is raised, and from
  the scheduler's tick whenever admission is not held and a copy waits, so no hold (load, disk, drain or memory)
  leaves a queued copy uncut after it clears.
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
| at the cap | a copy starts landing, is abandoned or fails | oldest queued copy is cut |
| at the cap, one FAILED | Retry on the failed copy | it reopens even past the cap; the next cut waits for room |
| at the cap, copies queued | Most Tasks at Once raised | queued copies are cut up to the new cap |
| hold on, copies queued | the hold clears with nothing running | queued copies are cut |
| any | Most Tasks at Once lowered below the count | nothing is stopped; no new cut until below |
| any | daemon restart | queued rows skipped by recovery; `advanceCopyQueue` runs once after it |
| two copies gated | both reach promote | one promotes; the other sees `base_moved`, merges and gates again |
| copy A landing waits on folder edits | copy B ready to land | B lands; A retries on its timer |
| memory hold on | room below the cap | nothing is cut and no lane starts; gates, landings and teardowns go on |

### 1.2 Copy as the default, and moving tasks

- `ProjectInput`'s refine, `updateProject` and `placementFor` accept `workspaceMode: worktree` for a local project
  with `localCopies` on and a gate command. `proposePlacement` and Shape's `draftPlace` treat such a project as they
  treat a pull-request one (default, isolate list, `ownCopy` kinds).
- A copy task that can't be one runs in Your Folder and says why (call 3): its process has no review step, its
  areas name a `deps`-scoped hazard, it lands off the base, or the project has since lost its gate or turned copies
  off. Placement applies the rule where it knows the process; the store's `placementFor` callers do not, and sizing
  can change a rigor later, so `startLocalCopy` applies it again: where `refuseLocalCopy` throws today, the task is
  moved to the folder with the reason (`placeTaskByRule`) and handed to the folder start path (the starter itself
  refuses folder starts for a local project). `cutWaitingCopy`, which deletes a refused queued copy with a card
  today, does the same. No copy start is refused with a card.
- A worktree default returns to Your Folder in the same write that removes the gate command, turns `localCopies` off
  or changes delivery.
- `POST /projects/:id/placement { workspaceMode }` moves every open task whose latest run is not active and that
  `placementRefusal` allows; it answers how many moved and how many stayed, with reasons. A task the builder placed
  by hand stays, and so does a task with kept work or a lane branch from a folder run: its work is in the folder's
  history, not a copy's. The builder MCP's
  `edit_task` gains `workspaceMode`.
- `copyTeardownCommand` is optional (call 2). The six checks that require it go (`start.ts` three,
  `store/projects.ts`, the `ProjectInput` refine, the form's validation). The journal's column is NOT NULL: a copy
  with no command pins `''`, which `runPinnedTeardown` already skips, so no migration is needed.
- Turning the default back to Your Folder moves nothing that exists, as today.

### 1.3 Memory in admission

- `load/memory.ts`, shaped like `load/disk.ts`: `MemoryHold { holding(); reading() }`, sampled with the load guard.
  It holds while any is true:
  - macOS reports critical memory pressure (`kern.memorystatus_vm_pressure_level`), or a warning while a lane or
    gate of 10db's is running (a warning with nothing running is the builder's own apps, which holding cannot ease);
  - a project with Docker on exists, and the engine's memory limit less its containers' use is under the floor
    (engine `info` and container stats over the socket, `sandbox/engine-call.ts`; no CLI). A floor of 0 turns this
    off.
- It clears with a margin, like the disk hold. A read that fails never holds. A hold that lasts 10 minutes with
  nothing running raises one Inbox card that opens Capacity.
- The floor is `memoryFloorGb` in Capacity, default 2 (call 6).
- It holds **new** work only: `admission.held()` (no lane, no cut) and a picture app's start. It never holds a gate,
  a landing or a teardown of work already started, for the reason the disk hold doesn't: those are what free the
  memory. `AdmissionHoldKind` gains `memory`; Factory's pill reads "Memory Low".

### 1.4 A copy's app, for pictures only

- A task copy's app is started the way a pass copy's is: 10db picks a port and passes `app` to `runCopyApp`, so the
  command gets `PORT` and `TENDB_APP_URL` (`pictures.ts` `resolveSite`; today it passes none and Ampsio's command
  exits at once).
- One picture app at a time, daemon-wide: a slot of one around start, sign-in, pictures and stop, behind the memory
  hold.
- The app is started on the `onSpawn` and `keepProcesses` path a pass app uses, so it outlives the command. When
  the pictures are taken, or fail, 10db stops what the command started: its process group, and the containers marked
  with the run's id, as a gate's end does (`sandbox/gate-container-work.ts`). A daemon restart stops leftovers at
  start, as it does for pass apps.
- Limits, stated in the field's help: only containers started with `docker run` or `docker exec` carry the mark
  (`compose up -d` ones do not), and a marked container is stopped, not removed, so the command must be able to run
  again over its own stopped container.
- A command that fails puts a notice on the task ("pictures come after it lands") instead of only a log line.

### 1.5 Migrate after landing

The Migrate Command still runs in the folder (call 7), but no longer inside the landing. Today `landed` awaits
`migrateAfterLanding` before the copy retires (`copy-landing.ts`), on the project's one ship queue.

- The landing ends at landed and the copy retires at once. A landing that brought migrations leaves a pending
  migrate for the project, recorded in the database so a restart keeps it.
- The migrate is its own per-project job. It takes the folder's turn (§2.1): it runs when no task occupies the
  folder, ahead of every queued folder task, and parks an occupant that is waiting as a waiting task would. Landings
  never wait on it, and several pending migrates fold into one run of the command.
- With one task's work in the folder at most, and none while it runs, a half-written file can no longer break it. A
  "migrate failed" card stays as it is.

### 1.6 Add a Fix Task

`isCopyFixStart` accepts any open task for a local copy only while its batch is FAILED (call 5); an OPEN copy takes
only a task that depends on one of its members or is a pending follow-up of one. The modal says so.

## 2. Your Folder is serial (Core, mostly removal)

### 2.1 The rule

A run that works in the project's folder (no batch worktree, not a pass page) launches only when no run of
**another task** occupies the folder. Occupancy is `folderLanes()` (`packages/db/src/store/folder-lanes.ts`), which
already counts a run from Starting to Taken over, and a Queued or Held run once it has had a session, plus any run
that still holds claims while not running (its work is in the folder until its park). All steps of a task, read-only
ones included, run inside its turn.

- Enforced as a claim, so the scheduler's claim wait, the launch write, recovery and the park sweep all carry it
  with no second mechanism: every run whose checkout is the project's folder asks for one project-wide claim of a
  new kind, `ClaimKind.Folder`, with its areas, all or nothing, at launch (`claimAskOf`). It owns no path, so the
  guard's partition is unchanged. Its wait line reads "waits for <task> in Your Folder" (called `folder_turn`
  below).
- It applies to both deliveries: a pull-request batch in the folder runs its lanes one at a time.
- **An occupant that is waiting gives the folder up.** When a run waits `folder_turn` on an occupant that has no
  live session and is in one of four named waits (on a person, on a limit, at the daily ceiling, on a prerequisite),
  the scheduler records the need as it does a needed claim, and the park sweep parks the occupant with the existing
  `taken` reason. An occupant that is merely queued between two of its own steps is never parked: all its steps run
  inside its turn. `owedPark` answers null for a run waiting on a person today; that changes here. The park is: work to its lane branch, files back to the base, claims released, put
  back at its next start. No folder task waits on the builder for a question it did not ask.
- **A run with no lane branch** (a pull-request batch in the folder, or Commit Directly with no gate) cannot be
  parked. It occupies the folder only while it is working or holds claims over uncommitted changes:
  `yieldClaimsWhileWaiting` stays for these runs, and a failed one releases its claims at once, as today. A waiting
  run with uncommitted work holds the folder; the wait line names it.
- A failed or cancelled lane run is parked and frees the folder, as today. A park that is held (the folder is off
  its base) keeps the folder and shows the existing off-base card.
- The idle-run sweep (#1252) keeps the invariant true for runs that lost their claims.
- Passes keep their own folder rule (a pass holds the folder off its branch); a pass page is not a folder lane here.

| Folder | Event | Outcome |
| --- | --- | --- |
| free | folder task queued | launches |
| task A working | task B (folder) queued | waits `folder_turn` on A |
| task A working | task C (copy) queued | launches in its copy |
| A waiting on a person, no session | B queued | A is parked (`taken`); B launches; A's answer queues it for its turn |
| A waits on prerequisite B (folder) | B queued | A is parked (`prerequisite`); B launches |
| A paused on a limit | B queued | A is parked (`taken`); B launches |
| A fails | park moves A's work out | B launches |
| A queued for its gate, holding claims | B queued | B waits; A's gate reads only A's work |
| A's park held, folder off its base | B queued | B waits; the off-base card says why |
| A has no lane branch, waits with uncommitted work | B queued | B waits; the line names A |
| a copy landed with migrations | A working | the migrate step waits its turn, ahead of B |
| migrate waiting its turn | copy B ready to land | B lands and retires; one migrate run covers both |
| restart mid-run | recovery | A keeps the folder (state and claims are in the database) |

### 2.2 What is retired

With one task's work in the folder, a folder gate can no longer fail on another task's files. Once the rule has run
a week, these go in a second pull request:

- gate blame's `foreign` and `unowned` outcomes, `gate-foreign-owner.ts`, `gate-foreign-hold.ts`, and the unowned
  fix task (`delivery/unowned-fix.ts`; `INFRA_RERUN_MS` moves to the infra path).

Everything else stays, because the rule or a copy still reaches it: lane branches, every park reason
(`prerequisite`, `taken` and `claim_wait` are what free the folder and what a copy waiting on a project-wide hazard
needs), put-back at start, claim yield for runs with no lane branch, the lane-owner prerequisite lookup, start
dirt, Save and Clear, the watcher's stray cards, and claims themselves. Claims still scope what a run may write,
still lock project-wide hazards between a folder lane and copies (migrations), and still drive Workbench pages and
the isolate list. What else has become unreachable is read from a week of data, not guessed now.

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
- The copy app command can run again over its own stopped containers.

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
| 3 | Copy default, placement, optional teardown (§1.2), with the Where Tasks Work row, its validation and Move Open Tasks (§3) | Core | Ampsio's open tasks moved in one click |
| 4 | Picture app start and stop, migrate on the folder's turn (§1.4, §1.5) | Feature | before-landing pictures from a copy |
| 5 | Help text, guide, project setup (§3) | Feature | a new user picks a mode knowingly |
| 6 | Retirement (§2.2) | Core, removal | nothing new; less code |

Each milestone is one pull request, installed and run on Ampsio, 10db and orgtools before the next starts.
