# Live evals run themselves: a change to LLM work is measured before it ships

**Size.** Core: secrets, data sent out, the builder's money and a run's acceptance. Slice 5 of
`2026-11-25-10db-evals-design.md`, which waited on one product call: may a spend limit let 10db run live evals
unattended? The builder answered yes (2026-11-28).

**Status: draft, not ready to plan.** Round 1 of its review found ten blocking findings, listed at the end under
"Review round 1". The goal's first task resolves them and removes that section; nothing is planned or built from
this draft until then.

## Brief

**What changes for you.** When a task changes code that an eval covers, 10db runs that eval itself on real model
calls after the gate passes. It compares the change against the commit it branched from, on the same cases and the
same model, and puts the result on the task: **Worse**, **Holds**, **Better** or **Can't tell**, with the numbers,
the cost and what the eval can detect ("can see a drop of 12 points or more"). A worse result goes back to the lane
with the failing cases, at most twice, before it reaches you. You click nothing. Spending stays under a daily eval
allowance per project ($5 by default, Settings › Billing); past it you get the same Carry On Today card the daily
ceiling uses. Run stays on the Evals page for any run you want to start yourself.

**What it buys.** LLM work gets a gate the way code has one. Unattended tasks that touch prompts, models or
pipelines finish with evidence instead of stopping for a click (the Ampsio document-facts task is the first). And
the verdict is honest about noise: a paired comparison with three outcomes, not a pass rate that moves by luck.

**What could go wrong, and how we'd know.**
- *A key leaks.* Code an agent wrote runs with paid calls. The key never enters the run: a 10db proxy outside the
  sandbox adds it, and only to the suite's provider, its paths and its models. A Docker run's containers get no
  other way out. A spike proves this on Ampsio's compose before anything else is built; if it can't, automatic
  runs don't ship and Run stays a click.
- *Money runs away.* The proxy counts cost per response and refuses past the run's cap; the allowance stops new
  runs. Settings › Billing shows today's eval spend.
- *The lane games the eval.* Measured on coding agents (METR: o3 gamed visible scorers in 30% of runs). The
  verdict that clears a task comes from held-out cases the lane never sees, and a change that also edits its eval
  never clears on its own: it goes to your judgment.
- *Noise reads as a verdict.* Small suites can only see big drops. The verdict says Can't tell rather than guess,
  and each suite shows what it can detect.

**Calls you might disagree with.**
1. **On by default, $5 a day per project.** You turn it down or off. *Cost if wrong:* up to $5 a day you didn't
   expect, per project with live suites.
2. **Your own Run moves onto the proxy too,** so a run never reads your `.env` inside the sandbox. An app must take
   its provider's address from an environment variable (Ampsio needs a one-line change). A suite that can't stays
   click-only, as today.
3. **Held-out cases leave the repo.** They live untracked in your checkout, like `.env`. A suite without them still
   runs, and its card says the lane saw every case.
4. **Bedrock suites stay click-only** until the proxy signs Bedrock requests (a later slice); the page says so.
5. **A Worse verdict holds delivery like a failing gate.** After two fix rounds the acceptance card carries it, and
   you decide.

**What's needed from you.** Nothing now. You'll see screenshots of the three places this shows (the task's eval
panel, the acceptance card line, Settings › Billing) before they're built on.

---

## First principles

1. **An eval is the gate for LLM work, and its answer is statistical.** One run proves little. The verdict compares
   base and head on the same cases and reports Can't tell when the data can't decide.
2. **Run only when it can say something:** the run's own changed files match a suite's `coveredPaths` or
   `definitionPaths` (the matching `evalCoverageAfter` already does).
3. **Pay for the change, not the baseline.** The base arm depends only on the covered code, the eval and the model,
   so it is cached and paid for once per base.
4. **Cheap first.** The free arm runs in the gate as today. The live arm runs only after the gate passes, in
   batches, and stops when the verdict is clear.
5. **Money is a first-class limit.** Every run has an estimate before it starts and a hard cap the proxy enforces.
6. **The key never reaches agent code** (hard limit: reading secrets), and the run reaches only its provider (hard
   limit: sending data out).
7. **What clears a task, the lane never sees.** Practice cases teach; held-out cases decide.
8. **A change to the yardstick is not a result.** A diff that edits its own eval is judged by the old eval too, and
   the edit goes to the builder.
9. **10db defines no eval format** (the evals spec, call 1). It adds optional manifest fields a project's runner can
   honor, and works without them at lower resolution.

## The flow

```mermaid
flowchart TD
  A[Lane changes code] --> G[Gate passes, free arm included]
  G --> C{Changed files match a suite<br/>with live settings?}
  C -- no --> R[Review and delivery as today]
  C -- yes --> M{Suite mode}
  M -- click only or off --> N[Card line: not run, Run on the Evals page] --> R
  M -- auto --> E{Estimate fits today's<br/>eval allowance?}
  E -- no --> W[Run waits; Money card:<br/>Carry On Today or tomorrow]
  W -- carry on --> S
  E -- yes --> S[Eval sandbox + 10db proxy:<br/>key added outside, provider only]
  S --> B[Base arm: cached by covered code,<br/>eval, model; run once if missing]
  S --> H[Head arm in the run's copy]
  B --> P[Paired verdict per batch;<br/>add trials until clear or capped]
  H --> P
  P --> V{Verdict}
  V -- eval changed in the diff --> J[Old eval also runs on head;<br/>edit goes to the builder] --> AC
  V -- worse --> F{Fix rounds left?}
  F -- yes --> FB[Lane gets the practice cases' failures,<br/>held-out as counts only] --> A
  F -- no --> AC[Acceptance card: verdict,<br/>before → after, cost]
  V -- holds, better, can't tell --> AC
  AC --> R
```

## 1. When a live run starts

- **Trigger.** After a run's gate passes, `evalCoverageAfter` matches the run's changed files against the snapshot
  the run took at its start (unchanged). Each matched suite whose mode is **auto** and whose live settings are
  ready (§3) gets one eval for the run's head commit. The run's next step (review, QA or the acceptance check)
  waits for every eval of that head.
- **Where it sits.** An eval holds no lane slot: it runs through the unslotted gate runner as Run does today. A
  run waiting on it shows **Evaluating** with the suite and its spend so far.
- **One live run per project at a time**, as today (`busy`). Evals of several runs queue in the scheduler's order.
- **A fix round** (§6) evaluates its new head; the base arm is reused.
- **Modes per suite:** `auto` (default for a suite whose live settings are ready), `click` (Run only, today's
  behavior) and `off` (no Run either). The project switch "Run live evals by themselves" (Settings › Billing, on by
  default) turns every suite to click for that project.
- **The builder's Run is never counted or held**, matching the daily ceiling's rule for work the builder starts.

## 2. Money

- **Eval allowance per project and local day**, $5 by default, beside the daily ceiling's fields in Settings ›
  Billing. It is its own measure: eval calls go on the project's product key, not on 10db's account, so they don't
  spend the ceiling that brakes fix tasks, and fix tasks don't starve evals. Today's line shows eval spend.
- **Estimate before start.** `estimateRunCost` (built) scales the newest reference run's cost by price; a suite
  that reports per-case tokens is estimated from them times trials. Both arms count when the base isn't cached.
- **A run starts only when its estimate fits** what is left today. One that doesn't waits with a `ceiling` wait and
  raises the Money card: one per project, day and allowance; Carry On Today adds one allowance and releases it.
- **No reference run** (a suite's first live run): it may start with a cap of the smaller of $1 and what is left.
- **The hard cap is the proxy's.** Each run gets cap = min(estimate × 1.5, what is left today). The proxy prices
  each response from its usage (OpenRouter returns cost in `usage` when asked; to verify in the spike, else tokens
  × the catalogue's price) and answers 402 past the cap. A capped run's verdict is Can't tell, and its spend counts.

## 3. Keys and the way out: the eval proxy

**Why.** Today a live run reads the suite's env files inside the sandbox (`dotEnvReadable`), so the code under test
holds the key, and a Docker suite opens no host rules, so its containers reach any host. Fine for a click on code
the builder has seen; not for agent-written code nobody has.

**The proxy** lives in the daemon, one listener per eval run on a random loopback port, closed when the run ends.

- **Routes.** The manifest gains `live.keys`, each `{ env, baseUrlEnv, provider, paths? }`: the env var the app reads
  its key from, the env var it reads its provider's address from, and the provider (`openrouter`, `anthropic`,
  `openai`; `bedrock` later). The run's env gets `baseUrlEnv=http://<proxy>/<route>` and `env=tendb-run-<token>`,
  a token good for this run only.
- **Each request** must carry the token, go to one of the provider's paths (defaults per provider: OpenRouter's
  chat completions and System One routes), and name a model the run may use (its picks, or the suite's slots).
  The proxy swaps the token for the real key and forwards over TLS to the provider's own host. Streaming passes
  through. Anything else is refused and logged on the run.
- **Where the key comes from.** The daemon, outside every sandbox, reads it from the project's env file the suite
  names (the builder's setup comes along by default), or from a Keychain item set in Settings › Billing, which wins.
  The value is in no env, file, log, event or response a run or lane can read, and is scrubbed from the run's output.
- **Docker.** The run's compose gets a 10db override: every service joins one `internal` network, and a small 10db
  relay container on that network and the default bridge is the only way out, forwarding only to the proxy's port.
  The compose project name is per run, and the stop command plus `down --volumes` ends it.
- **Without Docker,** srt's host list holds only the proxy's loopback port; no provider host is opened.
- **The builder's Run uses the same proxy** once a suite has `live.keys`; a suite without them keeps today's
  env-file run, click only, with the page saying why it can't run by itself.
- **Readiness** (shown on the suite's row): live settings, a `liveCommand`, `live.keys` with a key the daemon can
  read, and for Docker the egress lock proven at the run's start. A run whose lock fails is refused before any
  call, with one Inbox item for the project.

**Spike first (slice 0).** On Docker Desktop with Ampsio's compose: the containers can't reach `example.com`, can
reach the proxy, hold no key in env or files, stream a chat completion and a System One call, and stop clean. It
also confirms OpenRouter's per-response cost. If the egress lock can't be made to hold, automatic runs stop here
and the rest of this spec waits.

## 4. Base and head

- **Head arm:** the suite's `liveCommand` in the run's own copy at its head.
- **Base arm:** the same command in a temporary detached worktree at the run's base commit, removed after.
- **The base cache key** is a hash over the tree hashes of the suite's `coveredPaths` and `definitionPaths` at base,
  the suite's fingerprint, the model and the trial count. Most commits to `main` touch no covered code, so a base
  is usually reused across every task on that suite.
- **Results 10db runs are kept by 10db** (`eval_live_results`, data dir): a lane's copy is removed when its work
  merges, and the Evals page reads these beside the checkout's reports.
- **Response replay (slice 5):** the proxy keeps each response keyed by provider, path, model, request body and trial
  index. A head request byte-equal to a base request of the same trial gets the base's response: an unchanged call
  can't differ by the change. On by default; a suite can turn it off.

## 5. The verdict

Inputs: per-case trial outcomes of base and head (the gate-report adapter's `cases`, grouped by `source_case`), the
suite's gates and minimums, and the unanswered count (availability stays apart from quality, as built).

- **Worse:** a gate that passed on base fails on head, or the paired test finds head worse (one-sided exact sign
  test on discordant source cases, α = 0.05).
- **Better:** the paired test finds head better and no gate fails.
- **Holds:** no gate fails and the test finds no difference. Shown with what the suite can detect: the drop it would
  catch with 80% power, from n and the discordance seen across its stored runs ("can see a drop of ~12 points").
- **Can't tell:** capped, more than 10% of trials unanswered, a missing result file, or no base.
- **Eval changed:** head's fingerprint differs from base's (§6). No paired verdict on the new eval alone.

A suite under 30 source cases is labeled "catches collapses only". The rule is a pure function with a table test.

**Adding trials.** A suite may name `live.repeatEnv`, the env var its runner reads a repeat count from. 10db then
runs head with one trial and adds trials, up to the suite's cap and the money cap, only while the verdict is Can't
tell and the next batch could change it. Without it, the suite's own default runs once.

## 6. Fix rounds, held-out cases and eval edits

- **Held-out cases.** The manifest gains `live.holdout`: untracked files in the builder's checkout (refused if
  tracked, as `envFiles` are), mounted read-only into the run and named to the runner by `live.holdoutEnv`. A lane
  can't read them: they're outside its copy (`outside-copy`). The verdict that reaches the acceptance card is the
  held-out one when the suite has held-out cases, else the practice one with "the lane saw every case".
- **What a lane gets on Worse:** for practice cases, the failing cases, their assertions and outputs; for held-out
  cases, only counts ("held-out: 3 of 24 worse; practice passes, so the change may fit the practice cases"). Never
  the key, never held-out content.
- **Fix rounds:** a Worse verdict sends the run back to implement with that digest as its next action (`feedback`),
  at most two rounds, counted as send-backs inside the run. Then the acceptance card carries the verdict.
- **Eval edits.** A diff that touches the suite's `definitionPaths`, a held-out file's name in the manifest or the
  model binding is `eval_changed`: head runs under the base's eval too (its definition files taken from base) for a
  paired verdict, and the definition change goes to the builder's judgment through the watchpoints' eval source
  (`classifyDefinitionChange`, built). The acceptance card for such a run is the builder's alone.
- **A Worse verdict holds delivery** as a failing gate does. A Holds, Better or Can't tell verdict is evidence on the
  acceptance card, and the existing acceptance rules decide.

## 7. What the builder sees

- **Task drawer, Eval panel:** per suite, the verdict chip, base → head per gate, the discordant cases, what the
  suite can detect, cost and model, the held-out line, the fix rounds, and the report.
- **Acceptance card line:** "Document extraction · Holds · 42 cases · 91% → 93% · can see 12 pts · $0.84".
- **Settings › Billing:** the eval allowance and today's eval spend, the project switch, the Keychain key per
  provider.
- **Evals page:** each suite's mode (Auto, Click, Off), its readiness, and runs 10db started marked by their task.
- **Inbox:** the Money card past the allowance; one item when a suite can't run by itself (egress lock failed, key
  refused with 401). No card per verdict.

## Provider parity

- **The lane's account** (Claude plan, Bedrock, API key, ChatGPT/Codex plan) changes nothing: the eval step starts
  no lane session, and fix rounds are ordinary sessions on the project's account.
- **The product's provider** is what the proxy speaks. OpenRouter, Anthropic and OpenAI-compatible keys work from
  slice 1. A Bedrock suite (orgtools) stays click-only, on today's env-file run, until the proxy signs SigV4 with the
  project's AWS profile (slice 6, a follow-up task filed with slice 1); its row says what it lacks.

## Failure handling

| Case | What happens |
| --- | --- |
| Estimate doesn't fit today's allowance | Run waits (`ceiling`), Money card |
| No reference run | Starts with a $1 cap |
| Proxy can't start, or the Docker egress lock fails | Refused before any call; one Inbox item; verdict Can't tell |
| Provider answers 401 | Run stops; one Inbox item "eval key refused"; Can't tell |
| 429 or 5xx | Counted unanswered; over 10% is Can't tell, never Worse |
| Cap reached mid-run | Proxy answers 402; Can't tell; spend counts |
| Base arm fails | No base; head's gates shown as absolute; Can't tell |
| Result file missing or unreadable | Can't tell |
| Time limit, stop, daemon stop, archive | Aborted, stop command, `down --volumes`; the eval is tried again once after a restart |
| Two runs' evals on one project | Queued behind the live one |

## Slices

| # | Slice | Size |
| --- | --- | --- |
| 0 | Spike: proxy and Docker egress lock on Ampsio's compose; OpenRouter cost per response | Core |
| 1 | Eval proxy, `live.keys`, key sources, egress lock, proxy cap; the builder's Run moves onto it | Core |
| 2 | Automatic trigger, modes, eval allowance, Money card, the Evaluating state | Core |
| 3 | Base arm and its cache, 10db's results store, the paired verdict, the drawer and card lines | Core |
| 4 | Fix rounds, held-out cases, eval-edit handling | Core |
| 5 | Response replay and added trials | Feature |
| 6 | Bedrock signing in the proxy | Feature |

**Ampsio onboarding** (a Feature task in Ampsio, after slice 1): read `OPENROUTER_BASE_URL` and System One's base
from the environment (the price table must still price by the real host), move `HOLDOUT` out of the tracked
calibration eval into an untracked file, honor `live.repeatEnv` and `live.holdoutEnv`, and record the suite's live
settings. The parked document-facts task runs after it.

## Not in this spec

- Judge calibration as a recorded number (a judge gates only past measured agreement with the builder's marks): the
  New Eval brief already asks for it; recording it is a later Feature.
- Threshold calibration helpers (precision at a threshold with a lower bound): the project's eval computes its own,
  as Ampsio's calibration eval does; 10db shows its report.
- Model sweeps run by themselves: sweeps stay a click; slice 5's paired early stop may later end a sweep step early.

## Review round 1 (to resolve, then delete this section)

Fable 5.2 (`us.anthropic.claude-fable-5-2`), 2026-11-28. Blocking findings first.

1. **Blocking, security. The Docker lock doesn't hold while the run has the engine socket.** The live command runs
   on the host under srt with the Docker socket. Head's Makefile, compose files and Dockerfiles are agent-written:
   they can add a service off the internal network, set `network_mode: host`, or `docker run -v
   <builder checkout>/.env:/e alpine cat /e`. The Docker daemon does the bind mount, so `dotEnvReadable` and srt's
   denies don't apply. A compose override merges networks (a service stays on `default` unless `!override` or
   `!reset`). Choose one: a filtering proxy on the Docker socket (binds only under the run's copy, no host
   network or privileged, only the internal network); or take everything that runs on the host side of the live
   command (compose files, Dockerfiles, the Makefile target and what it calls) from base and refuse auto when the
   diff touches them; or drop the lock and bound the key's blast radius instead (finding 22).
2. **Blocking, security. The spike only tests an honest compose.** Add adversarial probes run as code at head: a
   compose edit adding a default-network service; `docker run --network host`; bind mounts of the builder's
   `.env` and `~/.10db`; `host.docker.internal` to the daemon's port and other loopback services; DNS out of the
   internal network; the relay on any port but the proxy's; and the non-Docker path (finding 11).
3. **Blocking, data loss. `down --volumes` can delete the builder's dev database.** Ampsio's compose fixes
   `name: amps` and `make eval` execs into the builder's long-running stack. 10db sets
   `COMPOSE_PROJECT_NAME=tendb-eval-<run>`, verifies it with `docker compose config --format json` before the first
   call, tears down only by that exact name with its own command (never the suite's), refuses to run when the
   resolved name isn't its own, and recovers by the name stored on the row.
4. **Blocking, user-visible. The Ampsio claims are wrong.** `make eval` execs into the running `amps` stack, whose
   containers already hold the key (`env_file: .env`), sit on the default network and mount whichever checkout
   started the stack, so "head in the run's own copy" would grade the builder's checkout. A fresh per-run stack
   collides on published ports (5433, 8800, 8826, 1026), has an empty venv volume and needs PyPI for `uv sync`,
   and `backend-copy` relies on project `amps` for the shared venv. A lane's copy has no `.env`
   (`AMPS_COMPOSE_ENV_FILE=.env.example` is the hook). Two base URLs need env vars (`OPENROUTER_BASE_URL`,
   `SYSTEM_ONE_BASE_URL`), so two `live.keys` entries share one `env`. Design Ampsio's run path here and correct
   the brief's "one-line change".
5. **Blocking, user-visible. "Eval changed" keyed on `fingerprint` fires on every prompt change.** Ampsio's
   `fingerprint` is `task_fingerprint` (`apps/llm/registry.py:364`: instructions, wording, schemas); the eval's own
   hash is `dataset_fingerprint`, and `apps/daemon/src/evals/gate-report.ts:43` reads `fingerprint`. Read
   `dataset_fingerprint`, falling back to `fingerprint`; define eval-changed once (§5 and §6 disagree); the base
   cache key uses the same value.
6. **Blocking. Held-out cases aren't hidden.** (a) `outside-copy` covers only the worktrees folder
   (`sandbox/file-access.ts:71-77`), so a lane can read the builder's checkout by absolute path: add `live.holdout`
   real paths to the protected reads for lanes, gates and MCP servers, and say how a Codex lane's deny list gets
   them. (b) Head in the lane's copy lets code under test write held-out inputs into the copy, and the runner's
   report lands in its `evals/reports/`: run both arms in temporary detached worktrees removed after. (c) Moving
   the tracked `HOLDOUT` leaves it in git history: onboarding writes new held-out cases; the old ones become
   practice. (d) Say what happens for a lane in the main checkout.
7. **Blocking. The grader is agent-written code at head.** The verdict reads a file head's harness writes
   (`apps/llm/evals/*`, `reports.py`, `score_gates`), none of it necessarily in `definitionPaths`; stubbing the
   evaluator needs no eval-file edit. Add `live.harnessPaths` (or require `definitionPaths` to cover runner and
   graders), take them from base, treat a diff in them as eval-changed, and state the residual: product code runs
   in the grader's process, so a clearing verdict is evidence, not proof.
8. **Blocking, money. Spend can pass the cap and the allowance.** (a) Concurrent calls priced only at their end
   overshoot by concurrency × the largest call: reserve each call's worst case (`max_tokens` × price) before
   forwarding and cut a stream past it. (b) A model with no billed cost and no catalogue price is click only. (c)
   Spend lives in proxy memory: write it per response to the database; a retry's cap is what's left. (d) A dropped
   stream is still billed: drain to the usage chunk or price by tokens sent. (e) The proxy adds
   `usage: {include: true}` itself. (f) Cover "reference exists, estimate unknown".
9. **Blocking, stuck state and a repo rule.** An estimate above the whole allowance never fits, so the run waits
   and raises a card daily. Holding a builder-started task contradicts the ceiling decision and AGENTS.md
   ("unattended work skips what crosses a limit, finishes the rest, and leaves one Inbox item"). The ceiling's one
   `carryOns` counter (`accounts/auto-ceiling.ts:50`) would be shared. Give the allowance its own day and card
   key; an estimate over the full allowance never waits ("not run: costs about $X, over the allowance", with
   Run); decide wait or skip against the rule (a builder call).
10. **Blocking. No state table.** Missing: a builder message, Stop, archive or takeover while Evaluating; a fix
    round's head while the old head's eval is queued or running; manifest, mode or switch changed mid-eval;
    Docker off or key removed; a sweep holding `busy` for hours; the builder's Run refused `busy` behind auto
    evals; restart with evals queued (is the queue persisted?); the retry failing again; local midnight; base
    moved or main merged in; several suites where one fails. A timeout must not retry. State the longest a task
    can sit in Evaluating and what ends it.
11. Non-Docker: srt's loopback is all or nothing (`allowLocalBinding`, `sandbox/profile.ts:407`), so "only the
    proxy's port" needs srt's own host proxy under a name or a port-scoped rule in the patched srt. Add to the spike.
12. Proxy rules to state: upstream host pinned, no redirects; paths normalized; the model check covers `models[]`,
    presets and `:online`; `plugins` and web tools refused; remote `image_url`/file URLs refused or flagged; the
    app's `provider`, `zdr`, `data_collection` kept or the stricter wins; `.env` parsed as data from the builder's
    checkout only (realpath, regular file).
13. A gate flip alone shouldn't be Worse (91% vs a 90% minimum flips by chance): Worse only when the paired test
    agrees or the drop is past the detectable size; else "gate now fails, within noise".
14. Can't tell vs adding trials contradict: add an undecided outcome, and a fixed batch plan with a spending rule
    (for example at most 3 looks at α = 0.017).
15. Holds overstates on small suites: failing to reject isn't equivalence; the exact sign test needs ≥5
    discordant cases one way. Holds only when the detectable drop is under a stated bound (say 15 points), else
    "No drop seen · can only see X"; one-sided (2.49, not 2.8). Define a case's outcome under repeats, and which
    of several suites, slots and gates decides.
16. Base cache staleness: add the lockfile and harness paths to the key, a 7-day maximum age, a served-model match
    between arms, and the merge-base at eval time as the base.
17. The first target produces no verdict: `run_document_value_calibration` prints a `CalibrationReport` to stdout,
    with no gate report, `cases` or `source_case`, 24 passages, and forbids repeats. Say what the document-facts
    task will show, or scope onboarding to write a gate report.
18. Replay makes unchanged calls concordant by construction while the detectable-drop figure uses unreplayed
    runs: compute it from like runs. Stored responses hold held-out outputs: data dir only.
19. Slice 5 (verdict inputs and spend) and slice 6 (AWS credentials in the proxy) are Core.
20. Add a Builder's cut table. Proposed: slices 0-4 needed, 5-6 later.
21. Parity: say held-out cases stay hidden from a ChatGPT/Codex lane (finding 6a).
22. **Simpler, same safety, for OpenRouter:** mint a per-run key through OpenRouter's provisioning API with
    `limit` set to the run's cap and delete it when the run ends. The provider enforces the cap and a leaked key is
    worth at most the cap for the run's length; it removes 8a-8e and the Docker lock. The ordinary gate already
    runs agent code with the socket and open egress on a Docker project; the only new exposure is the key, and
    this bounds it. Costs: a provisioning key in Keychain once; direct Anthropic and OpenAI keys still need the
    proxy; whether OpenRouter enforces `limit` exactly is checked in the spike. Pair with 6b and 7.
