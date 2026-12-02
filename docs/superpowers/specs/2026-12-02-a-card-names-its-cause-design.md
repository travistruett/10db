# A card names its cause

**Status:** designed on 2026-12-02; nothing built. **Size:** a roadmap of five stages; each is sized in §8 by its own
code. **Amends:** `2026-11-27-what-reaches-the-builder-design.md` (the cards roadmap), whose §1 to §3 stand.

## Brief

**What changes for you.** When something breaks underneath the work, you get one card about the breakage, not one
card per task that tripped on it:

- **A failed prerequisite** carries the tasks stuck behind it. Their "Stuck: waits for a task that failed" cards
  stop.
- **A broken shared folder** is one card per project. It lists the held tasks, whose files hold them, and the
  agents' requests for a copy, counted rather than carded.
- **A gate that keeps crashing** (timeouts, a dropped database connection, a type checker that dies) is one card
  per project.

A task's "Task failed" card then means the task's own work failed. A gate that fails on files the run didn't write
costs no attempt. The run waits, the failure goes to the task that owns those files, and it is charged only if it
outlives that owner. When you let an agent answer a kind of card, that card goes to the agent first and reaches you
only if the agent sends it up, with its reason, or leaves it for 20 minutes.

**What it buys.** On the last day (189 cards), about 85 came from one broken shared folder in Ampsio and about 99
reached your Open list only for an agent to answer them. Replayed under this spec with delegation on, about 30 would
have reached you, not about 130; 19 of those are watchpoints, which leave once the watchpoint judge (built, in
shadow) acts, leaving about 10, nearly all yours (§2).

**What could go wrong, and how we'd know.**

- _A task's own bug is hidden as someone else's._ A run that broke another file through a type or an import is
  held, not sent back. The hold ends when that file's owner lands or is gone; if the failure is still there, it is
  charged to the run. Activity shows each hold with its reason.
- _A real decision sits under a cause card._ A cause card takes only symptoms: Stuck, Task failed on another
  task's files, a gate crash, a write inside another task's claim, a request for a different workspace. A product
  question, a guardrail path or anything sensitive keeps its own card. A repo test lists what may attach.
- _An agent sits on a card of yours._ Only kinds you delegated go to the agent first. The hold is 20 minutes, and
  the card is pushed to you when it ends. The §1 categories of the roadmap can't be delegated beyond what
  delegation allows today.

**Calls you might disagree with** (cost if wrong).

1. **Agent first reverses one line of 11-27** ("raised at once"), only for kinds you delegated. Cost: a card the
   agent sends up reaches you up to 20 minutes late.
2. **A write inside another task's claim stops being a Guardrails card** unless the path is sensitive or a
   guardrail. 29 came yesterday; all 29 were answered Keep It. Cost: a lane overwrites a file another lane is
   still editing, found later by that lane's gate or merge instead of by a card.
3. **Spend More Attempts stays yours.** With failures on others' files no longer charged, out of moves means the
   task's own work failed four times, and that is money and scope. An agent may answer Later, Retry (once the cause
   is gone), Not Now and Keep It, never Spend More.
4. **Stage 4 (agent first) runs only if it is still needed.** After stages 1 to 3, the measure in §9 is taken for
   three days. If fewer than 5 cards a day reach Open only for an agent to answer them, stage 4 is cut.

**Needed from you.** Nothing. Ampsio's choice between a shared folder and separate copies is separate. This spec
works either way, and with copies most of the shared-folder cause simply never fires.

---

## 1. What the last day showed

189 cards, 2026-12-01 16:12Z to 2026-12-02 16:12Z, for 10db, Ampsio and orgtools, read from `inbox_items`.

| Where they went                                                                     | Cards |
| ----------------------------------------------------------------------------------- | ----- |
| Activity only: rule-decided status (waits-on 19, stuck 13, pr-checks 9, other 8)    | 49    |
| Reached Open, then answered by an agent                                             | 99    |
| Answered by the builder                                                             | 19    |
| Closed by themselves, unanswered                                                    | 15    |
| Still open at the read                                                              | 12    |

The 99 an agent answered:

| Kind                                   | Cards | Agent's answer          | Cause                                                       |
| -------------------------------------- | ----- | ----------------------- | ----------------------------------------------------------- |
| Stray write (29 inside another's claim) | 33    | Keep It (29), Trust (4) | Shared folder: lanes write files in each other's claims     |
| Proposal                               | 22    | Not Now / reject (20)   | 17 ask for "a 10db-managed copy / checkout / source"        |
| Watchpoint (10db)                      | 19    | Looks right             | The watchpoint judge is built and still in shadow            |
| Task failed (out of moves)             | 15    | Spend More, Later       | About 10 failed on others' files, base conflicts or crashes |
| Other (acceptance, branches, ceiling)  | 10    | various                 | mixed                                                       |

The failures charged to a task that weren't its own: other lanes' committed E501s in `review/transitions.py`;
another lane's uncommitted edits; a base conflict 10db reports as `not_merged`; generated files over the line-merge
limit; a mypy INTERNAL ERROR; one pgbouncer "server conn crashed?"; four 30-minute gate timeouts while other lanes'
changes widened the checks to eight apps. Each used an attempt. At four, each raised Out of Moves.

Of the about 130 cards that reached Open, about 5 needed the builder: a product question, a plan, a scope change, the
workspace call, and the radar report. About 5 more are acceptance sign-offs the builder may want.

## 2. Replay under this spec

| Today                                                     | Under this spec                                        |
| --------------------------------------------------------- | ------------------------------------------------------ |
Of the about 130 cards that reached Open (99 agent-answered, 19 builder-answered, 12 still open):

| Today                                                          | Under this spec                                    | Left in Open |
| -------------------------------------------------------------- | -------------------------------------------------- | ------------ |
| 29 claim writes                                                | notices attached to the folder's cause             | 0            |
| 17 copy proposals, plus 1 open                                 | a count on the folder's cause card                 | 0            |
| about 13 failures on others' files or crashes (3 still open)   | holds and routes; one gate-crash cause             | 0            |
| 2 open Stuck cards behind failed prerequisites                 | a line on the prerequisite's failure card          | 0            |
| 1 picture sign-in card, already fixed                          | closes at its next recheck                         | 0            |
| 1 Didn't ship on a fixable failure inside the batch            | its fix task starts                                | 0            |
| about 24 other agent answers; 12 builder reads and acceptances | delegable kinds, so with the agent first           | 0 to 36      |
| 19 watchpoints                                                 | the watchpoint judge, once it leaves shadow        | 19, then 0   |
| the rest: product, plan, scope, workspace, radar               | unchanged                                          | about 10     |
| **about 130**                                                  |                                                    | **about 30 with delegation on, 10 once the judge acts** |

Without delegation on, add about 36. Stages 1 to 3 alone remove about 64.

## 3. Causes

A **cause** is a fact 10db holds that explains several symptoms: a failed run that others wait on, a shared folder
whose files fail other tasks' gates, a gate whose infrastructure fails. It is stored as an ordinary Inbox card with
a fold key of `cause:<kind>:<subject>`. It is not a new table: a card already has a fold key, a detail and the
Activity history.

A **symptom** is a card that a raiser would file today. Before filing, the raiser asks
`causeFor(projectId, symptom)`. With an open cause card, it attaches instead: one line in the cause card's detail
(task, what happened, since when) and an Activity row, written in the same transaction. No card of its own is
raised. When the cause closes, its symptoms close with it. A symptom whose task outlives the cause and still fails
is raised as itself, then.

Three causes in v1, each chosen from §1:

| Cause (fold key)                    | Opens when                                                                                                                                        | Symptoms that attach                                                                                                                                    | Closes when                                                     | Card                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `cause:failed-run:<runId>`          | is the failed run's own Task failed card, its fold key unchanged; no new card                                                                     | a queued run's Stuck stall whose `dependencyRunId` is that run (`stalls/rules.ts`), and the waits-on status cards behind it                               | the failed card closes (its retry or cancel already does this)  | the failure card gains "Holding up: N tasks", and Retry Dependency moves onto it                 |
| `cause:folder:<projectId>`          | a shared folder holds two runs' gates on others' files for more than 15 minutes, or a third claim write in an hour lands in another task's claim | gate holds (§4), writes inside another task's claim that are neither sensitive nor guardrail paths, proposals of kind `workspace` (§5)                 | no hold, no foreign write and no new workspace ask for an hour | "Ampsio's shared folder is holding 6 tasks": whose files, which tasks, how many asked for a copy |
| `cause:gate-infra:<projectId>`      | the same infrastructure signature (§4) fails gates of two runs within an hour                                                                     | a gate failure with that signature                                                                                                                      | the project's next two gates pass                               | "Ampsio's gate keeps crashing: server conn crashed? (5 runs)": the line, the runs, Run Gate Again |

A cause card is the builder's when nothing settles it by rule. The folder and gate-infra causes are yours, under §1
row 6 (your hands): the fix is a command, a setting or a workspace call. It is raised once, pushed once, and never
re-pushed for attached symptoms. A failed-run cause keeps the decider it has today.

**What may never attach** (a repo test reads the list from `causeFor`'s table): a question, a product proposal, a
read or edit permission card, a guardrail or sensitive path, an acceptance card, a watchpoint, a money card. They
keep their own cards.

## 4. Charge a failure to whoever caused it

Today a gate held by another task's **uncommitted** files waits with no attempt used (`holdForForeignFiles` in
`runner/runner.ts`). This extends who is blamed, in one pure table, `gateBlame(failure, run)`. It returns `own`,
`foreign(owner)`, `base` or `infra(signature)`:

| The failing step names                                                                                          | Blame                 | What 10db does                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a file the run changed (`touchedBy` in `delivery/gate-failures.ts`)                                             | own                   | as today: a send-back that uses an attempt                                                                                                                               |
| only files another live task changed, committed or not                                                          | foreign(owner)        | hold, no attempt. The failure goes to the owner's task as a fix line on its next step (the route an agent made by hand for the page-two matcher). Attach to the folder cause |
| only files the base changed since the run started                                                               | base                  | as built for a red base: wait for the base to move                                                                                                                       |
| no file, and the output matches an infrastructure line: a timeout, a lost database connection, a crashed tool | infra(signature)      | rerun once with no attempt; the second time, attach to the gate-infra cause and hold                                                                                     |
| anything else, or the output can't be read                                                                      | own                   | as today                                                                                                                                                                 |

**The hold ends** when the owner's task lands, is cancelled or goes idle for a day. The gate then runs again. If it
fails the same way (same `failureSignature`) with the owner gone, it is charged to the run as its own. That is the
guard against a run whose change broke another file through a type or an import.

The infrastructure lines are a short list kept beside `ci-failure-class.ts`, which already sorts CI failures into
ours, the base's or flaky. The two share their line table. A stage-2 test feeds the table the five real tails from
§1.

Ship gates take the same table through `gateFailureAction`'s `outside` input. A Workbench pass's batch and a
local-copy batch get the automatic fix task too (tsk_01a21f6d-3177), so "Didn't ship" on a fixable failure inside
the batch starts its fix instead of carding.

Folded in: tsk_01a21754 (held on one card, resumes when the base moves), tsk_01a234a8 (a held gate costs no
attempt), tsk_01a234a1-46d4 (the hold names who left the files).

## 5. Misfiled kinds

- **A write inside another task's claim** (`watcher.ts`, `decidedByBuilder(Guardrails)`) is the builder's only for a
  sensitive or guardrail path, as a write outside every claim already is (roadmap §3, row 1). Otherwise it is a
  notice and attaches to the folder cause.
- **A request for a different workspace** (a copy, a pinned checkout, a 10db-managed source) is a project setting,
  not a task. It gets its own `ProposalKind.Workspace`. The `propose` tool's description tells lanes to use it, and
  it attaches to the folder cause as a count with the lane's reason. It never becomes a task. A lane that files one
  as `new_task` is caught by the Not Now overlap rule (#1221) on its second try, and the judge's "inside the goal"
  question (tsk_01a220a8) catches the first once it acts. A prerequisite only the builder can satisfy waits on that
  cause card instead of running as a task (tsk_01a234a9-75f3).
- **A radar report** keeps its card (the builder asked for the run) but is titled by its brief, not its URL.

## 6. Agent first, for what you delegated

Delegation today (`inbox/delegation.ts`, decision 2026-12-01) lets an agent's answer count on three kinds while a
window is open. The card is still in Open and pushed meanwhile. This adds:

- **Held for the agent.** While a delegation window covers a card, the card is raised in a `with_agent` state for up
  to 20 minutes. It is not in Open and not pushed, and Activity shows it as "with the agent". The 10db-task CLI lists
  such cards (`tendb inbox --with-agent`).
- **Sent up.** The agent answers the card or sends it up with one line saying why it is yours
  (`tendb inbox send-up <id> "<why>"`). Sent up or unanswered at 20 minutes, the card moves to Open and is pushed,
  with the agent's line on it. No other change to the card.
- **Two kinds added** to `DelegableCard`: `proposal` (Accept stays limited to proposals inside the task's goal; a
  product proposal still needs the builder) and `failed_run`, whose agent answers are limited to Later and Retry.
  Spend More Attempts, Change the Task and Abandon stay the builder's.
- **A batch fix task from the CLI** (`tendb batch fix <batchId>`), the one CLI gap that left a Didn't ship card for
  the builder (tsk_01a2340e's log).

Unchanged: a sensitive, judged or limit read card; Feedback; a held Merge; a guardrail change; and every card with
delegation off. Those reach the builder at once, as the roadmap's §2 promises.

## 7. Cards that check themselves

- **The picture sign-in card** rechecks every 15 minutes while it is open, by running the project's dev login once.
  Today it closes only when a later picture succeeds. Yesterday's card stayed open for hours after the fix.
- **Every builder card's recommended answer is its first button.** It does the whole thing in one tap: Retry
  Dependency on a failure card holding tasks; Open Settings › Workspace on the folder cause. This is #953's grammar,
  checked by the inbox e2e flow on the cause card.

## 8. Stages

| Stage | Size    | What                                                                                                                                                                                                       |
| ----- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Feature | The cause seam (`causeFor`, attach, close with the cause) and its first cause: a Stuck stall behind a failed run attaches to its failure card. Claim writes off sensitive/guardrail paths become notices. Radar title. |
| 2     | Core    | `gateBlame` and the extended hold (recovery: what a run is charged for). One pure table test, using the §1 tails; one real-git test of the hold ending with the owner gone and the failure charged.                       |
| 3     | Feature | The folder and gate-infra causes; `ProposalKind.Workspace`; ship gates use `gateBlame`; local-copy and pass batches get the fix task.                                                                        |
| 4     | Core    | Agent first (§6), only if §9's measure after stage 3 still shows 5 or more agent-answered Open cards a day.                                                                                                |
| 5     | Small   | The sign-in recheck; recommended-first buttons on the cause cards.                                                                                                                                         |

Order: 1, then 2 and 3, then measure, then 4. Stage 5 runs whenever. Each Core stage gets its own index and cards.
Tests follow `.claude/rules/testing.md`: `gateBlame` and the may-never-attach list are pure tables; stage 2's hold is
recovery and gets its real-git test; the rest extends the `loop` and `inbox` e2e flows (a stuck task behind a failed
one, a cause card with two attached tasks).

**Running beside other work.** The Ampsio QA session is fixing the folder itself (#1214 scopes Ampsio's
check-changed to a lane's own branch; #1222 puts a retried run's files back only when it starts). Those shrink how
often a cause fires; this spec changes what you see when one does. Neither waits on the other. Ampsio's workspace
setting is the builder's and is not changed here.

## 9. How we'd know it worked

`~/Agents/notes/10db/inbox-noise/measure.sh` gains three counts, read daily from `inbox_items` and Activity:

- **Open cards a day**, and the share only the builder could answer (aim: over 80%, from about 5%).
- **Open cards answered by an agent** (aim: under 5 a day, from 99). This one decides stage 4.
- **Charged failures that later turned out to be another task's**, counted when a hold's owner is the same task the
  failure was routed to (aim: 0).

## 10. Per provider

- **Causes, attaching, holds, blame and notices** are 10db's own. They behave the same on a Claude plan, Claude
  through Bedrock or an API key, and a ChatGPT/Codex plan. The gate is the project's own command on every provider.
- **Routing a foreign failure to its owner** adds a line to that task's next step, which runs on the project's
  account like every lane.
- **The coordinating agent** is any Claude Code or Codex session using the 10db-task CLI. Delegation, the hold and
  Send Up don't depend on its provider.
- **The judge's "inside the goal" question** (§5) needs a Decisions account. On a plan-only project it is asked in a
  one-shot session on the project's account (roadmap §10, built). Until it acts, the overlap rule catches repeats
  and the first request is a card, as today.

## 11. Sources

`inbox_items`, `tasks` and `projects` in the live database, read-only, 2026-12-02 16:12Z. The coordinator's ledger
`~/Agents/notes/10db/2026-12-02-10db-da-ledger.md`. Code: `watcher/watcher.ts` (claim writes), `stalls/rules.ts`
(Stuck on a failed dependency), `runner/runner.ts` (`holdForForeignFiles`), `delivery/gate-failure-action.ts`,
`delivery/gate-failures.ts`, `delivery/ci-failure-class.ts`, `inbox/delegation.ts`, `inbox/sign-in-card.ts`,
`radar/report-notice.ts`. The audit: `~/Agents/notes/10db/2026-12-02-inbox-audit.md`.
