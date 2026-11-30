# Lanes hand off at a checkpoint inside a band, and 10db learns the band from its own finished tasks

**Size.** Mixed, sized per slice (§10). Measuring (slice 1) and the loop (slice 3) are Feature. The runner's handoff
states (slice 2) and the paired eval, which forks sessions and makes worktrees (slice 4), are Core: each gets an
index-and-cards plan. This document is the design all four share.

**Status: ready for the builder.** Round 1 (Fable 5.2) found 16 findings, 8 blocking; round 2 found 3 blocking,
all answered; §12 says where. It amends `decisions/2026-11-25-lanes-hand-off-at-300k-and-stop-at-400k.md` only when the loop declares an
arm (§6.4), and a person writes that amendment.

## Brief

**What changes for you.** A lane no longer hands off the moment it crosses one line. Past a soft line it hands off at
its next checkpoint: a commit that leaves the tree clean, a finished step or a gate result. Past a firm line it is
asked to hand off now, and it may say once why its context is worth keeping. At the band's stop (400k, or 500k for
the widest band) it hands off. Where
the lines sit is measured, not picked, across 200k to 500k: 10db runs two candidate bands and today's line side by
side, gives each new
task one of them at random, and slowly moves new tasks toward the one that finishes tasks for the fewest tokens
without more review rework. Settings › Lanes shows each band's share of tasks, its cost per finished task, and
"can't tell" until the data can tell.

**What it buys.** A handoff costs about 170k weighted tokens of re-orientation (§1), so it pays only when the lane
has many calls left: about 26 at 150k, 15 at 200k, 10 at 250k. A fixed early line loses on every lane that was nearly
done. The 15% trial points the same way (each finished task so far makes 54% more calls), though as a before/after
comparison it proves nothing on its own. The loop keeps measuring as models, prompts and the starting context
change, so the band follows the optimum instead of a guess.

**What could go wrong, and how we'd know.**
- *A cheaper band that is worse.* A band that shows harm to the first-pass review rate drops to 5% of tasks, and
  none is declared unless it is shown within 10 points of today's line (§6.3). Rework that review sends back is
  already in the cost. Settings shows the interval.
- *A winner declared from noise.* Nothing is declared until a 95% interval on the cost ratio excludes a tie, at
  three fixed looks (§6.4). Until then it says "can't tell".
- *Slow answers.* About 12 finished tasks a day cross 200k (26 on the busiest day measured). The live loop's looks
  come at about 3.5, 7 and 10.5 weeks, and it declares a true 20% gap by the third look only about 60% of the time
  (§6.4). So the **paired checkpoint eval (§8) is the main instrument for cost**, and it answers in days. The live
  loop is the slow check on quality and on drift. The eval runs on the plan's usage, not dollars: about a twelfth of
  one day's lane use for its pilot, and under half a day at its cap, once per question. The widest band differs from
  today's line only on tasks that pass 300k (9% of them, about 3 a day), so live it would take months; the paired
  eval is how that one is answered.
- *Quality past 400k.* Recall degrades as context grows, so the widest band is the one most likely to cost review
  rework. The harm test (§6.3) pulls it back if it does, and lanes still hand off by 500k, half the 1M window.
- *The eval touching something live.* It runs against a local copy of the repository and a scratch daemon, with
  no push remote (§8.2).

**Calls you might disagree with.**
1. **The arms span 200k to 500k** (soft/firm/stop): A = 200k/300k/400k; control = today's 300k line under the new
   rules, 300k/380k/400k; C = 400k/450k/500k. C goes past today's 400k hard point, as asked. 150k is not an arm,
   live or in the paired eval: it seems too low, and its break-even is 26 calls. Three arms 100k apart, rather than
   more, keeps each comparison measurable.
2. **Only 1M windows learn.** On a smaller window (Codex's 272k, a 200k Claude model) a lane keeps today's
   `handoffPct`/`nudgePct` exactly, and Settings says the band isn't learned there. A follow-up task designs
   small-window arms.
3. **Your tuned values win.** A project whose stored pair isn't the default 30/40 keeps it, with the loop off. The
   10db project is at 15/40 for the trial, so the loop starts there when the trial ends and the pair goes back to
   30/40.
4. **The daemon never edits the decision file.** When an arm is declared it records a Knowledge decision and
   leaves one Inbox item. The decision file is amended in a pull request.
5. **"Same quality" means within 10 review points, not 5.** At about 12 crossing tasks a day, showing 5 points
   takes about 800 tasks per band, over a year. 10 points at 90% confidence takes about 150 per band. A band that
   shows harm at any size is pulled back regardless.

**What is needed from you.** Nothing more: the builder answered the one open question (no 150k arm).

---

## 1. What a handoff costs

From the 10db project's Claude-plan sessions, 2026-11-20 to 2026-11-29 (`reorient.py`, §11):

- **Re-orientation.** A session continuing from a handoff note makes a median 6 calls (mean 9, p75 13) before its
  first edit, commit or `complete_step`. Those calls cost a median 119k and a mean 189k weighted tokens. It starts
  at a median 62k context, and by its first act it is at a median 82k (p25 68k, p75 109k). The sample counts every
  session that starts after a handoff in its workstream, review steps included, so it overstates re-orientation a
  little.
- **Weights.** Cost is in input-token equivalents at the plan's relative prices: uncached input 1, cache write
  1.25, cache read 0.1, output 5. A call at context C costs about 0.1 × C plus what it adds. §11 checks the weights
  against the plan's own usage share once.
- **Break-even.** After the handoff, calls run near 85k instead of C. So the handoff saves about 0.1 × (C − 85k) a
  call and pays back after about 170k / (0.1 × (C − 85k)) calls: 26 at 150k, 15 at 200k, 10 at 250k and 8 at 300k.
  Two costs are left out of this. The note-writing call at C favours a later handoff. Cache misses after an idle
  gap cost 1.25 × C and favour an earlier one.
- **Quality** is the other half. Long context degrades recall gradually, and the first-pass review rate measures
  that (§6).

Two things follow. The best moment is a checkpoint where the work left is long and the state is clean. And the
line's position is empirical, because both sides of the trade move whenever the starting context, the models or the
prompts do.

**How many tasks it touches.** Of the 10db project's finished tasks (2026-11-26 to 11-29, 108 tasks), 53% peaked
past 150k, 34% past 200k, 19% past 250k and 9% past 300k.

## 2. Today

`runner.ts` compares each `context` reading (percent of the window) with `handoffPct`, raised for a briefing near the
line by `HANDOFF_BASELINE_MARGIN_PCT`. At or over it, the runner sends the soft nudge (finish the step, commit, call
`write_handoff`). If the turn ends without a handoff it sends the firm nudge, and it sends the firm one at once at
`nudgePct`. An account-cause handoff uses the same flags with its own words. Past the window an emergency
compaction records a deviation. The note is `HandoffInput` (`packages/contracts/src/handoff.ts`).

## 3. The note

The note gains one optional field, `orientation.files`: up to 12 repo-relative paths the next session should read
first, each with a line on why. The continuation brief lists them; it doesn't inline them. `reasoning.rejected`
already carries what was ruled out. Whether the field shortens re-orientation is not claimed: lanes that fill it
aren't a random sample, so the loop reports it and decides nothing from it.

## 4. The band

### 4.1 Lines

An arm is `soft < firm < stop`, in tokens, with `stop` at most 500k. The runner turns each `context` reading into
tokens with the session's window. The conversion and the comparison form one pure rule table, `bandLine(arm,
window, reading, baselineTokens)`. The briefing margin becomes 50k past the briefing's first reading, the token
form of today's 5 points on a 1M window.

**Windows.** An arm applies only where the window is at least 800k. On a smaller window the session runs on the
project's `handoffPct`/`nudgePct` exactly as today. The workstream is marked `handoff_arm = 'percent'` and kept out
of the comparison. Settings › Lanes says "Band learning needs a 1M-token window; this account's sessions use 272k"
(the number read from the session). A follow-up task designs small-window arms. On the Claude plan today every
lane model has a 1M window.

**A tuned project.** When the stored pair isn't 30/40, the project's lanes run on it as today and the loop is off for
that project. Settings says so and offers "Learn the band", which resets the pair. Acceptance runs that force a
handoff with a low `handoffPct` keep working.

### 4.2 Checkpoints and `keep_context`

A checkpoint is an event the runner already sees:
- a `commit` tool result whose worktree is clean afterwards;
- a `complete_step`;
- a gate result.

A read-only step (review) never commits, so its only checkpoint is `complete_step`, and it meets the firm line
more often. That is measured per role (§7).

`keep_context { reason }` is a new 10db MCP tool. It is deferred behind tool search, and only the firm nudge names
it. It is allowed once per conversation, and the runner stores the reason on the session row
(`sessions.keep_reason`), so a resumed session doesn't get a second one. The tool answers "go on; at `stop` you
will hand off". `write_handoff`'s input is unchanged.

### 4.3 State table

States: **Below** (under soft), **Banded** (past soft, waiting for a checkpoint), **Asked** (soft nudge sent),
**Firm** (firm nudge sent), **Kept** (`keep_context` used), **Stopping** (stop nudge sent), **HandingOff**
(`write_handoff` called, as today).

| State   | Event                                                   | Next       | Action                                                                                    |
| ------- | ------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| Below   | reading ≥ soft                                          | Banded     | none                                                                                      |
| Below   | reading ≥ firm (a jump)                                 | Firm       | firm nudge, naming `keep_context`                                                          |
| Banded  | checkpoint                                              | Asked      | soft nudge                                                                                |
| Banded  | reading ≥ firm                                          | Firm       | firm nudge, naming `keep_context`                                                          |
| Asked   | turn ends without `write_handoff`                       | Firm       | firm nudge, naming `keep_context` (today's next-turn-end rule)                             |
| Asked   | reading ≥ firm                                          | Firm       | firm nudge                                                                                |
| Firm    | `keep_context`                                          | Kept       | store the reason; answer "go on"                                                          |
| Firm    | turn ends without a handoff or keep                     | Firm       | none: the firm nudge is sent once, as today                                               |
| Kept    | reading ≥ stop                                          | Stopping   | stop nudge (today's firm words, no `keep_context`)                                        |
| any     | reading ≥ stop                                          | Stopping   | stop nudge                                                                                |
| any but Firm | `keep_context`                                     | unchanged  | refused, saying it is offered only after the firm nudge; the allowance is not used up      |
| any     | `write_handoff`                                         | HandingOff | as today                                                                                  |
| any     | account-cause handoff                                   | HandingOff | as today: the account's words; the band doesn't apply, and the handoff is tagged `account` |
| any     | a builder message arrives                               | unchanged  | the message is delivered first; a nudge due waits for the turn after it, as today          |
| any     | pause or stop                                           | none       | as today; the band state lives in memory and is rebuilt on resume                         |
| any     | daemon restart; the session resumes                     | rebuilt    | from the next reading and `sessions.keep_reason`: Kept if a reason is stored              |
| any     | past the window                                         | as today   | emergency compaction and its deviation                                                    |

**Workstream state.** Below, Banded and Kept are `RUNNING`. Asked, Firm and Stopping are `HANDING_OFF`, which is
what today's soft nudge sets. `keep_context` moves the workstream back from `HANDING_OFF` to `RUNNING` (the one new
transition), and the stop nudge moves it to `HANDING_OFF` again. On resume, a session restored as handing off
(today's `handoffRequested`) comes back as Firm, or as Kept if `sessions.keep_reason` is set.

## 5. What is measured

All of it comes from rows the daemon writes; none of it needs transcripts.

- **Calls**: `sessions.calls`, one for each assistant message with usage. On Claude the stream state counts them
  (`ClaudeStreamState.usage` in `claude-stream.ts`), once per own-thread `message.id`; `ctx.calls` in the Claude
  mapping is the tool-call mapper, not this count. Codex reports usage per turn, not per model call, so on Codex the
  column holds turns and Settings labels it "turns".
- **Cost**: weighted tokens per session. `sessions.input_tokens` today merges uncached input with cache writes;
  slice 1 adds `cache_write_tokens`.
- **Crossing**: each session's peak context in tokens (`sessions.peak_context_tokens`). The workstream records the
  moment it first crosses each arm's soft line (`handoff_crossings`: line, time and cost up to then), because context events are pruned after 14 days.
- **Quality**: first pass (no step's `sentBack` above 0), rework (the sum of `sentBack`), and the outcome
  (finished, failed, abandoned).
- **Handoffs**: count, cause (`context` or `account`), `keep_context` reasons, and re-orientation calls (calls
  before the continuation's first edit, commit or `complete_step`, the same definition as §1). Account-cause
  handoffs are left out of re-orientation.

**The unit** of a comparison with control is a workstream that crossed the lower of the two arms' soft lines: 200k
for A, 300k for C. Below that line both arms behave the same, so the outcome is the **post-crossing cost**: the total cost less its cost at that crossing. A failed or
abandoned crossing workstream's post-crossing cost counts toward its arm's cost and adds no finished task.

## 6. The loop

### 6.1 Assignment

When a workstream is created on a learning project, the runner draws an arm with the weights in force and writes it
on the row (`workstreams.handoff_arm`). The draw is random and recorded; nothing about the task chooses it. A retry
or continuation keeps its workstream's arm.

### 6.2 Weights

The weights change only at a weekly recompute, and each week's weights are recorded. Comparisons are stratified by
week, so a drift in task mix over time can't pass for an arm effect.

- **Until the first look** the arms split equally, so each is measured at the same rate.
- **After it**, the weights go by bootstrap Thompson sampling over the last 200 crossing workstreams of each arm
  (by count, not days). Draw 2,000 resamples of each arm's workstreams within weeks, compute each draw's
  post-crossing cost per finished crossing workstream, and give each arm the share of draws it wins.
- **Every arm not declared** keeps a floor of 10%, at all times.
- **An arm showing harm** (§6.3) drops to 5% instead. It returns to the draws once a later recompute no longer
  shows harm, so it isn't dropped for good.

The function is pure, with an injected random source, and it is one rule-table test.

### 6.3 Quality: non-inferiority

Two tests, sized to what about 12 crossing workstreams a day can show:

- **Harm**, at every weekly recompute. An arm shows harm when the 95% upper bound of (its first-pass rate −
  control's) is below 0, or the 95% lower bound of (its failed share − control's) is above 0. It then drops to 5%
  (§6.2). The cost of sent-back rework is already in the post-crossing cost, so this only has to catch what cost
  misses.
- **Non-inferiority**, for a declaration. The 90% one-sided lower bound of (its first-pass rate − control's) must
  be above −10 points, and the same for (control's failed share − its). That takes about 150 crossing workstreams
  per arm, which the second look has.

Control never shows harm against itself.

### 6.4 Declaring

Each comparison with control (A, C) declares at three fixed looks only: at 200, 400 and 600 of its crossing
workstreams, counted over both of its arms. The
confidence at those looks is 99.9%, 99.5% and 95%, so the three looks together keep the false-declaration rate under
6% (0.1 + 0.5 + 5 points). An arm is declared when, at a look:
- its bootstrap interval on the cost ratio to control excludes 1 in its favour, and
- §6.3's non-inferiority holds.

Otherwise the look says "can't tell", and the weights carry on. After a third "can't tell" there are no more
declarations for these arms. The weights keep running, and Settings says the bands are too close to tell apart
live. New looks start only when a person sets new arms.

A declaration records a Knowledge decision with the evidence and leaves one Inbox item asking for the decision file
to be amended. The weights keep 10% on the runner-up, so a later change in models or prompts that moves the optimum
shows up as the runner-up winning draws again.

**When.** About 12 workstreams a day cross 200k: 34% of 108 finished tasks over 2026-11-26 to 11-29, and 26 on the
busiest day. With three arms splitting equally, A's comparison gains about 8 a day, so its looks come at about 25,
50 and 75 days. Only 9% of tasks pass 300k, so C's comparison gains about 2 a day and its looks would take 3 to 10
months. C is answered by the paired eval (§8), and its live looks confirm later. Each look's confidence sets the gap it can see. If the
spread of post-crossing cost is about equal to its mean (the spread of whole-task cost measured so far), the first
look needs an observed gap near 45%, the second near 28% and the third near 16%. A true 20% gap is then declared by
the third look about 60% of the time. The first look measures the real spread, and Settings restates these figures
from it.

## 7. Roles

An arm applies to every step of a task, so a task's cost is one arm's. Each look reports per role (implement,
review, CI fix). A role gets its own arms only when it has at least 100 crossing workstreams and its own bootstrap
interval names a different winner than the pooled one at a look. Its arms then learn the same way.

## 8. The paired checkpoint eval

The live loop is slow. For a cost question between two arms, the coordinating session runs a paired eval from real
work. It decides cost only: its review verdicts are reported, but a dozen of them say little about a review rate,
which is the loop's to judge.

### 8.1 Checkpoints

A checkpoint is a clean commit within 50k below the lower arm's soft line (150–200k for A against control, 250–300k
for C against control). It comes from a session that really did go on past that line, because a pair only informs
where its arms disagree. Below the lower soft line the two arms behave the same, so from the checkpoint each runs as
itself and they part where their lines do. The commit must come before any handoff nudge then in force, which rules
out the 15% trial's sessions. Checkpoints are chosen across roles.

### 8.2 Sealed runs, through the runner

- A **scratch daemon** with its own data dir runs a scratch project, with delivery off.
- Its **origin** is a local bare clone of the repository cut at the checkpoint commit, so no push leaves the Mac,
  and no fetch can bring in the task's own merged answer.
- The **worktree** is recreated at the original absolute path, because the transcript names those paths. The two
  arms of a pair run one after the other.
- The fork goes through the adapters, and slice 4 opens with a spike for each:
  - Claude: `resume` with `resumeSessionAt` at the commit's message and `forkSession: true`;
  - Codex: `thread/fork`.
- Each arm runs as itself from the checkpoint: its own lines, nudges, `keep_context`, the sandbox and the
  continuation brief. So a pair compares two bands, not handoff-now against never.

### 8.3 Scoring

- **Stop and score.** Each run stops at `complete_step` or 80 calls. A capped run is censored: it scores the cap
  as a lower bound and ranks worst in its pair.
- **Cold cache.** Both arms' first call writes the whole context to a cold cache (about 1.25 × C), so the first
  call is left out of both.
- **Measures.** Post-checkpoint weighted tokens, calls, and the gate result.
- **Review.** 10db's review persona reviews both results blind to the arm, against the step's criteria.
- **Result.** The paired difference with a sign-rank interval. "Can't tell" is an answer.

### 8.4 How many pairs

Run-to-run spread is unknown, so the eval measures it first:
- **Pilot.** 5 checkpoints, each run twice on the same arm (10 runs).
- **Pairs.** From that spread, compute the pairs needed for a 20% gap at 95/80. Then add pairs until the interval
  excludes zero, or 30 pairs.

At about 1.1M weighted tokens per run (0.75M of work, 0.3M cold cache, the review), the pilot costs about 11M. The
cap costs about 66M more. Against about 140M weighted tokens of lane work a day, that is a twelfth of a day for the
pilot and under half a day at the cap, on plan usage.

## 9. Each provider

- **Claude plan.** As above, with the plan's relative weights.
- **Claude through Bedrock or an API key.**
  - The loop is the same, with that account's prices per model. Those include the long-context tier where the
    model has one: input past 200k is billed at a higher rate, which moves the optimum earlier. So that account's
    lanes are their own learning population, not pooled with the plan's.
  - The paired eval spends real money there, so it runs only when the builder starts it.
- **ChatGPT/Codex plan.**
  - Codex's windows are under 800k, so its lanes run on the percent lines as today and say the band isn't learned
    there (§4.1).
  - Its calls are turns (§5).
  - The paired eval can fork with `thread/fork` once the spike confirms it.
  - A follow-up task designs small-window arms, and Codex learns once it lands.

## 10. Slices

1. **Measure (Feature).** `sessions.calls`, `cache_write_tokens`, `peak_context_tokens`, `keep_reason`; the
   workstream's `handoff_arm` and `handoff_crossings`; re-orientation calls; handoff
   cause. Generated migrations, last on the branch. A coordinating-session check that the rows match the
   transcripts (§11).
2. **Band (Core).** `bandLine`, the state table (§4.3), checkpoints, `keep_context`, `orientation.files`, the
   window and tuned-project rules. One arm (control) for every learning project. Tests: `bandLine` and the state
   table as pure rule tables. The e2e long-lane path drives the fake adapter with a 1M window set by its script
   (the fake's default is 200k).
3. **Loop (Feature).** Assignment, weekly weights, non-inferiority, looks, the Settings line, and the Knowledge
   decision with its Inbox item. Test: the weights-and-eligibility function as one rule table.
4. **Paired eval (Core).** The fork spikes; then the sealed harness and the scoring in `apps/daemon/scripts`,
   behind `TENDB_LIVE_CLAUDE=1`; then the pilot.

## 11. Measurements the coordinating session runs

Lanes can't read `~/.claude/projects` or run the pinned Claude Code, so these stay with the coordinating session:

- `compare.py` (per finished task, two windows) and `reorient.py` (§1), until slice 1's rows exist.
- After slice 1, one check that the daemon's rows match the transcripts within 2% on cost and calls for a day's
  sessions.
- Once: the weights against `sessions.limit_share`, the plan's own measure of usage, over a day.
- The paired eval (§8).

## 12. Round 1, answered

| #   | Finding                                       | Answer                                                                                   |
| --- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | small windows collapse the arms               | arms only at ≥ 800k; smaller windows keep the percent lines and say so (§4.1, §9)         |
| 2   | `turns` aren't calls                          | `sessions.calls` from assistant messages; Codex labelled turns; one definition (§5)       |
| 3   | winner from noise; n understated              | bootstrap Thompson, three fixed looks with spending, count window, two arms plus control (§6) |
| 4   | quality guard too weak                        | non-inferiority at −5 points; floors and the way back defined (§6.3)                      |
| 5   | 300k never live                               | control arm at 300k/380k under the new rules; the trial isn't pooled (§6, brief)          |
| 6   | eval touches live systems, measures the wrong thing | sealed origin and daemon, original paths, through the runner, pre-nudge checkpoints, arms as themselves, censoring, cold cache (§8) |
| 7   | 12 pairs too few                              | pilot measures spread, then pairs until decided or 30; cost only (§8.4)                   |
| 8   | size and missing states                       | sized per slice; state table; `keep_context` a separate tool; no git writes (§4.3, §10)  |
| 9   | break-even arithmetic                         | redone with the measured 82k post-re-orientation context (§1)                             |
| 10  | weights vs plan usage; long-context tier      | checked against `limit_share` (§11); tier in the API weights (§9)                         |
| 11  | `handoffPct`/`nudgePct` and the margin        | tuned projects keep them; the margin becomes 50k (§4.1)                                   |
| 12  | e2e can't fail on token lines                 | `bandLine` a pure table; the fake's window set by its script (§10)                        |
| 13  | `ruledOut` overlaps; self-selection           | `ruledOut` dropped; no claim made from the files field or `keep` (§3, §5)                 |
| 14  | peak context, account handoffs                | `peak_context_tokens`, crossing columns, cause tag (§5)                                   |
| 15  | Codex fork                                    | `thread/fork`, confirmed by a spike (§8.2)                                                 |
| 16  | roles                                         | review's only checkpoint is `complete_step`; role split rule stated (§4.2, §7)            |

Round 2 (Fable 5.2) found three blocking:

| #   | Finding                                       | Answer                                                                                   |
| --- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | a 5-point margin is unreachable at this volume | equal split until the first look; drop only on shown harm; 10-point non-inferiority to declare; one 10% floor (§6.2, §6.3, call 5) |
| 2   | timeline contradicts the measured rate        | about 12 a day; looks on total counts (300/600/900); what each can see; after a third "can't tell"; the paired eval named the main instrument (brief, §6.4) |
| 3   | workstream states and stray `keep_context`    | state mapping and the one new transition; a refusal row (§4.3)                            |
