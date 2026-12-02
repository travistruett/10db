# A card names its cause

**Status:** designed on 2026-12-02; stages 1 to 3 built (stage 3 leaves out a run waiting on the folder cause for a
prerequisite only the workspace setting can satisfy, Run Gate Again for ship-gate holds, and waits-on status cards
attaching to a failed run's cause: each filed as a follow-up). **Size:** a roadmap of five stages; each is sized in §8 by its own
code. **Amends:** `2026-11-27-what-reaches-the-builder-design.md` (the cards roadmap), whose §1 to §3 stand.

## Brief

**What changes for you.** When something breaks underneath the work, you get one card about the breakage, not one
card per task that tripped on it:

- **A failed prerequisite** carries the tasks stuck behind it. Their "Stuck: waits for a task that failed" cards
  stop.
- **A broken shared folder** is one card per project. It lists the held tasks, whose files hold them, and the
  agents' requests for a copy, counted rather than carded.
- **A gate that keeps crashing** (a dropped database connection, a type checker that dies, the same timeout in two
  runs) is one card per project.

A "Task failed" card then means the task's own work failed. A gate that fails on files the run didn't write costs
no attempt. 10db decides on evidence who broke them: if the task that last changed those files had passed its gate
with them, the run broke them and is charged at once. Otherwise the files go to whoever can fix them, and the run
waits. When you let an agent answer a kind of card, and an agent is actually on duty, that card goes to the agent
first. It reaches you if the agent sends it up, with its reason, or leaves it for 20 minutes.

**What it buys.** In the last 24 hours, 126 cards were raised and 87 reached your Open list. About 50 of those 87
came from Ampsio's shared folder, and 61 were answered by an agent, not by you. Replayed under this spec (§2):

- stages 1 to 3 leave about 32;
- stage 4 with delegation on leaves about 23;
- once the watchpoint judge (built, in shadow) acts, about 16 remain, about 10 of them plainly yours.

**What could go wrong, and how we'd know.**

- _A task's own bug is blamed on someone else._ A run that broke another file through a type or an import has no
  passing gate behind it to hide behind: if the file's last writer passed its gate with that file, the run is
  charged at once. Activity shows every hold with its evidence; §9 counts holds that ended charged to the run.
- _A run waits forever._ A hold ends when no run that can still write owns the files (as built), when the fix task
  for them lands, or on a 15-minute rerun for a crashing gate. A run that is queued, held or verifying is never an
  owner, so two runs can't hold each other.
- _A real decision sits under a cause card._ Only an allow-list of symptoms attaches (§3). A new kind of card gets
  its own card by default. Questions, product proposals, permission cards, guardrail or sensitive paths,
  acceptance, watchpoints and money always keep their own.
- _An agent sits on a card of yours._ The hold applies only to kinds you delegated, only while an agent is on duty
  (it has checked its list in the last 5 minutes), and never when the recommended answer is one an agent may not
  give.

**Calls you might disagree with** (cost if wrong).

1. **Agent first changes one line of 11-27** ("raised at once"), for delegated kinds while an agent is on duty.
   Cost: a card the agent sends up reaches you up to 20 minutes late.
2. **Two kinds become delegable: proposals and failed runs.** Agents answer both today without any delegation.
   Delegation adds the 20-minute hold. The answers stay narrow: Accept only on a proposal inside the task's goal;
   Later or Retry on a failed run. Cost: a proposal the agent judged inside the goal was really a product call.
3. **Spend More Attempts, Change the Task and Abandon refuse an agent's answer, delegation or not** (roadmap §1 row
   7). Agents chose Spend More 8 times yesterday; 7 of those runs had failed on others' files or crashes, which
   this spec stops charging. Cost: a task truly out of moves waits for you while you're away.
4. **A write inside another task's claim stops being a Guardrails card**, unless the path is sensitive or a
   guardrail. 29 came yesterday; all 29 were answered Keep It. Cost: a lane overwrites a file another lane is
   still editing, found later by that lane's gate or merge instead of by a card.
5. **Stage 4 runs only if it is still needed.** After stages 1 to 3, §9's measure runs for three days. If fewer than
   5 delegable cards a day still reach Open, stage 4 is cut.

**Needed from you.** Nothing. Ampsio's choice between a shared folder and separate copies is separate. This spec
works either way, and with copies most of the folder cause never fires.

---

## 1. What the last day showed

126 cards, 2026-12-01T16:12Z to 2026-12-02T16:13Z, for 10db, Ampsio and orgtools, read from `inbox_items`. Each
card is counted once, by where it ended.

| Where they went                                                                                | Cards  |
| ---------------------------------------------------------------------------------------------- | ------ |
| Activity only: rule-decided status (waits-on 17, stuck 12, pr-checks 4, base-red 2, other 4)   | 39     |
| Reached Open, then answered by an agent                                                        | 61     |
| Reached Open, answered by the builder (8) or by Mark over Slack (1)                            | 9      |
| Reached Open, closed by themselves unanswered                                                  | 5      |
| Still open at the read                                                                         | 12     |
| **Total** (87 reached Open)                                                                    | **126** |

The 61 an agent answered:

| Kind                                     | Cards | Agent's answer                       | Cause                                                       |
| ---------------------------------------- | ----- | ------------------------------------ | ----------------------------------------------------------- |
| Write inside another task's claim        | 29    | Keep It                              | Shared folder: lanes write files in each other's claims     |
| A file changed that no task was on       | 4     | Trust This Version                   | `.env.example` copies in gitignored scratch folders         |
| Proposal                                 | 14    | Not Now (12), reject (1), accept (1) | 12 ask for "a 10db-managed copy / checkout / source"        |
| Task failed (out of moves)               | 9     | Spend More (8), Ship Anyway (1)      | 7 of the 8 failed on others' files or crashes               |
| Watchpoint (10db)                        | 5     | Looks Right                          | The watchpoint judge is built and still in shadow           |

13 failure cards were raised in the window: 10 answered and 3 still open. Ten failed for reasons that weren't the
task's own work:

- **Others' files:** other lanes' committed E501s in `review/transitions.py` (twice); other lanes' uncommitted
  edits (twice); a stray migration followed by four 30-minute timeouts, after other lanes' changes widened the
  checks to eight apps.
- **Crashes:** one dropped Postgres connection; one mypy INTERNAL ERROR; one task's eval-registry flakes (two runs, each failing a
  different test).
- **The folder itself was broken:** the E2E runner, which wanted a copy, and the workbook export, which failed
  while the folder's app returned 500.

Each used attempts. At four, each raised Out of Moves. One failed on the task's own fixable errors, and two needed a
product call (Change the Task, Ship Anyway).

**From the shared folder:** 29 claim writes, 12 copy proposals plus 1 open, about 7 folder failures and 2 Stuck
echoes, about 50 of the 87.

## 2. Replay under this spec

| Today, of the 87 that reached Open                                    | Under this spec                             | Stage | Left |
| --------------------------------------------------------------------- | ------------------------------------------- | ----- | ---- |
| 29 claim writes                                                       | notices attached to the folder cause        | 1, 3  | 0    |
| 13 copy proposals (1 still open)                                      | a count on the folder cause                 | 3     | 0    |
| 10 failures on others' files, crashes or the broken folder (3 open)   | holds, routed fixes, the gate-crash cause   | 2, 3  | 0    |
| 2 open Stuck cards behind failed prerequisites                        | a line on the prerequisite's failure card   | 1     | 0    |
| 1 open Didn't ship on a fixable failure inside the batch              | its fix task starts                         | 2     | 0    |
| **After stages 1 to 3**                                               |                                             |       | **32** |
| 1 picture sign-in card, already fixed                                 | closes at its next recheck                  | 5     | 0    |
| 8 delegable cards: 4 plain reads, 1 acceptance, 3 proposals           | with the agent first                        | 4     | 0    |
| **After stage 4, delegation on**                                      |                                             |       | **23** |
| 7 watchpoints                                                         | the watchpoint judge, once it acts          | built | 0    |
| **Left**                                                              |                                             |       | **16** |

Of the 16 left, about 10 are plainly yours: 2 product questions, Change the Task, a ready-check sign-off, Ship
Anyway, one task out of moves on its own work, the workspace call, 2 radar reports and one judge outage. The other
6 are 4 secret-adjacent `.env.example` files and 2 ship failures that closed by themselves.

## 3. Causes

A **cause** is a fact 10db holds that explains several symptoms. It is stored as an ordinary Inbox card: a card
already has a fold key, a detail and the Activity history, so a cause needs no new table.

A **symptom** is a card a raiser would file today. Before filing, the raiser calls `causeFor(projectId, symptom)`.
That call and the attach run in one write. With an open cause, the symptom attaches instead of being raised:

- It becomes one line in the cause's detail, keyed by the symptom's own fold key, so a repeat from the stall sweep
  or the watcher updates its line instead of adding one.
- The list shows the newest 20 lines and a count of the rest.
- Each attach writes one Activity row.

When the cause closes, its symptoms close with it. A symptom whose task still fails afterwards is raised as itself.

**What may attach** is an allow-list in `causeFor`'s table, and a repo test reads it:

- Stuck stalls and waits-on status cards;
- a gate hold (§4);
- a write inside another task's claim, on a path that is neither sensitive nor a guardrail;
- a proposal of kind `workspace` (§5).

Everything else keeps its own card, including any new kind.

| Cause                                                                                                  | Opens when                                                                                                                                                                                                                                           | Symptoms that attach                                                                                                                                         | Closes when                                                                                                       | Card                                                                                                              |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Failed run.** The failed run's own Task failed card; `causeFor` finds it by run id; its fold key is unchanged | the failure card exists                                                                                                                                                                                                                              | a queued run's Stuck stall whose `dependencyRunId` is that run **and** whose run has an open failure card (`dependencyRunId` is set for any dependency wait), and the waits-on cards behind it | the failure card closes (a retry or cancel already closes it)                                                        | the failure card gains "Holding up: N tasks", and Retry Dependency moves onto it                                  |
| **Folder** (`cause:folder:<projectId>`)                                                                | a gate hold on others' files lasts 15 minutes; or a third write inside another task's claim lands within an hour; or any `workspace` proposal arrives. It opens with the holds and writes that tripped it already attached                            | gate holds (§4), claim writes off sensitive and guardrail paths, `workspace` proposals                                                                        | an hour passes with no hold, no claim write and no new workspace ask, and no workspace ask on it is unanswered; or the project's workspace setting changes; or the builder answers it  | "Ampsio's shared folder is holding 6 tasks": whose files, which tasks, how many asked for a copy, and why          |
| **Gate crash** (`cause:gate-infra:<projectId>`)                                                        | two runs' gates fail with the same infrastructure signature (§4) within an hour                                                                                                                                                                      | gate failures with that signature                                                                                                                             | two gates of the project pass, the held runs' timed reruns included                                                | "Ampsio's gate keeps crashing: server conn crashed? (5 runs)": the line, the runs, Run Gate Again                 |

The folder and gate-crash causes are the builder's, under the roadmap's §1 row 6 (your hands): the fix is a
command, a setting or the workspace call. The failed-run cause keeps the decider its card has today. Pushing works
like this:

- A cause card is pushed when it opens.
- Attached symptoms never push it again.
- A cause that reopens within 24 hours of closing is not pushed again.
- The roadmap's one re-push after 24 hours still applies.

## 4. Charge a failure to whoever caused it

Today a shared folder's gate that fails only on files another live task left **uncommitted** waits, with no attempt
used:

- `holdForForeignFiles` in `runner/runner.ts`, with the owner from `runner/gate-foreign-owner.ts`;
- the hold never applies to a timeout.

This replaces that check with one ordered, pure table, `gateBlame`. The first row that matches wins.

| #   | The failing step                                                                                                                     | Blame         | What 10db does                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | names a file the run changed (`touchedBy`)                                                                                           | own           | as today: a send-back that uses an attempt                                                                                                                                                                                                                                                |
| 2   | names only files that a run able to settle them claims (`foreignOwner`, `CAN_SETTLE` as built), committed or not                     | foreign(live) | hold, no attempt. The failing lines go to the owner's task as a fix line on its next step. The hold ends when `foreignOwner` returns null, as `waitForForeignFiles` does. A queued, held or verifying run is never an owner                                                               |
| 3   | names only files whose last writer is another task whose latest gate after that write passed                                         | own           | the files were good when their writer finished, so this run's change broke them (through a type or an import): charged at once. This is the evidence rule `outsideTheBatch` uses at ship (`delivery/ship.ts`)                                                                             |
| 4   | names only files no live run owns, and no gate passed with them (shared folder)                                                     | unowned       | 10db files one fix task for the project naming the files and failing lines (one per failure signature; a repeat attaches to it), attaches the run to the folder cause, and holds with no attempt. The hold ends when that fix task lands or is cancelled; then the gate runs again and the table is read afresh |
| 5   | names only files the base changed since the run started (separate copy or worktree)                                                  | base          | as built for a red base                                                                                                                                                                                                                                                                   |
| 6   | names no file, and the output matches an infrastructure line (a lost database connection, a crashed type checker, a killed process) | infra         | rerun once, no attempt. Second time: if another run of the project failed with the same signature within the hour, attach to the gate-crash cause and hold, rerunning every 15 minutes. Otherwise own                                                                                    |
| 7   | a timeout                                                                                                                            | infra only by row 6's two-run rule | a single run that times out twice is charged as its own (its change may hang a test), as the built hold already treats timeouts                                                                                                                                                             |
| 8   | anything else, or output that can't be read                                                                                          | own           | as today                                                                                                                                                                                                                                                                                  |

Rows 2 to 4 apply only in the project's own folder, where the built hold applies. In a separate copy, other tasks'
files reach a run only through the base (row 5). Rows 6 and 7 apply everywhere. The infrastructure lines are a new
short table in `delivery/` that stage 2 creates. `ci-failure-class.ts` sorts by check name against the base and
has no line table to share. Stage 2's pure test feeds it the real tails from §1.

**Ship gates** read the same table. The built `gateFailureAction` takes a boolean `outside`. It now takes the blame:

| Blame         | Ship gate action                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------- |
| own           | fix task, as built (`outside` false)                                                                |
| foreign(live) | hold the ship until no owner is left, then read again                                               |
| unowned       | the project fix task from row 4, and hold; never Out of Moves for "outside twice"                   |
| base          | rerun once, then as built (`outside` true)                                                          |
| infra         | row 6; never Out of Moves for "outside twice"                                                       |

A Workbench pass's batch and a local-copy batch lose their `eligible` exclusion and get the fix task too
(tsk_01a21f6d-3177).

**Hold details**, for stage 2's plan:

- **Row 2's end.** An uncommitted path's hold ends as built: the path is committed or reverted, or no owner is
  left. A committed path's hold ends when the owner commits to that path again, or no owner is left. It doesn't end
  at the first poll just because the path is no longer uncommitted.
- **Row 3's proof.** Row 3 applies only when no other run has written in the folder since the writer's passing
  gate. Otherwise the passing gate proves little (a third lane's change, or a gate scoped to its own files by
  #1214), and the failure falls to row 4.
- **Row 4 after its fix task.** A landed fix task's passing gate makes row 3 decide. A cancelled or failed fix task
  leaves its signature on the folder cause, with no new task and no rerun, until the named files change.
- **Before stage 3.** Stage 2 ships its holds before the cause cards exist. Until then, a hold with no open cause
  posts today's gate-held notice.

Folded in: tsk_01a21754 (held on one card, resumes when the base moves), tsk_01a234a8 (a held gate costs no
attempt), tsk_01a234a1-46d4 (the hold names who left the files).

## 5. Misfiled kinds

- **A write inside another task's claim** (`watcher/watcher.ts`, the single card and the bulk card, both
  `decidedByBuilder(Guardrails)` today) is the builder's only on a sensitive or guardrail path, as a write outside
  every claim already is (roadmap §3, row 1). Otherwise it is a notice and attaches to the folder cause.
- **A request for a different workspace** is a project setting, not a task. Such a request asks for a copy, a
  pinned checkout or a 10db-managed source. It gets its own `ProposalKind.Workspace`:
  - The `propose` tool's text tells lanes to use it.
  - It always attaches to the folder cause, opening the cause if none is open, as a count with the lane's reason.
    It never becomes a task.
  - A lane that files one as `new_task` is caught on its second try by the Not Now overlap rule (#1221), and on its
    first by the judge's "inside the goal" question (tsk_01a220a8) once that acts.
  - A run whose prerequisite only the workspace setting can satisfy waits on the folder cause instead of running as
    a task (tsk_01a234a9-75f3). It is released, with a note to its lane, when the cause closes or the setting
    changes. The lane then carries on, or fails and says what it still lacks.
- **A radar report** keeps its card, because the builder asked for the run. It is titled by its brief, not its URL.

## 6. Agent first, for what you delegated

Two things are true today:

- **Delegation** (`inbox/delegation.ts`, decision 2026-12-01) lets an agent's answer count on three kinds
  (acceptance, Try It, plain reads) while a window is open. The card is still in Open and pushed meanwhile.
- **Without any delegation**, agents already answer failed-run and proposal cards. Only the Unproven out-of-moves
  card refuses them (`inbox/service.ts`).

This spec changes four things:

- **Refusals.** On a failed-run card, Spend More Attempts, Change the Task and Abandon refuse an agent, delegation or
  not. Later and Retry stay open to agents, as today. Proposals are unchanged with delegation off.
- **Two delegable kinds.** `proposal` and `failed_run` join `DelegableCard`, so they can be held for an agent.
- **Held for the agent.** A card that delegation covers is raised as a normal Open card with a `heldForAgentUntil`
  20 minutes ahead. Open and push skip it until then. `findOpenByFoldKey` still finds it, so no raiser files a
  second one. The hold is set only while an agent is on duty, and only when the card's recommended answer is one an
  agent may give. On duty means `tendb inbox --with-agent` was called in the last 5 minutes; the call is the
  heartbeat.
- **Sent up.** The agent answers, or sends the card up with one line saying why it is yours
  (`tendb inbox send-up <id> "<why>"`). A send-up, the 20 minutes ending, or the delegation window ending clears
  the hold. The card then shows in Open and is pushed, with the agent's line.

Also: a batch fix task from the CLI (`tendb batch fix <batchId>`), the CLI gap that left a Didn't ship card for the
builder (tsk_01a2340e's log).

Unchanged: a sensitive, judged or limit read card; Feedback; a held Merge; a guardrail change; every card with
delegation off. These reach the builder at once, as the roadmap's §2 promises.

## 7. Cards that check themselves

- **The picture sign-in card.** Today the sign-in is checked at daemon start, on a change to the app address or dev
  login, and daily (`pictures/sign-in-schedule.ts`). While the card is open, the same check runs every 15 minutes.
  That check may start the app, as the daily one does. The card's text says "checked again every 15 minutes".
- **The recommended answer is a cause card's first button**, and it does the whole thing: Retry Dependency on a
  failure card holding tasks; Open Settings › Workspace on the folder cause. This is #953's grammar. The inbox e2e
  checks it on the cause card.

## 8. Stages

| Stage | Size    | What                                                                                                                                                                                                                                       |
| ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Feature | The cause seam (`causeFor`, the allow-list, idempotent attach, close with the cause) and the failed-run cause. Claim writes off sensitive and guardrail paths become notices. The radar title.                                               |
| 2     | Core    | `gateBlame` for lane gates and ship gates; the extended hold, the evidence rule and the project fix task; the infra table and timed reruns; pass and local-copy batches get the fix task. It is recovery and delivery: its plan needs a state table for the hold (owner lands, cancelled, restarted, retried, commits again; fix task lands, cancelled, fails; cause closes; daemon restart). |
| 3     | Feature | The folder and gate-crash cause cards; `ProposalKind.Workspace` and the `propose` text; prerequisites waiting on the folder cause.                                                                                                       |
| 4     | Core    | Agent first (§6), if §9 still shows 5 or more delegable cards a day reaching Open. Its plan needs a state table for the hold (answer, send-up, timeout, window ends, heartbeat lapses, restart, card refresh, withdrawal).               |
| 5     | Small   | The sign-in recheck while its card is open.                                                                                                                                                                                                 |

Filed in 10db: stage 1 `tsk_01a2379d-b178`, stage 2 `tsk_01a2379d-b28a`, stage 3 `tsk_01a2379d-b394`, stage
5 `tsk_01a2379d-b48a`. Stage 4 is filed only if §9 calls for it.

Order: 1, 2, 3, measure, then 4. Stage 5 runs at any time. Each Core stage gets its own index and cards.

Tests follow `.claude/rules/testing.md`:

- `gateBlame`, the infra lines and the attach allow-list are pure tables.
- Stage 2's hold is recovery, so it gets one real-git test: the evidence rule charging a run that broke another's
  file, and a hold ending when its owner stops.
- The rest extends the `loop` and `inbox` e2e flows: a stuck task behind a failed one, and a folder cause with two
  attached tasks.

**Running beside other work.** The Ampsio QA session is fixing the folder itself:

- #1214 scopes Ampsio's check-changed to a lane's own branch;
- #1222 puts a retried run's files back only when it starts.

Those make a cause fire less often; this spec changes what you see when one does, so neither waits on the other.
Ampsio's workspace setting is the builder's and is not changed here.

## 9. How we'd know it worked

`~/Agents/notes/10db/inbox-noise/measure.sh` gains four daily counts, from `inbox_items` and Activity:

| Count                                                                                                  | Aim                         | Today            |
| ------------------------------------------------------------------------------------------------------ | --------------------------- | ---------------- |
| Cards reaching Open                                                                                    | under 20 a day              | 87               |
| Delegable cards reaching Open; this one decides stage 4                                                | under 5 a day               | 8 in the replay after stages 1 to 3 |
| Holds that ended charged to the run, as a share of all holds (rows 3 and 7, or a reread after a hold) | known, and falling          | not yet counted  |
| Agent answers of Spend More, Change the Task or Abandon                                                | 0                           | 8                |

## 10. Per provider

- **Causes, attaching, holds, blame, the infra table, the sign-in recheck and notices** are 10db's own. They behave
  the same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan. The gate is the
  project's own command on every provider.
- **A routed fix line, the project fix task and a batch fix task** run on the project's account, like every lane.
- **`ProposalKind.Workspace`** is offered through the same `propose` tool to Claude and Codex lanes.
- **The coordinating agent** is any Claude Code or Codex session using the 10db-task CLI. Delegation, the heartbeat,
  the hold and Send Up don't depend on its provider.
- **The judge's "inside the goal" question** (§5) needs a Decisions account. On a plan-only project it is asked in a
  one-shot session on the project's account (roadmap §10, built). Until it acts, the overlap rule catches repeats,
  and a first `new_task`-shaped request is a card, as today.

## 11. Sources

The live database, read-only, at 2026-12-02 16:13Z: `inbox_items`, `tasks` and `projects`. The coordinator's ledger,
`~/Agents/notes/10db/2026-12-02-10db-da-ledger.md`.

Code:

- `watcher/watcher.ts`;
- `stalls/rules.ts`;
- `runner/runner.ts`, `runner/gate-foreign-owner.ts` and `runner/gate-foreign-hold.ts`;
- `delivery/gate-failure-action.ts`, `delivery/gate-failures.ts`, `delivery/ship.ts` and
  `delivery/ci-failure-class.ts`;
- `inbox/delegation.ts`, `inbox/service.ts` and `inbox/sign-in-card.ts`;
- `pictures/sign-in-schedule.ts`;
- `radar/report-notice.ts`.

The audit: `~/Agents/notes/10db/2026-12-02-inbox-audit.md`.
