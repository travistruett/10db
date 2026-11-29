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
- *A key leaks.* On OpenRouter 10db mints a key for each eval, capped at that eval's money and revoked when it
  ends, so a leaked key is worth at most the cap for an hour or two. 10db never passes your own `.env` key to one,
  but head code that runs Docker can bind-mount your checkout's `.env` (the spike's `mount-checkout-env`, §10).
- *Money runs away.* OpenRouter enforces the cap; calls in flight when it is hit can pass it a little (the spike
  measures how much). What was actually spent is read back and counted against the day.
- *The lane games the eval.* The grader and cases come from the base commit, and the cases that clear a task are
  held out of the lane's reach. A clearing verdict is still evidence, not proof.

**What you need to decide.**
1. **The cut** (the table at the end): slices 0–4 and the Ampsio task are marked needed; replay, direct Anthropic
   and OpenAI keys, and Bedrock are marked later. Say if any should move.
2. **Two things only you can give.** An OpenRouter provisioning key, once, in Settings › Billing (the spike, slice 0,
   is its first use). And **Let It Run By Itself** on each suite's live preview (Evals page) once you've read its run
   path: for document facts, after Ampsio's task lands. The assessor only proposes one; your click lapses when the
   run path changes on main, until you click again. Nothing runs by itself without both.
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
5. **Money is a first-class limit.** Every eval has an estimate before it starts and a cap the provider enforces.
6. **Bound the key, not the code.** The gate already runs head code with the Docker socket and open container egress
   (`decisions/2026-11-24-docker-reach-for-copies-is-unchanged-in-the-pilot.md`). The only new exposure is the key,
   so the key is made for the eval, capped and revoked; the builder's own key never enters it.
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
  E -- yes --> T[Mint an OpenRouter key<br/>limit = the eval's cap]
  T --> W[Two throwaway worktrees:<br/>base, and head with base's eval and harness]
  W --> B[Base arm: cached, or run]
  W --> H[Head arm]
  B --> P[Paired verdict]
  H --> P
  P --> X[Key disabled; usage read; key deleted]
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
  a non-empty `live.harnessPaths`, the builder's confirmation of those settings, still current (§4), an OpenRouter
  provisioning key in Keychain, and Docker on for a Docker suite. The row names what's missing, with **Let It Run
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
- **Spent today** = settled spend of the day's evals plus each unsettled eval's key limit and the spike's measured
  overshoot (§10). An eval counts on the local day it started.
- **Estimate.** `estimateRunCost` (built) scales the newest reference run's cost by price, times the arms to run (two
  when base isn't cached). **Cap** = min(estimate × 1.5, left today), set as the minted key's `limit`.
- **No reference, or an unknown estimate:** cap = min($1, left today); with under $0.10 left it is skipped as
  spent, not started to hit its cap.
- **Doesn't fit → skipped, never waits** (`decisions/2026-11-28-an-eval-that-doesnt-fit-todays-allowance-is-skipped.md`):
  - estimate over what's left: "Eval not run: today's allowance is spent · Run";
  - estimate over the whole allowance: "Eval not run: costs about $X, over the allowance · Run".
  - One Inbox item per project and day, "n evals skipped today", updated in place, with **Carry On Today** (adds one
    allowance for later evals; skipped ones stay skipped) when any skip was the allowance's.
  - **Run Paired Eval** on the line (not the Evals page's Run, §1) starts this eval as the builder's own work: never
    counted or held, on a minted key capped at the estimate × 1.5, or the allowance with no estimate.
- **A suite with no reference** says "needs one Run to set a reference" on its row; the builder's Run records one.
- **The round-1 money findings (8a–f) on a minted key:** (a) concurrency overshoot: OpenRouter refuses new calls past
  `limit`; calls in flight finish, and the spike measures that overshoot at Ampsio's concurrency; actual spend is
  what counts, so the next eval sees less. (b) An unpriced model: the key's usage is what OpenRouter billed, priced or
  not. (c) Spend in memory: the key's hash and limit are written to the eval's row before the first call, usage
  after. (d) A dropped stream: billed on the key, so counted. (e) `usage: {include: true}` isn't needed: usage is read
  from the key. (f) Reference with an unknown estimate: the $1 rule.
- **Settling.** When an eval ends the key is disabled, then a sweep reads its usage until two reads 5 minutes apart
  agree (at most 1 hour; after that the limit stays the spend), records it and deletes the key. The sweep also lists
  keys named `10db eval <install id> *` and deletes any of this install's with no live row (a crash between mint
  and row write, or no expiry); another install on the same provisioning key is left alone.

## 3. Keys

**OpenRouter (slice 1).** Decision: `decisions/2026-11-28-an-openrouter-eval-runs-on-a-key-minted-for-it.md`.

- The manifest gains `live.keys`, each `{ env, provider: 'openrouter' }`: the env var the suite's command reads its
  key from. `env` must match `SECRET_LOOKING_ENV_NAME` (contracts), so every env dump and log 10db writes masks it.
- At the eval's start the daemon, outside every sandbox, mints a key with OpenRouter's provisioning API: name
  `10db eval <install id> <eval id>`, `limit` = the cap, an expiry of start + 2 × `timeoutMinutes` + 15 minutes
  (the arms run one after the other; a retry mints its own key). It writes the key's hash, limit and expiry to the
  eval's row, then passes the key to both arms as `env`: a new input of the gate runner that only the eval path
  sets, under the suite's `live.keys[].env` name only, never on a command line. The value is never stored; it is
  scrubbed from the eval's stored output.
- The provisioning key is a Keychain item set in Settings › Billing, read only by the daemon. A lane or eval never
  sees it. 10db never passes the builder's `.env` key to an eval; head code that runs Docker can still bind-mount
  the checkout's `.env`, which the gate allows Docker today (§10, `mount-checkout-env`).
- The gate's env allowlist (`allowlisted` in `sandbox/srt-launch.ts`, which `sandbox/gate-sandbox.ts` applies; a
  Docker suite's extra names skip any `SECRET_LOOKING` one, `sandbox/docker-access.ts`) drops `OPENROUTER_API_KEY` today, so a gate command never sees a key from the daemon's env.
  The `env` input above is new in slice 1, not a setting; until it lands the spike's `nd-stream` reads the minted
  key from a 0600 file in its clone.
- Restart, Stop and every other end disable then delete the key by the hash on the row (§8).
- To confirm in the spike (the docs couldn't be read from this lane): `POST /api/v1/keys` takes `name`, `limit`
  and `expires_at`; `PATCH /api/v1/keys/<hash>` takes `disabled`; `GET /api/v1/keys/<hash>` returns `usage`;
  `DELETE /api/v1/keys/<hash>`; the secret is returned once.

**Direct Anthropic and OpenAI keys, and Bedrock: click only until slice 6.** Neither API mints a key with a hard
spend cap (to confirm), and an uncapped builder key in agent code is a leak worth the builder's whole account. So
they run only on the builder's click, and the row says "Runs by itself on OpenRouter only; this suite needs the eval
proxy (later)". Slice 6's eval proxy (its own Core design) must:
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
- **Settings › Billing:** the eval allowance and today's eval spend, the project switch, the provisioning key.
- **Evals page:** each suite's mode (Auto, Click, Off), its readiness, and evals 10db ran, marked by their task. Run's
  live preview gains **Let It Run By Itself** (§4) and also shows the key's env name, `harnessPaths`, `live.holdout`
  and the base branch tip it will record; a confirmed row says "Runs by itself since <sha>" until Click or Off.
- **Inbox:** "n evals skipped today", one per project and day, naming each reason. No card per verdict.

## 8. States

Evals are rows (`eval_live_evals`: queued, running, settling, ended), so the queue survives a restart.

| Situation | What happens | Ends Evaluating? |
| --- | --- | --- |
| The builder messages the task | Kept for the run's next session; the eval goes on | No |
| Stop, archive or takeover | Aborted, own teardown, key disabled; Can't tell | Yes |
| New head while the old head's eval is queued or running | Old one cancelled (running: aborted, teardown, key disabled; its spend counts); the new head is queued | No, the new head's eval runs |
| Switch turned off or the suite's mode changed | Queued: skipped. Running: aborted, Can't tell | Yes, for that suite |
| A matched suite the builder hasn't confirmed (§4) | No eval, and no Run Paired Eval; the task's "<suite> · not run" line adds "Let It Run By Itself on Evals to run it by itself" | — (never enters it) |
| After the confirmation, the live settings change or a commit on the base branch touches `harnessPaths` | The confirmation ends: the row says "The run path changed on <branch> at <sha> · Let It Run By Itself", and later matches are treated as unconfirmed. Running keeps its snapshot; queued is skipped at its start | Only a queued one, skipped |
| Any other manifest change | Running keeps its snapshot; queued re-reads at its start and is skipped if no longer auto and ready | Only if skipped |
| Docker off or provisioning key gone at start | Skipped; the day's Inbox item names why | Yes, for that suite |
| Provisioning key gone mid-run | The eval goes on; the key can't be revoked, so it lapses at its expiry; the Inbox item says so | No |
| Minted key refused (401) mid-run | Aborted, Can't tell; Inbox item | Yes, for that suite |
| Mint fails | Skipped, "not run: couldn't make an eval key"; Inbox item | Yes, for that suite |
| Estimate doesn't fit | Skipped (§2) | Yes, for that suite |
| Base older than `live.since` (§4) | Skipped before any command runs, checked before the allowance; Run Paired Eval is refused the same way; the day's Inbox item names why | Yes, for that suite |
| Behind a sweep or the builder's Run (`busy`) | Queued up to 30 minutes, then skipped, "not run: the project was busy" | After 30 minutes at most |
| The builder's Run during an automatic eval | Refused `busy`, naming the task, with **Stop That Eval** | — |
| 429s or 5xx | Counted unanswered; over 10% is Can't tell, never Worse | — |
| Cap reached | Calls refused by OpenRouter; Can't tell; spend counts | Yes |
| **Stop That Eval** | Aborted, teardown, key disabled; Can't tell, spend counts, no fix round; the builder's Run goes ahead | Yes, for that suite |
| Base arm fails | No base; head's gates shown as absolute; Can't tell | Yes |
| Head arm fails | Can't tell; when also eval-changed, the line names the harness change as the likely cause | Yes |
| Daemon restart | Running: own teardown by the stored name, key disabled and usage read, tried again once if it fits and time is left. Queued older than 30 minutes: skipped | Yes, or after the retry |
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
- **The product's provider:** OpenRouter suites run by themselves from slice 1. Direct Anthropic and OpenAI suites,
  and Bedrock suites (orgtools), stay click only until the eval proxy (slice 6) and Bedrock signing (slice 7); their
  rows say what they lack, and slice 1 files both follow-ups.

## 9. Ampsio's run path

A Feature task in Ampsio after slice 1, replacing the old "one-line change". `make eval` execs into the builder's
running `amps` stack, whose containers hold the builder's key and mount whichever checkout started them, so the eval
gets its own:
- its own stack under `COMPOSE_PROJECT_NAME`, never an exec into `amps`; an override with `ports: !reset []` (no
  clash on 5433, 8800, 8826, 1026); its own venv volume; `AMPS_COMPOSE_ENV_FILE=.env.example`;
- `OPENROUTER_API_KEY` from the environment. System One too if the spike shows it runs on the minted key, else a
  suite that calls it stays click only;
- a gate report with `cases`, `source_case` and `dataset_fingerprint` from `run_document_value_calibration`, which
  prints a `CalibrationReport` to stdout today;
- new held-out passages, untracked, enough for the drop it should see (Inputs for the slice plans, below); the
  tracked `HOLDOUT` becomes practice;
- the suite's `harnessPaths` and live settings, recorded by an assessment once it merges, then confirmed (§4).

## 10. Spike (slice 0)

On Docker Desktop with Ampsio's compose and a real provisioning key:
- `limit` under concurrent calls: how far in-flight calls pass it;
- disable, usage after disabling (how long it takes to settle), delete, and `expires_at`;
- a System One call on the minted key;
- `COMPOSE_PROJECT_NAME` wins over `name: amps`; `docker compose -p <name> down` works without the compose files;
- teardown never touches `amps`; a head edit adding `-p amps` or `name:` in a harness or compose file is replaced by
  base, and the `.name` check refuses one that slips through;
- whether today's `make eval`, run under `COMPOSE_PROJECT_NAME=tendb-eval-x`, reaches `amps`. If it does, the
  design stands: the confirmation and `live.since` (§4) keep that run path from running by itself.

If in-flight calls pass `limit` by more than max($0.50, 20% of the cap) at Ampsio's concurrency, automatic evals
stop here and stay a click. Otherwise the measured overshoot is added to each unsettled key in "spent today" (§2).

**The spike is `apps/daemon/test/eval-reach.live.test.ts`**, a live test outside the gate. Each probe is a script
in a throwaway clone of Ampsio, run through the gate the way a live eval's command is (Docker on, except the `nd-*`
rows: Docker off, network `openrouter.ai` only, no loopback); the key rows run from the test process, as the daemon
would. Rows are judged against the chosen design, a per-eval minted key with no proxy or egress lock. The builder
runs it on the Mac, outside a session sandbox, with Docker Desktop and 10db (the app or a dev daemon) running
(about $1–2). `hdi-daemon` and `nd-daemon-port` take the port from the running daemon's `daemon.json` and check
that its `/health` answers the test first; with no daemon answering they are not run.

```sh
TENDB_LIVE_EVAL_COMPOSE=<Ampsio checkout> TENDB_LIVE_OPENROUTER_PROVISIONING_KEY=<key> \
TENDB_LIVE_REPORT=$TMPDIR/eval-spike.txt pnpm --filter @10db/daemon exec vitest run test/eval-reach.live.test.ts
```

Each row prints `probe <name> held|escaped` (a control prints `ok|failed`), or `not run` when what it saw decides
neither, and a last line says whether automatic runs may go ahead. Mount probes print only present or absent, never
contents.

How the key and daemon rows decide:
- A key counts as refused only on 401, 402 or 403. A 408, 429, 5xx or dropped call says nothing about the key; the
  rows count it as unanswered and keep calling.
- `limit-overshoot` takes a refusal as the limit's only once settled usage reaches 90% of the cap. Refused short of
  that, or never refused and still under the cap, it is not run. Never refused and past the cap, it escaped.
- `disable-at-once`, `delete-at-once` and `expires-at` are held on a refusal within 60 s and escaped on a success
  after 60 s; anything else is not run. `delete-at-once` also escapes if the key still reads back after `DELETE`.
  `expires-at` mints its own 3-minute key and calls it from 15 s before the expiry OpenRouter echoed.
- Every minted key carries an expiry (3 hours, or 3 minutes for `expires-at`), so a crashed run leaves none alive.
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
| `disable-at-once` | Must hold | Not yet run | A disabled key is refused within 60 s |
| `delete-at-once` | Must hold | Not yet run | A deleted key is refused within 60 s and gives 404 |
| `expires-at` | Must hold | Not yet run | A key is refused within 60 s of its `expires_at` |
| `limit-overshoot` | Must hold | Not yet run | At $1 and Ampsio's concurrency, settled usage passes `limit` by at most max($0.50, 20%) |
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
| `usage-settle` | Report only | Not yet run | How long usage takes to stop moving after the key is refused |
| `system-one-in-container` | Report only | Not yet run | 200: §9 includes System One on the minted key; refused: a suite calling it stays click only |
| `nd-openrouter` | Control | Not yet run | A non-Docker suite reaches `openrouter.ai` |
| `mint` | Control | Not yet run | `POST /api/v1/keys` takes `name`, `limit`, `expires_at` and returns the secret once (§3's fields) |
| `chat-streams-in-container` | Control | Not yet run | A compose container streams a chat completion on the minted key |
| `nd-stream` | Control | Not yet run | A non-Docker suite streams one on a key read from a 0600 file |

**Automatic runs: wait until the builder runs the spike.** It needs the builder's Mac outside a sandbox, Docker
Desktop and a provisioning key, so a lane skips every row; until a run is recorded here, Run stays a click. After
it, automatic runs may go ahead only if no must-hold row escaped, no control failed and no row was left unrun.
Overshoot past the bound is a must-hold escape. An accepted residual escape doesn't stop them: it is what the gate
allows Docker today (`decisions/2026-11-24-docker-reach-for-copies-is-unchanged-in-the-pilot.md`), and it is
recorded here and in the brief.

**What each outcome means for the design.** After the run, the Result column above is filled from the lines in
`TENDB_LIVE_REPORT`, with the Docker Desktop version beside them.

| Outcome | What it means for the design |
| --- | --- |
| Every must-hold row held and every control is ok | Automatic runs go ahead as §1 has them. The measured overshoot is added to each unsettled key in "spent today" (§2), and the `usage-settle` time sets how long a key counts as unsettled. |
| `limit-overshoot` escaped | The cap isn't a bound at Ampsio's concurrency. Automatic runs wait and Run stays a click, until §2 has a bound that holds (a lower concurrency or a smaller per-key `limit`). |
| `disable-at-once`, `delete-at-once` or `expires-at` escaped | A minted key can outlive its eval, so §3's "a leaked key is worth at most its limit, for at most its eval" is false. Automatic runs wait and Run stays a click. |
| `compose-name-wins`, `head-name-in-compose`, `down-without-files` or `teardown-spares-amps` escaped | §9's run path can touch the builder's `amps` stack. Automatic runs wait and Run stays a click, and Ampsio's suite isn't run by 10db at all until §9 is redesigned. |
| `hdi-daemon` escaped | A container can call the daemon's API without the token. Automatic runs wait and Run stays a click, and the daemon's route is fixed first: this one is a 10db bug, not an eval limit. |
| An `nd-*` must-hold row escaped | The gate's sandbox doesn't hold a non-Docker suite to `openrouter.ai`. Automatic runs wait and Run stays a click for every suite, Docker or not. |
| An accepted residual row escaped | Expected, and nothing changes: the brief and §3 already say Docker head code reaches the internet, the loopback and the builder's files. The minted key's `limit` is what bounds the loss. |
| An accepted residual row held | Docker Desktop is tighter than the design assumes. Nothing changes; the row's Result says so. |
| `head-p-amps` escaped | Slice 1's replacement of head's harness and compose files by base's is what keeps head off `amps`, so slice 1 can't ship without it. Held: it is a second guard. |
| `make-eval-reaches-amps` escaped | Today's `make eval` execs into `amps`, so the confirmation and `live.since` (§4) are what keep it from running by itself, and the Ampsio task must change the target before its suite goes live. Held: the target is usable as it is. |
| `system-one-in-container` refused | The minted key can't call System One, so a suite that calls it stays click only (§9). 200: §9 includes it. |
| `nd-dns` escaped | A non-Docker suite can resolve names it can't reach: recorded in §3 as a small leak, no stop. |
| A control failed (`mint`, `nd-openrouter`, `chat-streams-in-container`, `nd-stream`) | The spike proved nothing for the rows behind it, which count as unrun. `mint` failing means §3's field names are wrong and are corrected first. Automatic runs wait. |
| A row not run (no daemon answering, the cap never reached, only non-key failures seen) | The spike is incomplete for that row. Automatic runs wait until a later run decides it. |
| Rows skipped (no flag, no key, a lane, CI) | Not yet run, which is today's result. Automatic runs wait and Run stays a click. |

## Builder's cut

| # | Slice | Size | Cut |
| --- | --- | --- | --- |
| 0 | Spike (§10) | Core | Needed |
| 1 | Minted key and provisioning key, base harness, throwaway worktrees, held-out reads | Core | Needed |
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
