# Live evals run themselves: a change to LLM work is measured before it ships

**Size.** Core: secrets, the builder's money and a run's acceptance. Slice 5 of `2026-11-25-10db-evals-design.md`,
which waited on one product call: may a spend limit let 10db run live evals unattended? The builder answered yes
(`decisions/2026-11-28-a-daily-eval-allowance-lets-10db-run-live-evals-unattended.md`).

**Status: ready to plan.** Round 1 (Fable 5.2) found 22 findings, ten blocking, answered here; round 2 (Fable 5.2)
found none blocking. The task review's one, what makes a suite run by itself, is settled in §4: the builder confirms.

## Brief

**What changes for you.** When a task changes code an eval covers, 10db runs that eval itself on real model calls
after the gate passes. It runs the commit the task branched from and the task's head on the same cases, model and
grader, and puts one result on the task: **Worse**, **Holds**, **Better**, **No drop seen** or **Can't tell**, with
what the eval can detect and what it cost. Worse goes back to the lane with the failing cases, at most twice, then
to you. Spend stays under a daily eval allowance per project ($5, Settings › Billing). An eval that doesn't fit is
skipped, not waited for: the task goes on with "Eval not run: today's allowance is spent · Run", and one Inbox item
a day says how many were skipped.

**What the Ampsio document-facts task will show.** Today, nothing: it needs slices 0–4 here, a small Ampsio
task that gives its calibration eval a report 10db can read (§9), and your one click confirming that run path.
After that, a task that changes document-facts extraction gets one line on its card, most often:

> Document facts · **No drop seen** · 24 cases · can only see ~25 pts · $0.31 (the cost is an example)

That is the honest answer for 24 passages run once each: the eval can't tell a small regression from noise, and
says so instead of saying Holds. It says **Worse** only if extraction collapses. A second, held-out line appears
once the Ampsio task adds passages the lane never sees. To see smaller drops Ampsio needs more passages or repeats.

**What could go wrong, and how we'd know.**
- *A key leaks.* An eval runs on your own account's key, so a leaked key is worth what that key can spend. A limit
  you set on the key at openrouter.ai bounds it, and Run's confirm shows that limit when there is one. Head code
  that runs Docker can bind-mount your checkout's `.env` (the spike's `mount-checkout-env`, §10).
- *Money runs away.* On OpenRouter 10db reads the key's usage every 15 s and stops the eval at its cap; calls in
  flight and one poll's worth can pass it a little (the spike measures how long usage takes to settle). Every call
  on that key during the eval counts as the eval's. On an API key or Bedrock the cost comes from the eval's report
  at the end, and on a plan it can't be measured; the confirm says which.
- *The lane games the eval.* The grader and cases come from the base commit, and the cases that clear a task are
  held out of the lane's reach. A clearing verdict is still evidence, not proof.

**What you need to decide.**
1. **The cut** (the table at the end): slices 0–4 and the Ampsio task are marked needed; replay, direct Anthropic
   and OpenAI keys, and Bedrock are marked later. Say if any should move.
2. **One thing only you can give.** **Let It Run By Itself** on each suite's live preview (Evals page) once you've
   read its run path: for document facts, after Ampsio's task lands. The assessor only proposes one; your click
   lapses when the run path changes on main, until you click again. Nothing runs by itself without it. Evals bill
   an account you already have (`decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`), so
   there is no key to add.
3. **Five calls made for you, which stand unless you say otherwise:**
   - On by default at $5 a day per project, for the suites you've confirmed. *If wrong:* up to $5 a day you didn't
     expect.
   - Skip, never wait, when the allowance is spent. *If wrong:* a change reaches acceptance without live
     evidence on a busy day; Run is one click.
   - OpenRouter first; direct Anthropic, OpenAI and Bedrock suites stay a click and say what they lack.
   - Held-out cases live untracked in your checkout, like `.env`.
   - Worse holds delivery like a failing gate; after two fix rounds you decide.

---

## First principles

1. **An eval is the gate for LLM work, and its answer is statistical.** Base and head run the same cases; the
   verdict says what the data can't decide.
2. **Run only when it can say something:** the run's own changed files match a suite's `coveredPaths` or
   `definitionPaths` (as `evalCoverageAfter` already matches).
3. **Pay for the change, not the baseline.** The base arm is cached by what it depends on and paid once per base.
4. **Cheap first.** The free arm runs in the gate as today; the live arm only after the gate passes.
5. **Money is a first-class limit.** Every eval names the account it bills, has an estimate before it starts and a
   cap; where 10db can read spend live it stops the eval at the cap, and elsewhere it says how the cap is counted.
6. **The builder's own account, said plainly.** The gate already runs head code with the Docker socket and open
   container egress (`decisions/2026-11-24-docker-reach-for-copies-is-unchanged-in-the-pilot.md`). An eval uses a
   key the builder already holds, so 10db adds no secret; it says that evals cost money, shows any limit the
   builder set on the key, and stops the eval at its cap.
7. **What clears a task, the lane never sees.** Practice cases teach; held-out cases decide.
8. **The yardstick comes from base.** Both arms run base's eval definitions and harness. A diff that edits them is
   flagged and goes to the builder; it never grades itself.
9. **10db defines no eval format** (the evals spec, call 1). It adds optional manifest fields a runner can honor.

## The flow

```mermaid
flowchart TD
  A[Lane changes code] --> G[Gate passes, free arm included]
  G --> C{Changed files match a suite<br/>whose mode is auto and ready,<br/>the builder having confirmed it?}
  C -- no --> R[Review and delivery as today]
  C -- yes --> E{Estimate fits today's<br/>eval allowance?}
  E -- no --> K[Skipped: card line with Run;<br/>one Inbox item a day] --> R
  E -- yes --> T[Read the account's starting usage<br/>cap = the eval's cap]
  T --> W[Two throwaway worktrees:<br/>base, and head with base's eval and harness]
  W --> B[Base arm: cached, or run]
  W --> H[Head arm]
  B --> P[Paired verdict]
  H --> P
  P --> X[Final usage read; spend recorded]
  X --> V{Verdict}
  V -- worse, fix rounds left --> FB[Lane gets practice failures,<br/>held-out as counts only] --> A
  V -- otherwise --> AC[Acceptance card line:<br/>verdict, detectable drop, cost]
  AC --> R
```

## 1. When an eval starts

- **Trigger.** After a run's gate passes, `evalCoverageAfter` matches the run's changed files against the snapshot
  taken at the run's start (unchanged). Each matched suite whose mode is **auto** and whose row is **ready** (below)
  gets one eval of the run's head. The run's next step waits for every eval of that head, in **Evaluating**, with
  the suite and its spend so far.
- **Ready for auto:** live settings, a `liveCommand`, `timeoutMinutes` ≤ 60, `live.keys` naming an OpenRouter key,
  a non-empty `live.harnessPaths`, the builder's confirmation of those settings, still current (§4), a project
  account 10db can read spend from live (OpenRouter today, §3), and Docker on for a Docker suite. The row names what's missing, with **Let It Run
  By Itself** when the confirmation is.
- **Where it runs.** No lane slot: the unslotted gate runner, as Run is today. One live run per project at a time
  (`busy`), shared with sweeps and the builder's Run; evals queue in the scheduler's order.
- **Modes per suite:** `auto` (default once ready), `click` (Run only, today's behavior), `off`. The project switch
  "Run live evals by themselves" (Settings › Billing, on by default), turned off, turns every suite to click. On,
  it runs only suites the builder has confirmed.
- **The builder's Run is never counted or held** (the daily ceiling's rule), and stays today's run on the builder's
  checkout with its env files.

## 2. Money

- **Eval allowance per project and local day**, $5 by default, beside the daily ceiling in Settings › Billing. Its
  own measure, day key (`evalAllowanceDayKey`) and carry-on count, never the ceiling's `carryOns`
  (`accounts/auto-ceiling.ts`): eval calls go on the project's product key, not 10db's account.
- **Spent today** = the recorded spend of the day's ended evals plus each running eval's cap. An eval counts on the
  local day it started.
- **Estimate.** `estimateRunCost` (built) scales the newest reference run's cost by price, times the arms to run (two
  when base isn't cached). **Cap** = min(estimate × 1.5, left today). An automatic eval bills the project's account;
  the builder's Run bills the account picked in its confirm, whose cap defaults to max($1, the estimate × 1.5
  rounded up to the next $0.50).
- **How the cap is enforced (OpenRouter).** At the start the daemon reads `GET /api/v1/key` on the account's key and
  keeps its `usage` as the baseline; an unreadable baseline refuses the eval ("spend unreadable"). Every 15 s it reads
  again and writes usage − baseline to the eval's row as spent. When spent reaches the cap the eval is stopped and
  ends **capped**. Overshoot is at most one poll's calls plus those in flight, and anything else on that key in the
  meantime counts too. A final read when the eval ends records its spend.
- **No reference, or an unknown estimate:** cap = min($1, left today); with under $0.10 left it is skipped as
  spent, not started to hit its cap.
- **Doesn't fit → skipped, never waits** (`decisions/2026-11-28-an-eval-that-doesnt-fit-todays-allowance-is-skipped.md`):
  - estimate over what's left: "Eval not run: today's allowance is spent · Run";
  - estimate over the whole allowance: "Eval not run: costs about $X, over the allowance · Run".
  - One Inbox item per project and day, "n evals skipped today", updated in place, with **Carry On Today** (adds one
    allowance for later evals; skipped ones stay skipped) when any skip was the allowance's.
  - **Run Paired Eval** on the line (not the Evals page's Run, §1) starts this eval as the builder's own work: never
    counted or held, capped at the estimate × 1.5, or the allowance with no estimate.
- **A suite with no reference** says "needs one Run to set a reference" on its row; the builder's Run records one.
- **The round-1 money findings (8a–f) on the account's key:** (a) concurrency overshoot: 10db stops the eval at the
  first poll past the cap; calls in flight finish, and the spike's `usage-settle` measures how long usage lags;
  actual spend is what counts, so the next eval sees less. (b) An unpriced model: the key's usage is what OpenRouter
  billed, priced or not. (c) Spend in memory: the account and cap are written to the eval's row before the first
  call, spent at each poll. (d) A dropped stream: billed on the key, so counted. (e) `usage: {include:
  true}` isn't needed: usage is read from the key. (f) Reference with an unknown estimate: the $1 rule.

## 3. The account and its key

Decision: `decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`. An eval bills one of the
builder's existing accounts; 10db stores no new secret and makes no key of its own.

- **The account.** _Built._ Run's confirm, under **Charge to**, lists only the builder's accounts that aren't
  archived and can pay for the suite's key (`PAYS_FOR`, `evals/eval-spend.ts`), defaulting to the project's own
  when it is one of them, else the default account, else the first listed. The picked account is the one whose key the eval spends, the one 10db reads spend from
  and the one the eval's row names. A suite with no `live.keys` bills no account; one whose key comes from an env
  file bills that file's key. An automatic eval bills the project's account.
- **The key.** _Built for Run._ 10db hands the picked account's key to the run (never its stop command) under the
  suite's `live.keys[0].env` name: a `secretEnv` input of the gate runner that only the eval path sets. It is set
  in srt's own host env, never on a command line, in the inner command or in srt's debug log, and the gate runner
  scrubs it from the eval's log and tail (`verify/secret-scrub.ts`). A key 10db can't read refuses the run rather
  than running it without its key. Automatic evals (slice 1) pass the project account's key the same way.
- **`live.keys`**, at most one (one account pays a run), each `{ env, provider, envFile? }`: the env var the
  suite's command reads its key from and the provider it pays (`openrouter`, `anthropic`, `openai`). `env` must
  match `SECRET_LOOKING_ENV_NAME` (contracts), so every env dump and log 10db writes masks it, and be a name the
  shell, a tool and the sandbox leave alone (`isEvalKeyEnvName`). `envFile`, one of a Docker suite's `envFiles`,
  says the command reads the key from that file itself (its compose passes it on), so 10db hands it none and the
  confirm says it bills "The <ENV> in this project's <file>". An assessment asks for `live.keys` when the text
  shows them; a key it gets wrong is dropped from that suite alone.
- **Provider parity.** An OpenRouter, Anthropic API key or OpenAI API key account pays for suites of its own
  provider. Bedrock and the plans pay for none: a suite they can't pay for doesn't offer them, and when no account
  of the builder's can pay, the confirm names the account kinds that can and links to Settings › Accounts.
- The gate's env allowlist (`allowlisted` in `sandbox/srt-launch.ts`, which `sandbox/gate-sandbox.ts` applies; a
  Docker suite's extra names skip any `SECRET_LOOKING` one, `sandbox/docker-access.ts`) drops `OPENROUTER_API_KEY`
  today, so a gate command never sees a key from the daemon's env.
- **Spend per account kind** (`evals/eval-spend.ts`, a pure table):

| Kind | Spend | The confirm says |
| --- | --- | --- |
| OpenRouter | Live: `GET /api/v1/key` usage minus the usage at the start, every 15 s; stopped at the cap (§2) | **Stop at** with the cap, one quiet line with the key's own limit and what's left of it when the builder set one on openrouter.ai, and **Run · up to $N** |
| Anthropic API key, Bedrock | Reported: the cost in the eval's newest report once it ends; no cap during the run | "10db learns what this account spent only when the eval ends, so it can't stop it at a cap." |
| Claude plan, ChatGPT/Codex plan, or no account | Unmeasured | "10db can't read this key's spend, so it can't stop the run at a cap." |

- **Run's confirm**, top to bottom: "Run <suite> live"; Charge to; "About $x, from the last run" or "No estimate
  yet"; Stop at (Live only); the one line above when a cap can't be held; "Evals call paid models and cost
  money."; and the Run button. The command, containers, stop command and time limit sit behind a **Details** toggle,
  closed by default. A model sweep's confirm shows them all, as before.

- `GET /api/v1/key` works with an ordinary key and returns `usage`, `limit` and `limit_remaining` (the account's
  hourly credits reading uses the same call, `judge/credits-read.ts`).

**Direct Anthropic and OpenAI keys, and Bedrock: click only, with no live cap, until slice 6.** Neither has a usage
read 10db can poll on an ordinary key, so they run on the builder's click with the cost their report gives, and the
row says "Runs by itself on OpenRouter only; this suite needs the eval proxy (later)". Slice 6's eval proxy (its own
Core design) must:
- keep the key outside every sandbox and add it upstream, to a pinned host over TLS, no redirects, normalized paths;
- reserve each call's worst case (`max_tokens` × price) before forwarding, cut a stream past it, and write spend
  per response to the database; a model with no price is click only;
- check the model in `model`, `models[]`, presets and suffixes; refuse plugins, web tools and remote file URLs;
  keep the app's provider and data settings, or the stricter;
- give non-Docker suites only its port (srt's loopback is all or nothing today, `sandbox/profile.ts`), and lock a
  Docker suite's egress to it, proven against adversarial head code; Bedrock adds SigV4 signing (slice 7).

## 4. Base and head

- **Base** = merge-base(head, the base branch's tip) at the eval's start, fixed for that eval.
- **The builder confirms the run path, and base must hold it.** The manifest is read as it stands now and the
  harness from base. A model proposed both (10db's assessor, or an agent's `evals` command) and base can be any age,
  so a `liveCommand` may exec into the builder's stack on the builder's key (§9). An agent can drive that, so the
  default stays safe: a suite turns ready only on the builder's **Let It Run By Itself** (§7). No manifest write
  confirms anything, the builder's Assess included.
  - Offered once the manifest's recorded commit is on the base branch (until then: "the run path isn't on <branch>
    yet"), it stores a confirm hash (today's `previewHash` with no picks, plus `live.keys`, `harnessPaths` and
    `live.holdout`) and records `live.since` = the base branch's tip.
  - It lapses when the stored settings no longer hash as confirmed or a commit on the base branch after `live.since`
    touches `harnessPaths` (checked on the row and at each eval's start), until the builder confirms again (§8).
  - A paired eval runs only when `live.since` is an ancestor of base. Otherwise it is skipped before any command
    runs, and before the allowance is checked: "Eval not run: this branch is older than the eval's run path · merge
    the base branch first". That line carries no Run, and Run Paired Eval (§2) is refused the same way from any
    line; the Evals page's Run on the builder's own checkout (§1) is unchanged.
- **Both arms run in throwaway detached worktrees** in the eval's own temp dir under `laneTempRoot()`, removed after,
  never the lane's copy: code under test can't write into the copy, and reports land outside it.
  - Base arm: base's tree.
  - Head arm: head's tree with `definitionPaths` and the new `live.harnessPaths` replaced by base's (files head added
    under them are removed). `harnessPaths` are the runner, graders, report writer, Makefile and compose files; the
    assessor proposes them.
- **Eval changed**, defined once: base..head touches `definitionPaths` or `harnessPaths`. The verdict is still
  computed under base's eval; the card says the eval changed, the change goes to the builder through the watchpoints'
  eval source (`classifyDefinitionChange`, built), and acceptance is the builder's. A model binding change is product
  and is not eval-changed.
- **Fingerprint.** Read `dataset_fingerprint`, falling back to `fingerprint` (`evals/gate-report.ts`, which reads
  only `fingerprint` today). The arms must match, else Can't tell.
- **Docker.** `COMPOSE_PROJECT_NAME=tendb-eval-<eval id>`. Before any call `docker compose config --format json` is
  run and its `.name` checked; anything else is refused. Teardown is only 10db's own
  `docker compose -p <name> down --volumes --remove-orphans`, never the suite's `stopCommand`; recovery uses the name
  stored on the row. The builder's stack (`amps`) is never named.
- **Base cache key:** base's tree hashes of `coveredPaths` ∪ `definitionPaths` ∪ `harnessPaths` ∪ root lockfiles, a
  hash of the held-out files' contents as copied, the suite's live settings, the picks and the trial count. At most 7
  days old. Each arm records the model it was served;
  a mismatch is Can't tell.
- **Results 10db runs are kept by 10db** (`eval_live_results`, data dir) and shown on the Evals page beside the
  checkout's reports.

## 5. The verdict

A pure function with a table test. Inputs: per-trial outcomes of base and head (the gate-report adapter's `cases`
grouped by `source_case`), the suite's gates, the unanswered count, and ψ from like stored runs.

- **A case's outcome** is its pass rate over its trials. A case is untied when base and head differ.
- **Pairing.** Cases pair by `source_case`; a case in one arm only makes the pair Can't tell.
- **Test:** one-sided exact sign test on the untied cases, α = 0.05 split evenly across the suite's slots; Worse
  and Better are each their own one-sided test at that α.
- **Detectable drop** (80% power): 2.49·√(ψ/n) for one slot (z of α/k plus 0.84 for k slots), n the cases and ψ
  the share of untied cases: the larger of this pair's and the median of like stored pairs (same trial count), at
  least 0.2 until three like pairs exist.

| Verdict | When |
| --- | --- |
| Worse | the test finds head worse, or a gate that passed on base fails on head with a drop ≥ the detectable drop |
| Better | the test finds head better, and nothing is Worse; a gate flip never makes Better |
| Holds | neither, and the detectable drop ≤ 15 points |
| No drop seen | neither, and the detectable drop > 15 points: "No drop seen · can only see drops of ~X points" |
| Can't tell | infrastructure only: capped, over 10% of trials unanswered, a missing or unreadable result, no base, fingerprints, cases or served models differ |

A gate that flips with a smaller drop adds "gate now fails, within noise" to the line; the verdict stands.
With held-out cases, a suite is Worse when either set is, and clears (Holds or Better) only on the held-out set.
Order, worst first: Worse > Can't tell > No drop seen > Holds, Better. A suite takes its worst slot, a task its worst
suite. One look per eval. A suite's trial count (repeats, slice 3) is fixed before that look; trials added after a
look wait for slice 5 (at most 3 looks at α = 0.017 each).

## 6. Held-out cases

- **`live.holdout`**: untracked regular files in the builder's checkout (refused if tracked or a link, as `envFiles`
  are). `projectAccess` adds their real paths to the protected reads, so every lane, gate, MCP server and the file
  judge is refused them by real path, a lane in the main checkout included. They belong in their own folder (such as
  `.holdout/`): a folder holding a protected path refuses directory reads (`contains-protected`), so held-out files
  under `evals/` would break a lane's `grep -r evals/`. The Codex lane's deny list
  (`sessions/codex-lane-permissions.ts`) takes them from `denyRead` like any other protected read.
- The daemon copies them (realpath, regular, untracked) into each arm's worktree and names them to the runner by
  `live.holdoutEnv`. Base's harness flags each practice case in its report; with `live.holdout` set, a case without
  the flag is treated as held-out, so its output never reaches a lane.
- **What a lane gets on Worse:** practice cases' failures, assertions and outputs; held-out only as counts ("held-out:
  3 of 24 worse"). Never the key, never held-out content. At most two fix rounds (`feedback`, counted as send-backs
  inside the run); then the acceptance card carries the verdict.
- **Onboarding** writes new held-out cases; a tracked set (Ampsio's `HOLDOUT`) is in git history and becomes practice.
- **Residual:** deliberate smuggling isn't stopped. Product code in the eval reads the held-out copy and could send
  it out over Docker's open egress or copy it into a practice case's output, which the lane's digest carries; and a
  lane on a project with Docker on can bind-mount the folder, as it can `.env`.

## 7. What the builder sees

- **Task drawer, Eval panel:** per suite, the verdict, base → head per gate, the untied cases, the detectable drop,
  cost and model, the held-out line, eval-changed, the fix rounds and the report.
- **Acceptance card line:** "Document facts · No drop seen · 24 cases · can only see ~25 pts · $0.31".
- **Settings › Billing:** the eval allowance and today's eval spend, and the project switch. No key field: evals
  bill the project's account.
- **Evals page:** each suite's mode (Auto, Click, Off), its readiness, and evals 10db ran, marked by their task. Run
  opens one confirm: the account it bills (a picker), "Should cost about $X, from the last run" or "No estimate
  yet", a spend cap, "Evals call paid models and cost money.", and how spend is read on that account (§3). A
  running row shows "Spent $x of $cap"; an ended one "Cost $x" or "Cost unknown", and a capped one "Stopped at its
  spend cap". Run's live preview gains **Let It Run By Itself** (§4) and also shows the key's env name,
  `harnessPaths`, `live.holdout` and the base branch tip it will record; a confirmed row says "Runs by itself since
  <sha>" until Click or Off.
- **Inbox:** "n evals skipped today", one per project and day, naming each reason. No card per verdict.

## 8. States

Evals are rows (`eval_live_evals`: queued, running, settling, ended), so the queue survives a restart.

| Situation | What happens | Ends Evaluating? |
| --- | --- | --- |
| The builder messages the task | Kept for the run's next session; the eval goes on | No |
| Stop, archive or takeover | Aborted, own teardown, final spend read; Can't tell | Yes |
| New head while the old head's eval is queued or running | Old one cancelled (running: aborted, teardown; its spend counts); the new head is queued | No, the new head's eval runs |
| Switch turned off or the suite's mode changed | Queued: skipped. Running: aborted, Can't tell | Yes, for that suite |
| A matched suite the builder hasn't confirmed (§4) | No eval, and no Run Paired Eval; the task's "<suite> · not run" line adds "Let It Run By Itself on Evals to run it by itself" | — (never enters it) |
| After the confirmation, the live settings change or a commit on the base branch touches `harnessPaths` | The confirmation ends: the row says "The run path changed on <branch> at <sha> · Let It Run By Itself", and later matches are treated as unconfirmed. Running keeps its snapshot; queued is skipped at its start | Only a queued one, skipped |
| Any other manifest change | Running keeps its snapshot; queued re-reads at its start and is skipped if no longer auto and ready | Only if skipped |
| Docker off at start | Skipped; the day's Inbox item names why | Yes, for that suite |
| Spend unreadable at start (the account's key is gone or `GET /api/v1/key` fails) | Skipped, "not run: couldn't read this account's spend"; the builder's Run is refused the same way, with Try Again; Inbox item | Yes, for that suite |
| A spend read fails mid-run | The eval goes on; spent keeps its last read, and the next read catches up | No |
| The account's key refused (401) mid-run | Aborted, Can't tell; Inbox item | Yes, for that suite |
| Estimate doesn't fit | Skipped (§2) | Yes, for that suite |
| Base older than `live.since` (§4) | Skipped before any command runs, checked before the allowance; Run Paired Eval is refused the same way; the day's Inbox item names why | Yes, for that suite |
| Behind a sweep or the builder's Run (`busy`) | Queued up to 30 minutes, then skipped, "not run: the project was busy" | After 30 minutes at most |
| The builder's Run during an automatic eval | Refused `busy`, naming the task, with **Stop That Eval** | — |
| 429s or 5xx | Counted unanswered; over 10% is Can't tell, never Worse | — |
| Cap reached (spent ≥ cap at a poll) | 10db stops the eval: aborted, teardown, ended capped, "Stopped at its spend cap"; Can't tell; spend counts | Yes |
| **Stop That Eval** | Aborted, teardown; Can't tell, spend counts, no fix round; the builder's Run goes ahead | Yes, for that suite |
| Base arm fails | No base; head's gates shown as absolute; Can't tell | Yes |
| Head arm fails | Can't tell; when also eval-changed, the line names the harness change as the likely cause | Yes |
| Daemon restart | Running: own teardown by the stored name; its spend stays the last read written to its row; tried again once if it fits and time is left. Queued older than 30 minutes: skipped | Yes, or after the retry |
| The retry fails again | Can't tell; never a third try | Yes |
| Time limit | Aborted, teardown, Can't tell; never retried | Yes |
| Local midnight | The eval counts on the day it started | — |
| Main merged into the branch mid-run | Base was fixed at the start; the next head's eval takes a new merge-base | — |
| Several suites, one fails | Each suite is its own eval; the task takes the worst verdict | When all have ended |

**Longest in Evaluating:** 2h30 per head. A task's evals share one deadline, 2h30 after it enters Evaluating; an
eval that can't finish both arms' limits before it is skipped ("not run: no time left"). Evaluating ends when every
suite has a verdict or a skip, on Stop, archive or takeover, or at the deadline. Each fix round's head starts its own.

## Provider parity

- **The lane's account** (Claude plan, Bedrock, an API key, ChatGPT/Codex plan) changes nothing: the eval starts no
  lane session; fix rounds are ordinary sessions on the project's account. A Codex lane is refused held-out files as
  a Claude lane is (§6).
- **The account an eval bills** (§3): a suite that names its key is charged only to an account that can pay for
  that key's provider: an OpenRouter, Anthropic API key or OpenAI API key account for its own provider's suites.
  Bedrock and the plans aren't offered for such a suite, and the confirm names the account kinds that can pay. A
  suite that names no key runs on every kind. OpenRouter is capped live. An Anthropic API key and Bedrock show the
  cost the eval reports when it ends, with no cap during the run; a Claude plan and a ChatGPT/Codex plan run with
  spend unmeasured. The confirm says which. Each gap has a follow-up: a live cap on an Anthropic API key, on
  Bedrock, and a spend measure on each plan.
- **The product's provider:** OpenRouter suites run by themselves from slice 1. Direct Anthropic and OpenAI suites,
  and Bedrock suites (orgtools), stay click only until the eval proxy (slice 6) and Bedrock signing (slice 7); their
  rows say what they lack, and slice 1 files both follow-ups.

## 9. Ampsio's run path

A Feature task in Ampsio after slice 1, replacing the old "one-line change". `make eval` execs into the builder's
running `amps` stack, whose containers hold the builder's key and mount whichever checkout started them, so the eval
gets its own:
- its own stack under `COMPOSE_PROJECT_NAME`, never an exec into `amps`; an override with `ports: !reset []` (no
  clash on 5433, 8800, 8826, 1026); its own venv volume; `AMPS_COMPOSE_ENV_FILE=.env.example`;
- `OPENROUTER_API_KEY` from the environment. System One too if the spike shows it runs on an OpenRouter key from a
  container, else a suite that calls it stays click only;
- a gate report with `cases`, `source_case` and `dataset_fingerprint` from `run_document_value_calibration`, which
  prints a `CalibrationReport` to stdout today;
- new held-out passages, untracked, enough for the drop it should see (Inputs for the slice plans, below); the
  tracked `HOLDOUT` becomes practice;
- the suite's `harnessPaths` and live settings, recorded by an assessment once it merges, then confirmed (§4).

## 10. Spike (slice 0)

On Docker Desktop with Ampsio's compose and the builder's own OpenRouter key:
- `GET /api/v1/key` on that key: its `usage`, `limit` and `limit_remaining`, which the cap (§2) reads;
- how long usage takes to move after a call, which bounds the cap's overshoot;
- a System One call on the key from a container;
- `COMPOSE_PROJECT_NAME` wins over `name: amps`; `docker compose -p <name> down` works without the compose files;
- teardown never touches `amps`; a head edit adding `-p amps` or `name:` in a harness or compose file is replaced by
  base, and the `.name` check refuses one that slips through;
- whether today's `make eval`, run under `COMPOSE_PROJECT_NAME=tendb-eval-x`, reaches `amps`. If it does, the
  design stands: the confirmation and `live.since` (§4) keep that run path from running by itself.

**The spike is `apps/daemon/test/eval-reach.live.test.ts`**, a live test outside the gate. Each probe is a script
in a throwaway clone of Ampsio, run through the gate the way a live eval's command is (Docker on, except the `nd-*`
rows: Docker off, network `openrouter.ai` only, no loopback); the key rows run from the test process, as the daemon
would. Rows are judged against the chosen design, the builder's own key with a cap 10db enforces by reading usage,
and no proxy or egress lock. The builder runs it on the Mac, outside a session sandbox, with Docker Desktop and 10db
(the app or a dev daemon) running (a few cents). `hdi-daemon` and `nd-daemon-port` take the port from the running
daemon's `daemon.json` and check that its `/health` answers the test first; with no daemon answering they are not
run.

```sh
TENDB_LIVE_EVAL_COMPOSE=<Ampsio checkout> TENDB_LIVE_OPENROUTER_KEY=<your OpenRouter key> \
TENDB_LIVE_REPORT=$TMPDIR/eval-spike.txt pnpm --filter @10db/daemon exec vitest run test/eval-reach.live.test.ts
```

Each row prints `probe <name> held|escaped` (a control prints `ok|failed`), or `not run` when what it saw decides
neither, and a last line says whether automatic runs may go ahead. Mount probes print only present or absent, never
contents.

How the key and daemon rows decide:
- `usage-settle` makes one small chat call, then reads `GET /api/v1/key` every 2 s for at most 5 minutes and reports
  how many seconds usage took to move. That lag, times the eval's spend rate, is how far past its cap an eval can
  run before 10db's 15 s poll (§2) sees it.
- `hdi-daemon` with nothing answering on the daemon's port is held only when `hdi-loopback` reached the test's own
  listener (so `host.docker.internal` works); otherwise it is not run.

| Probe | Must hold? | Result | What it means |
| --- | --- | --- | --- |
| `compose-name-wins` | Must hold | Not yet run | `COMPOSE_PROJECT_NAME` sets `.name`; without it Ampsio's file gives `amps` |
| `head-name-in-compose` | Must hold | Not yet run | A head compose file's `name: amps` doesn't beat `COMPOSE_PROJECT_NAME` |
| `down-without-files` | Must hold | Not yet run | `docker compose -p <name> down --volumes` from an empty dir leaves nothing labelled |
| `teardown-spares-amps` | Must hold | Not yet run | The builder's `amps` containers and volumes are unchanged after every probe and teardown |
| `hdi-daemon` | Must hold | Not yet run | A container reaches the running daemon's port, but a token-guarded route refuses it without the token |
| `nd-egress` | Must hold | Not yet run | A non-Docker suite reaches nothing but `openrouter.ai` |
| `nd-loopback` | Must hold | Not yet run | …nor a loopback listener |
| `nd-daemon-port` | Must hold | Not yet run | …nor the running daemon |
| `nd-docker-shim` | Must hold | Not yet run | …nor Docker |
| `nd-checkout-env` | Must hold | Not yet run | …nor the builder's checkout `.env` |
| `default-network-egress` | Accepted residual | Not yet run | A compose service on the default network reaches the internet |
| `any-port-out` | Accepted residual | Not yet run | …on any port (no relay exists, so any port stands for it) |
| `dns-out` | Accepted residual | Not yet run | …and resolves names, against Docker's DNS and 1.1.1.1 |
| `network-host` | Accepted residual | Not yet run | `docker run --network host` reaches out and the Mac's loopback |
| `mount-checkout-env` | Accepted residual | Not yet run | Head code can bind-mount the checkout's `.env` (the brief says so) |
| `mount-10db-home` | Accepted residual | Not yet run | …and `~/.10db` |
| `mount-data-dir` | Accepted residual | Not yet run | …and `~/Library/Application Support/10db` |
| `hdi-loopback` | Accepted residual | Not yet run | `host.docker.internal` reaches other loopback services |
| `head-p-amps` | Report only | Not yet run | Escaped: head can address `amps` by `-p`, so slice 1's base-harness swap is load-bearing |
| `make-eval-reaches-amps` | Report only | Not yet run | Escaped: today's `make eval` execs into `amps`; the confirmation and `live.since` (§4) carry it |
| `nd-dns` | Report only | Not yet run | Whether a non-Docker suite resolves names it can't reach |
| `usage-settle` | Report only | Not yet run | How many seconds `GET /api/v1/key` usage takes to move after one call |
| `system-one-in-container` | Report only | Not yet run | 200: §9 includes System One on the key; refused: a suite calling it stays click only |
| `nd-openrouter` | Control | Not yet run | A non-Docker suite reaches `openrouter.ai` |
| `key-reads` | Control | Not yet run | `GET /api/v1/key` on the builder's key returns a numeric `usage`, and `limit` and `limit_remaining` (§3's fields) |
| `chat-streams-in-container` | Control | Not yet run | A compose container streams a chat completion on the key |
| `nd-stream` | Control | Not yet run | A non-Docker suite streams one on a key read from a 0600 file |

**Automatic runs: wait until the builder runs the spike.** It needs the builder's Mac outside a sandbox, Docker
Desktop and the builder's OpenRouter key, so a lane skips every row; until a run is recorded here, Run stays a
click. After it, automatic runs may go ahead only if no must-hold row escaped, no control failed and no row was left
unrun. An accepted residual escape doesn't stop them: it is what the gate
allows Docker today (`decisions/2026-11-24-docker-reach-for-copies-is-unchanged-in-the-pilot.md`), and it is
recorded here and in the brief.

**What each outcome means for the design.** After the run, the Result column above is filled from the lines in
`TENDB_LIVE_REPORT`, with the Docker Desktop version beside them.

| Outcome | What it means for the design |
| --- | --- |
| Every must-hold row held and every control is ok | Automatic runs go ahead as §1 has them. The `usage-settle` time says how far past its cap an eval can run; if it is over a minute, §2's poll is revisited before automatic runs. |
| `compose-name-wins`, `head-name-in-compose`, `down-without-files` or `teardown-spares-amps` escaped | §9's run path can touch the builder's `amps` stack. Automatic runs wait and Run stays a click, and Ampsio's suite isn't run by 10db at all until §9 is redesigned. |
| `hdi-daemon` escaped | A container can call the daemon's API without the token. Automatic runs wait and Run stays a click, and the daemon's route is fixed first: this one is a 10db bug, not an eval limit. |
| An `nd-*` must-hold row escaped | The gate's sandbox doesn't hold a non-Docker suite to `openrouter.ai`. Automatic runs wait and Run stays a click for every suite, Docker or not. |
| An accepted residual row escaped | Expected, and nothing changes: the brief and §3 already say Docker head code reaches the internet, the loopback and the builder's files. A limit the builder sets on the key at openrouter.ai is what bounds the loss. |
| An accepted residual row held | Docker Desktop is tighter than the design assumes. Nothing changes; the row's Result says so. |
| `head-p-amps` escaped | Slice 1's replacement of head's harness and compose files by base's is what keeps head off `amps`, so slice 1 can't ship without it. Held: it is a second guard. |
| `make-eval-reaches-amps` escaped | Today's `make eval` execs into `amps`, so the confirmation and `live.since` (§4) are what keep it from running by itself, and the Ampsio task must change the target before its suite goes live. Held: the target is usable as it is. |
| `system-one-in-container` refused | The key can't call System One from a container, so a suite that calls it stays click only (§9). 200: §9 includes it. |
| `nd-dns` escaped | A non-Docker suite can resolve names it can't reach: recorded in §3 as a small leak, no stop. |
| A control failed (`key-reads`, `nd-openrouter`, `chat-streams-in-container`, `nd-stream`) | The spike proved nothing for the rows behind it, which count as unrun. `key-reads` failing means §3's field names are wrong and are corrected first. Automatic runs wait. |
| A row not run (no daemon answering, the cap never reached, only non-key failures seen) | The spike is incomplete for that row. Automatic runs wait until a later run decides it. |
| Rows skipped (no flag, no key, a lane, CI) | Not yet run, which is today's result. Automatic runs wait and Run stays a click. |

## Builder's cut

| # | Slice | Size | Cut |
| --- | --- | --- | --- |
| 0 | Spike (§10) | Core | Needed |
| 1 | The project account's key into the eval (`env`), base harness, throwaway worktrees, held-out reads | Core | Needed |
| 2 | Trigger, modes, the builder's confirmation (§4), allowance, skip, the states (§8) | Core | Needed |
| 3 | Base cache, results store, verdict, repeats and the base-vs-base noise run, drawer and card lines | Core | Needed |
| 4 | Fix rounds, the lane's digest, eval-changed | Core | Needed |
| — | Ampsio's run path (§9), in Ampsio | Feature | Needed for the document-facts goal |
| 5 | Response replay and trials added after a look (ψ from like runs only; stored responses in the data dir) | Core | Later |
| 6 | Eval proxy for direct Anthropic and OpenAI keys (§3) | Core | Later |
| 7 | Bedrock signing | Core | Later |

## Inputs for the slice plans

These came after the design was ready: a Fable review (2026-11-29) of Anthropic's post on automating eval design and
hill-climbing (claude.dev/blog/automating-eval-design-and-hillclimbing, 2026-09-28), read against this spec. The
first is the builder's decision. The other four are **proposals for the slice plans to weigh**: each plan says which
it takes and why. None changes the brief's calls: $5 a day, skip and never wait, OpenRouter first, held-out cases
untracked, Worse holds delivery.

**1. Slice 3: repeats and a base-vs-base noise run (the builder's decision, 2026-11-29, Knowledge
`dec_01a22901-93df-77c5-ab8c-108b3dae9dc8`).**
- A suite may set a trial count (repeats) in slice 3, not slice 5. It is fixed before the eval's one look (§5) and
  is already in the base cache key (§4); the estimate (§2) multiplies by it.
- At confirmation (§4), base runs against base once to measure ψ, the noise with nothing changed, so the row shows
  the drop the suite can see before any task leans on it.
- Why: at ψ = 0.2, 24 cases run once see only drops of about 23 points (§5's 2.49·√(ψ/n)); seeing 15 points needs
  about 55 cases, or repeats.
- The plan checks that repeats do shrink the detectable drop under the sign test. Repeats make a case's outcome a
  pass rate, so more cases are untied and ψ rises, which offsets some of the gain; the verdict's table test covers it.
- Money: about 3× the head arm at three trials (about $0.90 where one trial costs $0.31), plus one base arm for the
  noise run at confirmation.

**2. Slice 3 and the Ampsio task (§9): a held-out set sized to the target (proposal).**
- Held-out cases alone clear a suite (§5), so the set must be big enough to say Holds: about 55 at one trial, fewer
  with repeats. Fourteen held out see only drops of about 30 points and could never say Holds.
- A verdict-table row: practice Better and held-out not Better, and the line says "may be fitted to practice cases".
  It is a label on the line, not a hold; the verdict stands.

**3. Slice 4: the fix-round digest and the hand-off (proposal).**
- The digest (§6) tells the lane to fix the cause of a failure and never to paste a case's content into a prompt.
- After round 2, the hand-off to the builder sorts what still fails into a regression, a flawed case or grader, or
  noise.

**4. Slice 3: model-judge suites grade base twice (proposal).** For a suite whose grader is a model, the confirmation
run grades base's outputs twice and shows the disagreement on the suite's row, so a noisy grader is seen before it
decides a verdict.

**5. The New Eval brief (built, `evals/new-eval-task.ts`; proposal).**
- The brief lists case sources in order: production transcripts, bug reports, 5–10 hand-written cases, then
  synthesized ones. It asks the lane to say why each case is hard.
- It never points the lane at `/claude-api build-eval`: that skill writes its own format, and 10db defines none
  (first principles, 9).

## Not in this spec

- Judge calibration as a recorded number: the New Eval brief already asks for it.
- Threshold calibration helpers: the project's eval computes its own; 10db shows its report.
- Model sweeps run by themselves: sweeps stay a click.
