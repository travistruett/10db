# apps/daemon/src/evals

- `evals/` reads a registered project's eval results and shows them. 10db defines no eval format: it reads each
  project's own and runs no eval. Reading calls no model and writes nothing; only the assessor (below) asks one. Definitions and the manifest's path checks are read
  at HEAD through `Git.survey` (the tracked list). Results are read from the checkout's working tree
  (`result-files.ts`), because projects keep them out of git (ampsio's `evals/reports/` is gitignored): only
  `.json` files under each tracked `X/evals/reports` and `X/evals/lane-pipeline/baselines`, found with `readdir`
  entries that are real files (a symlink is never followed), at most 2,000 files, 1 MB each and 32 MB in all; past a
  cap the rest are counted as skipped. The cache key is HEAD plus the result files' count and newest mtime, so a new
  local report shows on the next open.
- `markers.ts` is the rule table over tracked paths: gate reports (`evals/reports/<task>/<UTC time>.json`),
  lane-pipeline baselines (`evals/lane-pipeline/baselines/<rigor>.json`), definition files by name (listed as
  unlinked until a manifest links them) and `claude plugin eval` cases (`<evals dir>/<case>/prompt.md`, one suite per
  evals dir, no results read). `gate-report.ts` and `lane-pipeline.ts` are the adapters: each has its own loose zod
  schema of only the fields read and maps to `ParsedRun` (`run-summary.ts`). A file that fails its schema is
  counted, logged at debug and left out, never thrown. A new format is a marker, an adapter and a case in
  `read-results.ts`.
- `read-results.ts` keeps the parsed results per checkout while HEAD stays put (memory only). `build.ts` lays the
  manifest over them: the list's order, the unlinked files, the drawer and its flaky cases (a source case with a
  failed and a passed trial over the last eight runs).
- The manifest is an app setting (`evals-manifest:<project id>`, `manifest-store.ts`), recorded by 10db's assessor or an
  agent (`evals <projectId> <file>` in the agent skill) and never a file in the repository. `service.ts` records it only
  when every `definitionPaths` entry is tracked at HEAD and every `coveredPaths` glob holds a tracked file (matched as
  a hazard's glob, `guard`'s `classifyPath`); else it answers the untracked names and keeps nothing. A suite's `live.envFiles` entry (untracked by nature: it holds secrets) must be a regular file in the working tree (`lstat`, so no link), else it is refused the same way. `live` (contracts `EvalLiveRun`) is what a suite's Run needs from the gate sandbox (Docker, env files readable never writable, hosts, loopback, a stop command, a time limit); a manifest refuses `live` without `liveCommand`. A recording emits
  the project's change event.
- `live.models` (contracts `EvalLiveModels`) names the env var a suite's live command reads its models from and
  the ids it takes: `'openrouter'` (ids as given, each an `EvalModelId`) or `choices` (the project's names, each with
  its model). Its env name is refused when reserved (`isReservedEnvName`, in contracts' `sandbox-env-names.ts`: the shell's,
  make's and tools' own variables, the names the sandbox sets or passes through, `TENDB_*` and secret-looking names). The assessor asks for it and records the file that binds a suite's model among its covered paths; an
  invalid `live.models` is dropped from that suite alone (`assess-answer.ts`), never the whole answer.
- It imports `catalogue` (`joinOpenRouterId`, for the candidates), `git` (types), `guard`, `events` (types), `log` (types), `clock` (types), `preview` (the process ledger), `verify` (types) and `@10db/db`.
- Availability is kept apart from quality: a gate report's `outcomes` other than `ok` and `validation_failed`
  (the model answered, malformed) are a model's `unanswered` trials. A trend point is `evalChanged` when its
  fingerprint differs from the run before it. `definitionChangedAt` is the last commit of a suite's definition
  paths (`Git.lastChangedAt`, read once per HEAD) when it is more than 12 hours after the latest run: a run
  is often committed with its eval soon after, which isn't a change.
- Call sites (`call-sites.ts`): the manifest's `callPatterns` (how the project marks a unit of LLM work, such as
  `@register_task`) are searched at HEAD with `Git.grepAt` (`git grep -E` on the commit's objects, binary files
  skipped, no textconv, a partial clone not read, at most `MAX_CALL_SITES` lines across the patterns). With no
  pattern recorded the stock SDK table (`STOCK_CALL_PATTERNS`) runs instead. Nothing is searched before an
  assessment. A site outside every suite's `coveredPaths` (matched as a hazard's globs), not in an eval definition
  file and not in a file an assessed gap names, is a `found` gap beside the manifest's `assessed` ones. A commit's
  sites and files are read once and kept (the newest 16 reads), so a new HEAD costs one search: about 20 ms for one
  recorded pattern on orgtools, about 0.7 s for the six stock ones.
- Drift (`drift.ts`): once HEAD moves past the manifest's commit, the page says what the manifest misses: unlinked
  eval files the assessed commit didn't track, uncovered sites it didn't have (by label, path and line text, so a
  line that only moved isn't new), and manifest paths HEAD no longer tracks. It raises no Inbox item. A commit that
  can't be read any more counts no site as new.
- Sweeps' money rules (`sweep-cost.ts`, pure): `estimateRunCost` scales the reference run's cost by output price
  (unknown when either price or the reference is, or the reference is free) and `sweepNext` owns every end of a
  sweep, `found` included: `cheapest` ends `found` at the first pass, `stopped`·cost_unknown at a settled step
  whose cost is unknown, and starts the next waiting step only when its estimate is known and fits `cap - spent`,
  else `done`·capped (`done` when nothing waits); `try` runs every step, an unknown estimate included, and ends
  `done`·capped only before a step whose known estimate does not fit. Spent counts known costs; amounts compare
  in whole micro-dollars so an exact fit fits. The caller sorts a `cheapest` sweep's steps by estimate
  (cheapest first) before the first call and calls only once no step is running.
- Candidates (`candidates.ts`, `GET /projects/:id/evals/:suite/candidates`): for an `openrouter` suite every
  non-deprecated OpenRouter entry of the catalogue (an enabled profile reaches OpenRouter through the same entry);
  for a `choices` suite its choices, named by the choice. Each carries the entry's output price, the joined model's
  Intelligence, the estimate and its newest result in the suite; the list is cheapest first, unpriced last. The
  reference for estimates is the newest run's cheapest passing model that has a cost, else its first with a cost.
  A suite with no `live.models` has none.
- Live runs take models and sweeps run them (`model-env.ts`, `live-runs.ts`, `sweeps.ts`, `eval_sweeps`): a run
  started with picks sets the suite's `live.models.env` to `modelEnvValue(models, picks)` (each pick an `EvalModelId`
  or a choice's name, joined by commas, at most ten; the one place a pick becomes a value; `BadModel` otherwise) as
  the gate request's `modelEnv`, never on the stop command, and stores `models_json` and `sweep_id`. `previewHash`
  covers the picks, and `stopLeftBy` hashes with the row's. While a sweep is `running` the project is `busy` for a
  Run and for another sweep, whichever step is between runs; a step starts only while its sweep is `running`,
  checked in the write that inserts its run. A sweep (`start`) checks the hash over its picks, sorts a `cheapest`
  sweep's steps by estimates it computes itself, then runs one step at a time: when a step's run settles (`onSettled`,
  after the row ended) it re-reads the sweep in one write, reads the suite's newest result since the step began that
  names the step's model, and `sweepNext` ends the sweep or marks the next step. Before each step the suite is
  checked against the sweep's hash. Any throw ends the sweep `stopped`·refused with its text; a Stop, an archive and
  a daemon stop end it before its run is aborted (`stopped`·by_you or ·interrupted), so no paid run starts after
  them; a start after a crash ends a `running` sweep `stopped`·interrupted and resumes nothing. An ended sweep never
  changes again.
- By Model (`models.ts`, `GET /projects/:id/eval-models`, not under `/evals/` where `models` would be a suite key):
  each model's newest result per suite, its cost for one run of each (unknown if any is) and the median of its p50s.
  A result from a run whose fingerprint differs from the suite's newest run is `olderEval`. Compare is the UI's join.
- Covered tasks (`coverage.ts`, `task-coverage.ts`): the runner records an `eval_coverage` evidence row (no
  migration) as a run's first session starts: each manifest suite with `coveredPaths` as the manifest stood, and
  the time of the commit the run branched from, so a lane that edits the manifest mid-run cannot drop its own
  marker. After the gate (`evalCoverageAfter`, beside `reviewForcedAfter`, and in `finishWithoutGate`) the run's own
  changed files are matched against that snapshot as a hazard's globs match (`matchedSuites`) and a newer row
  records the matches, the last commit's time and what each suite last showed before. `coverageOf` (pure) reads a
  suite's runs by time: before is the newest run older than the branch point, after the first newer than the last
  commit; `not_run`, `passing`, `failing`, `regressed` (a model that passed before fails after) and `eval_changed`
  (the fingerprints differ). `GET /projects/:id/eval-markers` (card markers) and `GET /tasks/:id/eval-coverage`
  (the drawer) read the newest row per task and the results as they are now, so a result that lands later changes
  the marker with no event. The run's one Inbox card, the acceptance card when one is raised, gains a line per
  touched suite with the live command; no card is made for a suite alone. The manifest is written only by the builder and their own sessions: the daemon's data dir, which holds the
  UI token the CLI needs, is a protected read for lanes (`sandbox/protected-reads.ts`), so a lane can't reach the
  route; the snapshot additionally keeps the globs fixed for the run. A snapshot's `baseAt` is the time it is taken
  (the run's start), not the base commit's time, so a result written after earlier work landed counts as before. The
  same lines close the no-gate check card, the pass check card and the skipped/config card.
- Definition changes (`definition-change.ts`): `classifyDefinitionChange(path, patch)` reads one definition file's unified
  patch by line patterns (bar lowered: a `minimum_rate`/`min_rate`/`threshold` number that went down; cases removed;
  golden changed; grader changed; model judge added; else `unclassified`) and names the line each kind came from. It
  is pure and calls no model, so it is the same on every provider. A manifest `bar` edit is an app setting, not a
  patch line, and is not read. The watchpoints' eval source (`watchpoints/eval-definition-source.ts`) uses it.
- Switch (`switch-task.ts`, `POST /projects/:id/evals/:suiteKey/switch`, `EvalSwitchBody`): files "Switch <slot or suite>
  to <model>" as a normal task through `makeTask`, in the areas the suite's `coveredPaths` fall in (each glob's literal
  prefix). The brief holds the winning report and cost (the suite's latest result naming the model), every suite whose
  latest result names the same slot (the slot comes from the body, else from that result), the project's eval skills,
  and "edit code and run free checks only". 10db never edits the binding or runs a suite: the suites on the slot show
  "<suite> · not run" on the task through the covered-task marker, because the assessment records the binding file
  among `coveredPaths`.
- New Eval (`new-eval-task.ts`, `POST /projects/:id/evals/tasks`, `NewEvalRequest`): files a normal task on the
  project's account, "Write the eval for <behavior>", through the ordinary task-create path (`createTask`). The
  wizard sends structured answers: the goal sentence, examples each with its input and what a good answer does, and a
  real answer with the builder's good or bad mark where there is one (the brief says never to change either), the check kind and rule, the bar (every time, 9 in 10,
  7 in 10), model ids, a cost cap and cheapest-or-best (no model named means the one the code uses today). The brief renders them as sections and keeps the older
  free-text ones (Decision, Evidence, Oracle, Coverage and bar, Models) only when filled, so a Plan's PlanEval
  still files. Execution is not asked: the brief states the default (the free check runs in the gate; a paid run
  only when the builder starts it). It also holds the paths the behavior lives in, the project's eval skills and a
  few existing suites as format examples, and forbids the live command and any paid model call. An AI judge's
  brief says to measure its agreement with the builder's marks first, or to say it is unchecked when there are none. The skills are the tracked
  `.claude/skills/*/SKILL.md` and `.agents/skills/*/SKILL.md` at HEAD whose front matter name or description
  mentions evals; the brief gives each one's name and file path, so a Claude or Codex lane uses it by name or
  reads the file. With none, it points at the existing eval files. The task's areas are those the `where` paths
  fall in, else the catch-all or the first area. It reads, files a task and runs nothing.
- Suggestions (`suggest.ts`, `suggest-prompt.ts`, `suggest-answer.ts`, `POST /projects/:id/evals/suggest`,
  `GET /projects/:id/eval-suggest`): the wizard's three buttons (`kind`: `tighten`, `cases`, `check`) are one
  question each, asked the assessment's way: the area namer's model on the project's own account (the efficient tier,
  on any harness), text in and no tool, with up to 4 of the `where`
  files read at HEAD (24 KB each, 64 KB in all, 200 lines). The builder's words and the files are data between
  markers. The reply is parsed with zod and shown, never recorded: a case never carries a mark, a check never sets the
  bar. `unavailable` is only for a model that can't be asked at all (no model, or no default account for a folder
  that is not yet a project), which the status route reports up front so the wizard hides its buttons and says why; a slow or
  unusable answer is a message the builder can retry. Tests use the pure parser; none calls a model.
- Suggest Evals is the same route with `kind: evals`: which evals the project is missing. `proposal-signals.ts` finds
  what points at one with no model: gaps (C), fix commits from the last 500 (F, `Git.history`, those that touched a
  prompt, a model call or covered code first) and open bug tasks (B). The model picks among them by id, with up to
  10 of the files they are about and the evals the project already has, and is told to leave out what ordinary code
  decides, which a unit test covers. `parseProposals` looks each id up again, so evidence and paths are 10db's and
  never the model's; one with no real evidence is dropped. With nothing found no model is asked, and an empty list
  is a good answer. It runs on the project's account on any harness.
- Assessing (`assess.ts`, `assess-prompt.ts`, `assess-triggers.ts`; modelled on `hazards/`): `createEvalsAssessor`
  picks files at HEAD (the project's eval skills, eval definition files, `claude plugin eval` prompts, the files the
  stock call patterns find, root `AGENTS.md`/`Makefile`/`package.json`/`README.md`; at most 60 files, 48 KB each, 300 KB
  in all, 400 lines of 240 characters each) through `Git.survey`/`surveyTexts`/`grepAt`, dropping the least telling until the rest fit
  (`bounded-texts.ts`: `surveyTexts` reads none of a list over its budget), gives them as numbered data
  lines to the area namer's model (no tool, on the project's own account on any harness), parses an `EvalManifest` with zod and records it through `EvalsService.record`,
  whose path checks stay the gate. An unusable answer, one with no suite and no gap, a refusal or a slow model records
  nothing and keeps the reason for the page (`status`: `idle`, `assessing`, `failed`, `unavailable`; in memory, cleared
  by the next run). `unavailable` is only for a model that can't be asked at all (`NO_DEFAULT_ACCOUNT`); any other failure is `failed` and Assess stays. A manifest
  records its `source`: a scheduled run only fills an empty manifest or replaces one 10db recorded (`auto`), and asks
  nothing when HEAD is the commit already assessed; it checks again in the write that records (`record`'s
  `keepAgents`), so an agent's manifest recorded while the model was asked stays and the run says nothing changed; the builder's Assess may replace any, and a manifest with no
  source is an agent's. One run per project is joined. `subscribeEvalAssessment` schedules one (`SCHEDULE_MS` later,
  bursts joined) on `ProjectCreated` and on a `CommitRecorded` whose paths include an eval definition, a `claude plugin eval`
  case or a skill folder named for evals, and again once that run is done and its batch ships (the commit may sit on a branch HEAD lacks until then); a commit to model-calling code alone doesn't (that would
  cost a call per code commit), Assess now covers it. `POST /projects/:id/evals/assess` runs one and answers the page;
  `ProjectChanged` is emitted when a run starts and when it fails (a recorded manifest emits it itself).
- Live runs (`live-runs.ts`, `eval_live_runs`): the one place 10db runs an eval, on the builder's click
  or the agent skill's `eval-run` (`POST /projects/:projectId/evals/:suiteKey/live/runs`). The skill names no
  account, so its run bills the one `accountFor` picks (the project's when it can pay for the suite's key, else the
  default account, else the first that can), at 10db's default cap or lower; the route answers the skill's token 403
  for a named account or a higher cap, and `.../live/billing` for a named account. Stop and sweeps stay the builder's
  (`decisions/2026-12-12-the-agent-skill-may-start-live-evals-within-the-cap.md`). The refusals' words live in
  `EVAL_LIVE_REFUSAL_TEXT` (`@10db/contracts`), which the skill prints too. The window's `GET .../live` is the preview: the stored
  manifest's command, stop command, Docker, hosts, env files, loopback and time limit, the last run's cost and a
  `previewHash` over them and the project's Docker and loopback switches; Run recomputes it from the manifest as
  stored now and refuses `manifest_changed` on a mismatch. Refusals (`no_live`, `no_sandbox`, `docker_off`, `busy`)
  write no row. The command runs through the unslotted gate runner with no project id (so `autoDocker` never turns
  Docker on), the project's Docker and loopback switches only where the suite also asks, only the suite's own hosts
  as rules (none for Docker), the suite's env files as `dotEnvReadable`, the billed account's key as `secretEnv`
  (below; never on the stop command), and its group in a process ledger.
  Stop, the time limit, daemon stop and archive abort it and then run the suite's `stopCommand` (2 minutes) in the
  same ledger; a start after a crash marks `running` rows `interrupted` and runs the stop command (in the background after start; a Run is refused `busy` until they settle) only when the
  suite still hashes as the row did. Exit 0 is `passed`: the suite's verdict is the result file it writes.
- Live runs bill an account the builder picks
  (`decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`): the design is the live-evals spec's
  §2 and §3. A suite's `live.keys` (at most one) names the env var its command reads its provider key from;
  `PAYS_FOR` (`eval-spend.ts`) says which account kinds pay for each provider (OpenRouter, Anthropic API key and
  OpenAI API key accounts for their own; Bedrock and the plans for none). `billable(suite)` is the accounts that
  pay for a key 10db hands over (one with no `envFile`), and none for a suite with no key or a key read from its
  env file. Billing lists only those, a Run asking for another account is refused `InvalidError`, and a suite that
  takes a key no account pays for is refused `no_account`. Start reads the account's key once, for both the meter
  and the run, and refuses rather than run without it; the key goes to the gate request as `secretEnv` under
  `keys[0].env`, which the gate sandbox puts in srt's host env only and the gate runner scrubs from the log and
  tail (`verify/AGENTS.md`). `previewHash` appends `live.keys` only when there are some, so a suite without keys
  hashes as before. An assessment asks for `live.keys`, and `assess-answer.ts` drops a suite's keys alone when
  they don't parse or name an env file the suite doesn't read. `eval-spend.ts` maps each account kind to
  how its spend is counted (`SPEND_OF`): an OpenRouter account is `live`, read from its key's `GET /api/v1/key`
  (`readOpenRouterKey` in `judge/credits-read.ts`, the key from the daemon keychain), an API key or Bedrock is
  `reported` (the cost of the newest report since the run began), a plan is `unmeasured`. The preview
  (`GET .../live`) stays a database read and the manifest: a screen, the dev UI, the drawer's controls and a sweep
  read it, so it never reads a key or calls a provider. Who a Run bills is its own read,
  `GET /projects/:projectId/evals/:suiteKey/live/billing?account=` (`EvalLiveRuns.billing`, `EvalLiveBillingDto`):
  the accounts, the estimate, the default cap and, for an OpenRouter account, the key's own limit, read once
  (5 s) with the account's key. Only the opened Run window asks for it, and it is refused to a screen and the dev
  UI (`screens/render-access.ts`, `screens/dev-ui-access.ts`). A live run reads the
  key's usage before it writes a row (an unreadable read refuses `spend_unreadable`, after the other refusals),
  then every `SPEND_POLL_MS` on the injected clock, writing `spent_usd` and announcing `EvalLiveRunChanged`; at
  spent >= cap it ends `capped` through the same abort as Stop, so the stop command runs. OpenRouter's usage lags
  the calls, so a read may undercount: overshoot is up to one poll plus the calls in flight, and the last read,
  after the stop command, keeps the polled value when it fails. Only `live` enforces and stores the cap. A sweep's
  step bills no account and is handed no key.
- The live-evals spike (`test/eval-reach.live.test.ts`, run by hand outside the gate): it skips unless on a Mac
  outside a sandbox with `TENDB_LIVE_EVAL_COMPOSE` naming an Ampsio checkout, and its key rows also need
  `TENDB_LIVE_OPENROUTER_KEY`, the builder's own OpenRouter key (`TENDB_LIVE_REPORT` collects the rows). Its
  result goes in the live-evals spec's §10. The builder runs it with Docker Desktop and 10db (the app or a dev
  daemon) running, since the daemon rows read the port from its `daemon.json` (a few cents):
  `TENDB_LIVE_EVAL_COMPOSE=<Ampsio checkout> TENDB_LIVE_OPENROUTER_KEY=<key> TENDB_LIVE_REPORT=$TMPDIR/eval-spike.txt pnpm --filter @10db/daemon exec vitest run test/eval-reach.live.test.ts`.
  Every must-hold row held and every control ok: automatic runs go ahead. A must-hold row escaped, a control
  failed, or a row not run or skipped: automatic runs wait and Run stays a click. §10 says how each row decides
  and what it means.
