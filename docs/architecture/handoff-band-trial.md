# Checkpoint-aware handoffs and the trial that picks their band

**Status:** the band, its checkpoints and the measures are built; the trial that compares bands is designed, not run.

## Brief

**What changes for the builder.** Nothing new ships with this note. It writes down how a lane on a large window
decides when to hand off, what the note it leaves carries, and how 10db will compare three handoff rules on real
tasks, so the choice of rule rests on numbers and not on a guess.

**What it buys.** A handoff costs the next session a lot of re-reading. Handing off at a clean commit or a
recorded plan, not in the middle of work, is meant to make that cost smaller. The trial says whether that holds,
and which band is worth keeping.

**What could go wrong, and how we'd know.** A band that saves tokens by pushing work into more send-backs would
look cheap and be worse. The decision rule below refuses such a band: tokens count only where the first-pass
review rate and the rework are no worse than the control's. This note could also misdescribe built behaviour; each
claim in "When a lane hands off" names the file that holds it.

**Calls you might disagree with.**

1. The design lives here, in `docs/architecture/`, not in `docs/superpowers/specs`: that folder is gitignored, and
   specs now live outside the repository (`decisions/2026-12-07-specs-and-research-live-outside-the-repository.md`).
2. The trial covers Claude lanes only. A Codex lane runs the percent rule and hands off only when 10db asks.
3. The coordinating session runs every measurement; a lane cannot read transcripts or run the pinned Claude Code.
4. Review, plan review and QA steps have no checkpoint. That is a known gap, listed under follow-ups, to be
   decided from trial data.

**Needed from the builder.** Nothing. A controlled run that spends money states its cost first and takes a cap
(`decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`).

## When a lane hands off

All of this is built unless marked designed.

### The band

A band has three lines, in tokens of context (`BAND_ARMS`, `packages/contracts/src/handoff.ts`):

| Arm       | Soft | Firm | Stop |
| --------- | ---- | ---- | ---- |
| `control` | 300k | 380k | 400k |
| `a`       | 200k | 300k | 400k |
| `c`       | 400k | 450k | 500k |

A band runs only when all of these hold (`takesBand`, `apps/daemon/src/runner/band.ts`, and `chooseBand` in the
runner): the workstream's arm names a band, the project has tuned nothing (`learnsBand`: its pair is still 30/40),
the window is at least `BAND_MIN_WINDOW_TOKENS` (800k) and the task is no Workbench pass. Otherwise the percent
rule runs as it always has. A briefed session's lines sit at least `BAND_BRIEFING_MARGIN_TOKENS` (50k) past its
first reading and are never below one another (`bandLines`), so a continuation is not stopped on its first reading.

### The state machine

`bandStep` in `band.ts` is a pure table over `below`, `banded`, `asked`, `firm`, `kept`, `stopping` and
`handing_off`. A reading only raises the state.

- **Past soft:** no nudge yet. The session waits for a checkpoint. At the next one it gets `bandSoftNudge`
  (`apps/daemon/src/briefing/prompts.ts`): call `write_handoff` and end the turn.
- **Past firm:** a firm nudge goes at once, from `below`, `banded` or `asked`, and it offers `keep_context`
  (`bandFirmNudge`). `keep_context` is answered once per conversation: the reason is stored in
  `sessions.keep_reason`, the workstream goes back to running, and a resumed conversation copies the reason so it
  cannot keep twice. A second ask is refused (`BAND_KEPT_BEFORE`).
- **At stop:** the stop nudge goes (`HANDOFF_FIRM_NUDGE`, "call write_handoff now"), whatever the session said
  before, and `keep_context` is refused.
- **A turn that ends with no handoff after a request:** from `asked` only, it gets the firm nudge
  (`turnEndNudge` in `runner.ts`).
- **A handoff written, or an account handoff:** the band answers nothing more (`write_handoff` and `account`
  events).

A resumed session rebuilds its state from its first reading and its `keep_reason` (`restoredBand`), so one that
was asked before a restart waits for its next checkpoint again.

### Checkpoints

`CheckpointKind` has two members.

- `commit`: fired by the commit tool (`apps/daemon/src/mcp/tools.ts`, after a new commit that was not already
  committed). It counts only when the lane has nothing of its own left uncommitted (`reachCheckpoint` in
  `runner.ts`, through `claimedChanges`).
- `plan`: fired when a build step that plans first records its plan through `complete_step` (`tools.ts`, the
  `PLAN_RECORDED` answer). Only such a step ends a unit of work its session goes on from; any other
  `complete_step` records a finished step, which a fresh session would have to do again.

A gate result is not a checkpoint: the gate runs after the session ends.

### By role

| Step role     | Tools     | Checkpoint that ends it early                  | Lines that apply                 |
| ------------- | --------- | ---------------------------------------------- | -------------------------------- |
| `implement`   | edit      | a clean `commit`; a `plan` when it plans first | soft at a checkpoint, firm, stop |
| `plan`        | read-only | none                                           | firm and stop                    |
| `plan_review` | read-only | none                                           | firm and stop                    |
| `review`      | read-only | none                                           | firm and stop                    |
| `qa`          | read-only | none                                           | firm and stop                    |

Every role but implement is read-only (`REVIEW_ROLES` and `ToolAccess` in `packages/contracts/src/states.ts`). A
read-only session cannot commit, and its `complete_step` is no checkpoint, so it stays `banded` until the firm
line and the soft line never nudges it.

At firm and stop, a read-only step gets the same words as an edit step: the band sends `bandFirmNudge` or
`HANDOFF_FIRM_NUDGE` whatever the role (`askNow` in `runner.ts`). `HANDOFF_NUDGE_READ_ONLY` ("hand off what you
have found so far, start no new checks") reaches a read-only step only on the percent rule's soft ask and an
account's ask (`requestHandoff`); the band never sends it.

**Known gap, designed not built.** A review can reach 380k mid-way and be asked to hand off at an arbitrary point,
which is the costly place the band exists to avoid. A candidate is a checkpoint after a review's findings are
drafted. It is not built, and not specified further here: the trial's data on read-only steps decides whether it
is worth a change (follow-up 2).

### Handoffs the band does not rule

Account-limit, merge-conflict and park handoffs bypass the band. From an account's ask on, the percent rule's
words tell the handoff (`rulingBand` returns null when the cause is `account`, `runner.ts`); a conflict handoff
goes to the merge step and a park handoff waits behind a claim or a prerequisite.

## What the handoff note carries

The note replaces the conversation, so the next session starts from it alone. The agent writes `HandoffInput`
(`packages/contracts/src/handoff.ts`):

| Part          | Holds                                                                       |
| ------------- | --------------------------------------------------------------------------- |
| `objective`   | `task`, `acceptanceCriteria`, `nonGoals`                                    |
| `progress`    | `done`, `notDone`, `nextAction`                                             |
| `codeState`   | `uncommittedSummary`                                                        |
| `reasoning`   | `decisions`, `tradeOffs`, `rejected`                                        |
| `validation`  | `checks` (command and result), `environmentProblems`                        |
| `continuity`  | `blockers`, `pendingQuestions`, `backgroundJobs`, `notes`                   |
| `orientation` | optional: up to 12 `files`, each a path and a `why` of up to 200 characters |

That is the six parts plus `orientation`, which names what the next session should read first so it does not hunt
for it. 10db adds what the agent cannot be trusted to remember, as the `HandoffDto` row: `gitHead`,
`gitChangedFiles` and `gitCommits`, plus `cause` (`HandoffCause`: `context`, `band`, `account`, `park`,
`conflict`, `compaction`, `unasked`).

**What the note costs, and how the trial reads it.** A note that carries too little makes the next session
re-read; one that carries too much costs tokens on every call. `sessions.reorient_calls` measures the first:
on a continuation, the calls before its first edit, commit or `complete_step` that was not refused
(`isReorientAct`, `runner/handoff-measures.ts`; `docs/architecture/db-storage.md`, "Handoff measures"). It is the
trial's direct reading of whether notes carried what the next session needed.

## The trial

### Arms and assignment

Arms are `control`, `a` and `c`. The arm is assigned per workstream when it is created and stored in
`workstreams.handoff_arm` (migration 0132, built), so one arm covers every session of a task. `insertWorkstream`
draws the arm at random from the trial's weights (`drawArm` in `packages/contracts/src/band-trial.ts`); a pass task
keeps `control` and is left out of the evidence. A workstream whose arm is `percent` or `percent:<pair>` is out of
the trial, as is any whose sessions ran on a window under 800k (the runner writes `percent` then).

The weights start equal. The daemon reviews the trial at start-up and every 7 days
(`apps/daemon/src/runner/band-trial.ts`), and its state (weights, looks taken, harmed arms, a declared arm) is the
app setting `handoff-band-trial`, so no migration is needed. Each comparison (`a` against `control`, `c` against
`control`) has three fixed looks, when its combined crossing workstreams reach 200, 400 and 600. A crossing
workstream is a finished task whose context crossed 200k, and its cost is the weighted tokens spent after that
crossing. Only tasks made since the first one drawn onto `a` or `c` count, so the `control` tasks from before the
trial never use up a look. At a look the review resamples the evidence with a bootstrap and sets each weight to its Thompson share
of the resamples in which the arm is cheapest, with a floor of 10% for each live arm. An arm whose first-pass rate
is worse than the control's by a one-sided 95% test drops to 5% of new tasks and stays there. An arm that is
non-inferior to the control on first-pass rate (within 10 points) and cheaper in at least 97.5% of resamples is
declared: it takes every new task, and the daemon writes one Knowledge decision with the evidence and one notice.
The daemon never edits a file in `docs/architecture/decisions`. Settings › Lanes shows each arm's share, its cost
per finished task after the crossing, its first-pass rate and its verdict, which is "Can't tell" until a look
decides.

### The unit

A **finished task** is a workstream whose run reached merge: it ended `DONE` and its work was delivered. The
coordinator confirms the exact join (a workstream's state with its batch's pull request state) when it writes the
query. Excluded: pass tasks, cancelled or unmerged tasks, tasks the builder retried, and tasks whose arm changed.
A retry clears a step's counters, which would hide rework.

### Measures per finished task

| #   | Measure                                                                                              | Source                                                                             |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | **Tokens:** `weightedTokens` summed over the task's sessions, with the raw components beside it      | `sessions`: `input_tokens`, `cache_write_tokens`, `cached_tokens`, `output_tokens` |
| 2   | **Calls:** sum of `calls`, with `reorient_calls`, `peak_context_tokens` and `cache_write_tokens`     | `sessions`                                                                         |
| 3   | **First-pass review rate:** the share of finished tasks whose first review verdict sent nothing back | `workstreams.steps`                                                                |
| 4   | **Rework:** the sum of the steps' `attempts`, so each send-back or failed gate counts once           | `workstreams.steps`                                                                |

**Tokens.** `weightedTokens` is in `apps/daemon/src/accounts/plan-meter.ts`: uncached input 1, output 5, cache
read 0.1, cache write 1.25 (`TOKEN_WEIGHTS`). The file calls these weights a guess: they are the API's price
ratios. Uncached input is `input_tokens - cache_write_tokens`. The raw components are reported next to the
weighted sum so anyone can argue other weights without a rerun.

**Calls.** One per own assistant message on Claude. `reorient_calls` is null on a session that continues nothing,
so it is read on continuations only.

**First-pass review rate.** The source is the task's first step with role `review` (`WorkstreamStep`,
`packages/contracts/src/steps.ts`). Its results, oldest first, are the entries of `earlier` and then `result`,
leaving out any whose `verdict` is null; the oldest is the **first verdict**. A task is first-pass when its first
verdict did not send the work back: `sendsBack` (`packages/contracts/src/send-back.ts`) is false for it. That is an
approval, or a rejection whose blockers were all filed as follow-ups while the work went on.

Nothing after the first verdict changes the answer. When QA, the full gate or the builder sends the work back
later, the review runs again and its first verdict moves into `earlier`; the task stays first-pass, and the
send-back counts in rework. So an empty `earlier`, the step's latest `result` and its `sentBack` are not the test.

A task with no review verdict is left out of this rate, not counted as a pass. QA's first verdict, read the same
way from the first `qa` step, is reported beside the rate and is not decisive. If the stored steps cannot give
this for a task the trial includes, the answer is a column, filed as follow-up 4; none is added now.

**Rework.** For each finished task: the sum of the step field `attempts` (`WorkstreamStep.attempts`) over all its
steps. Each time work goes back, `attempts` rises by one on the step that redoes it (`sendBackSteps` in
`apps/daemon/src/team/step-flow.ts`, and the runner for a step's own failed gate), so each of these counts once:

- a rejection by review, QA or plan review that sent the work back;
- a failed gate, plan check or acceptance check that sent it back;
- the builder sending back the work from their check, or the plan from its approval card.

Two fields are never added to that sum:

- `sentBack`, on the reviewing step, records the same rejection that already raised `attempts` on the step it went
  back to. It is reported only as a breakdown: how much of the rework reviewers caused.
- `workstreams.attempt` is the run's retry counter, not the step's. It leaves out reviewers' rejections and counts
  three things that raise no step's `attempts`: uncommitted ends, merge sends, and the builder's note on a run held
  for skipped calls (`releaseHeld` in `apps/daemon/src/runner/runner.ts`). Those are not rework here; the sessions
  they cost still show in tokens and calls.

For example, a review that rejects once and then approves leaves `attempts` 1 on the implement step and `sentBack`
1 on the review step: rework is 1, and the task is not first-pass. If the review approves and QA then rejects once,
rework is also 1, and the task is first-pass.

**Also reported, not decisive.**

- `handoff_crossings` (`packages/db/src/store/handoff-crossings.ts`): the first time a workstream's context crossed
  200k, 300k and 400k (`HANDOFF_CROSSING_LINES`), with its totals up to then. It shows how much each arm spent
  before each line, and which tasks never got there.
- `handoffs.cause` counts per arm: `band`, `context`, `account`, `park`, `conflict`, `compaction`, `unasked`.
- `sessions.keep_reason` use: how often `keep_context` was taken, and what for.

### Decision rule

1. Take the arms whose first-pass review rate and rework are not worse than the control's, beyond a stated margin.
2. Among those, pick the one with the lowest weighted tokens per finished task.
3. An arm that saves tokens at the cost of review rate or rework loses.

Report medians and spread for every measure, not means alone: a few long tasks dominate token sums.

**The live review's figures.** The running review uses the three looks, the 10-point margin and the 97.5%
confidence stated under Arms and assignment, which are constants in `packages/contracts/src/band-trial.ts`. They
are a first setting: the coordinating session may change them once real numbers exist (follow-up 3).

## Per provider

The band is a Claude feature on a large window; every account still gets a handoff rule, and each says what it
lacks.

| Account                              | Handoff rule today                             | In the trial                          |
| ------------------------------------ | ---------------------------------------------- | ------------------------------------- |
| Claude plan                          | band on a window of 800k or more; else percent | yes, on weighted tokens               |
| Claude through Bedrock or an API key | the same band, same lines                      | yes, on weighted tokens and real cost |
| ChatGPT/Codex plan                   | percent rule; hands off only when 10db asks    | no                                    |
| Any account on a window under 800k   | percent rule                                   | no                                    |

- **Claude, all three kinds.** The band does not read the account, so it runs the same everywhere. A plan reports
  no dollar cost; a Bedrock or API-key account returns one in `sessions.cost_usd`, which the trial adds beside
  weighted tokens where it exists. Weighted tokens stay the common measure so the kinds compare.
- **Codex.** A Codex session keeps the percent rule, and `write_handoff` from one that 10db has not asked is
  refused (`decisions/2026-12-07-a-codex-lane-hands-off-only-when-10db-asks.md`). It has no band, no checkpoint and
  no arm. The feature still runs there (the percent rule hands the lane off), and what it lacks is stated here.
  Follow-up 1 files a band-equivalent so the gap closes.
- **Small windows.** The band's lines would collapse into each other, so a window under 800k keeps the percent
  rule. The trial does not cover it.

## Measurements the coordinating session runs

A lane cannot do these: its sandbox denies the transcript and 10db data folders, and it cannot run the pinned
Claude Code. The coordinating session runs each one and writes the result as a note under
`~/Agents/notes/10db/research/`, never in the repository and with no third-party benchmark numbers.

| Measurement                                            | How                                                                                                                                                                     | Who                                                         | Result goes to                                       | Cost                                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| (a) The four measures and the crossings                | A read-only query of the daemon's SQLite file over `sessions`, `workstreams`, `handoffs` and `handoff_crossings`, grouped by `handoff_arm`                              | Coordinating session                                        | A research note per run, with medians and spread     | No model spend; a read                                                                                                    |
| (b) Whether notes carried what the next session needed | Read a sample of continuation transcripts, and for each compare what the next session re-read against the note's `orientation.files` and the session's `reorient_calls` | Coordinating session                                        | The same note, with the sampled sessions named by id | The coordinator's reading time                                                                                            |
| (c) A controlled run of a fixed task set per arm       | Run the pinned Claude Code on the same tasks under each arm, only if (a) gives too little signal                                                                        | Coordinating session, on an account the builder already has | A research note with its estimated and final cost    | Money: the expected cost is shown first and the builder sets a cap; no separate key and no terminal step is asked of them |
| (d) A load check                                       | Read the Mac's load before any unattended run                                                                                                                           | Coordinating session                                        | Not recorded; it gates (c)                           | None                                                                                                                      |

(a) comes first and costs nothing. (b) answers what no count can: whether a short note was short because the work
was simple or because it dropped something. (c) is optional, and runs only after (a) and (b) if the live data is
too thin or too noisy to separate the arms. (d) is a precondition for (c) and for any batch the trial leaves
unattended: one unattended run uses the Mac at a time (`machine.one-unattended-run`).

## Out of scope

- Changing the band lines, the runner, the database or the contracts.
- A migration. `workstreams.handoff_arm` and the session measures already exist.
- Running the trial.
- A Codex band.
- A checkpoint for read-only steps.

## Follow-ups

1. **A Codex band-equivalent.** Closes the parity gap above: a Codex lane has no band, checkpoint or arm.
2. **A checkpoint for read-only steps,** such as one after a review's findings are drafted, decided from the
   trial's data on how many review, plan-review and QA sessions reached firm.
3. **The trial's looks and margin,** revisited with the first real numbers.
4. **A first-pass or rework column,** only if the stored steps cannot give measures 3 and 4 for the tasks the
   trial includes.

## Known unverified

The design the earlier decisions cite (`~/Agents/notes/10db/specs/2026-11-29-checkpoint-aware-handoffs-design.md`)
could not be read in the sandbox that wrote this note. This note is rebuilt from the decisions of 2026-11-25,
2026-11-30 and 2026-12-07, `db-storage.md` and the code. Anything not marked built above is designed.
