# A Linear project runs to Done: agents build, verify and close every issue, and humans QA afterwards

**Size.** Core: M1 changes how a task finishes and when an issue is called Done. M2-M4 are Feature.
**Status.** Designed and cut by the builder (2026-12-01); plan review round 1 answered. Nothing below is built unless
it says BUILT, with a citation.
**Prerequisite, not designed here.** Per-task agent browser QA is running as `tsk_01a2336f-37dd` ("Every task that
touches the frontend gets an agent browser QA step with before and after pictures"). This spec relies on it and
does not redesign it.

## Brief

**What changes for you.** You pick a Linear project once (Ampsio: AMPS MVP). After that, 10db works the project
without you:
- Every open issue becomes a linked 10db task. Each Linear milestone becomes a goal.
- Tasks run in dependency order, and each one is QA'd in a browser by an agent.
- A verified task merges, and its issue moves to Done in Linear. Nothing waits for you to review, try or accept it.
- When a milestone's issues are done, agents run every workflow end to end across features. They fix what's small
  and file the rest as new issues in the same project, which the loop then picks up.
- At the end you get one optional QA checklist per milestone. Anything you find, or any issue you reopen, goes back
  into the loop.

The only cards you get are decisions and ambiguities an agent can't settle, one card each. An issue that ran out of
attempts also gets one card.

**In every project, not only the loop** (ruling, 2026-12-01): acceptance and Try it cards stop.
- An unproven criterion becomes a fix follow-up, and after its rounds one out-of-moves card.
- A criterion no lane can prove and you couldn't judge better either (a flake, CI over time, under load) is recorded
  as unproven on the task and never asked.
- An unclear criterion is a card only when it needs a product decision.
- Try it steps go to a QA checklist.

Linear Done, quieted watchpoints and fix rounds per issue stay loop-only.

**What it buys.** The MVP moves at agent speed. You spend your time on product calls, and you test the whole
product once per milestone instead of every task one at a time.

**What could go wrong, and how we'd know.**
- *Done but broken.* The goal page counts the sweep's findings, issues you reopen, and what your QA pass files.
- *A missed issue, or Done in 10db but not in Linear.* The goal page shows "N of M issues linked" and "K Done here,
  not in Linear", both from every sync.
- *Spend and question floods.* Fix rounds are capped per issue. The goal's budget (BUILT, `schema.ts:1696`) and
  account caps bound the rest. Questions are counted per issue.

**Calls you might disagree with.**
1. **Watchpoints are quieted.** Inside the loop, Ask and Hold act as Show. A judge concern goes back to the agent as
   a review finding.
2. **Guardrail changes still reach you.** An issue whose change touches the agents' guardrails waits for one Merge
   card, and the rest of the loop keeps running. Guardrails here means CI workflows, `.mcp.json`, hooks, `.claude`
   and `.codex` settings. This one-way door is yours: drop it and agents can rewrite their own limits unattended.
3. **Three attempts per issue.** An issue that still can't be proven after its task and two fix follow-ups gets one
   card and stays out of Done.
4. **A person cancelling an issue in Linear stops its running task.** The branch is kept.
5. **A Linear milestone is a 10db goal**, so Factory shows progress per milestone.

**Builder's ruling (2026-12-01).** Done in Linear means merged to main. Deploying is the project's own pipeline, and
no status waits on it. The cut below is the builder's, and call 2 stands.

**Needed from you.** Nothing. The M1 plan starts once `tsk_01a2336f` merges.

## Builder's cut

| Milestone | Size | What it delivers | Builder's cut |
|---|---|---|---|
| Prerequisite: per-task browser QA (`tsk_01a2336f`) | Core | A QA step on every frontend task | running |
| M1 Finish with no human gate | Core | Every project: acceptance and Try it cards stop (§3.1). The loop only: fix rounds per issue, quieted watchpoints, Linear Done on landing (§3) | needed |
| M2 A Linear project as work | Feature | Pick a project once; sync issues and milestones; run in dependency order; reopen re-works (§2) | needed |
| M3 Milestone workflow sweep | Feature | Agents run every workflow end to end, and fix or file what breaks (§4) | needed |
| M4 Human QA hand-off | Feature | One optional checklist per milestone (§5) | needed |
| Later | — | Linear webhooks instead of polling; a sweep on a schedule too | later |
| Cut | — | Any per-task human review, Try it, acceptance or deploy gate inside the loop | cut |

---

## 1. Words

- **The loop.** A 10db project with a **loop project**: one Linear project it works to Done.
- **Loop task.** A task linked to an issue of the loop project, or a follow-up of one.
- **Verified.** All of these hold for the run:
  - the gate passed, where the project has one;
  - the acceptance pass read every lane-provable criterion met, and the QA step agreed where the task has one;
  - any review approved.

  Two kinds of criterion are excluded:
  - hands-only criteria (`proofNeedsHands`, `acceptance/hands.ts`) go to the QA checklist;
  - deferred criteria (`deferredProof`, `packages/contracts/src/deferred-proof.ts`) are read later, as today.
- **Decision** and **ambiguity.** A question only a person can answer: product and taste, a one-way door, or what an
  issue means. Raised through `ask_human` (BUILT) as one Question card, routed to a stakeholder when a route
  matches (BUILT, `stakeholders/`).
- **Fix rounds.** An issue's task plus at most two fix follow-ups.

## 2. A Linear project as work (M2)

**BUILT**

- **Import through a chat.** `apps/daemon/src/linear/import.ts` opens a Plan session with `IMPORT_BRIEF`. The agent
  asks which issues to bring in, reads Linear through its MCP, and drafts one task per issue with
  `external: {kind: "linear", id, issueId, url}`.
  - A named project becomes one goal.
  - A "blocks" relation becomes `dependsOn` (`import.ts:57-58`).
- **Link columns.** `tasks.external_*` with unique index `tasks_external_idx` (`packages/db/src/schema.ts:665-686`).
- **Dependencies.** `task_deps` (`schema.ts:721`).
- **Follow-ups.** `follow_up_of_task_id` report on their parent's issue (#1164).
- **Status moves.** These ride on the reporter session's `save_issue` (`linear/reporter.ts`;
  `decisions/2026-11-29-a-linked-issue-moves-by-the-projects-status-convention.md`).
- **Daily drift check.** `reconcile.ts`.
- **Sign-in card.** A lost Linear sign-in raises one card (`linear/sign-in-needed.ts`).

**NEW**

- **Pick the project.** Settings › Integrations › Linear gets **Run a Linear project**: one project of the bound
  team, chosen once and changeable.
- **Sync.** A job runs every 15 minutes and on demand.
  - **With a Linear API key** in the builder's sign-ins (NEW; Keychain, like other keyed sign-ins), it reads Linear's
    API with no model.
  - **Without one**, it runs as an errand on the project's account through the agent's Linear MCP, which is the
    same reach the import uses today. The goal page then says counts come from an agent's read.
  - Either way it is idempotent on `tasks_external_idx`.
- **What becomes what.**
  - Every issue in an open type becomes a task, through the agent skill's `create` path.
  - An issue with no acceptance criteria gets them drafted by a short errand. An issue too vague to draft raises one
    ambiguity card.
  - Each Linear milestone becomes a goal. A NEW link column on `goals` holds the project and milestone ids. Issues
    with no milestone go to one goal named after the project.
  - Blocks and blocked-by relations become `task_deps`.
  - **An issue with sub-issues is an umbrella.** It gets no task. Its criteria join the sweep's workflow map, and the
    loop moves it to Done once every sub-issue is Done.
- **Run order.** The loop starts ready tasks as lanes free up. This is NEW: goals have no engine today, and Start
  Ready is a button.
  - Order: dependencies, then the milestone's position, then Linear priority, then age.
  - Loop tasks always land with auto-merge (`landingTarget`, `packages/contracts/src/landing.ts`, BUILT). A `hold`
    landing is overridden in the loop.

**Sync states**

| Event | What the loop does |
|---|---|
| New open issue | Creates the task, or a goal first if its milestone is new |
| Issue edited, task not started | Updates the task's text and criteria |
| Issue edited, task running | Adds a note the next session reads |
| A person cancels or closes an issue | Cancels the task; stops a running run and keeps its branch (Abandon, BUILT) |
| A dependency's issue is cancelled | Drops that dependency with a note on each dependent; they run |
| Issue reopened (open type, linked task Done, failed or cancelled) | Files a follow-up on the same issue, with the issue's latest comment as its brief; counts against fix rounds only if the reopen came from the loop's own sweep |
| Issue moved out of the project | Keeps its link and stops syncing it |
| New issue in a milestone whose goal is done | The goal reopens (its state is derived); the sweep runs again after the issue lands, with fresh rounds; the checklist gets an addendum |
| Linear sign-in or key lost | Sync pauses with one sign-in card (BUILT); running tasks continue |
| Daemon restarts mid-sync | The next sync repeats it; it is idempotent |

## 3. Finish with no human gate (M1, Core)

A loop task finishes when it is verified, lands through auto-merge, and its issue moves to Done.

### 3.1 Every project: acceptance and Try it (ruling, 2026-12-01)

This part applies to every project. It came from a real card: "Fix flaky test file src/git-guard.test.ts" asked the
builder about "passes on its first run, under load too, with no rerun", which they couldn't judge any better than a
lane.

- **Unproven.** A criterion unproven at the round limit files a fix follow-up on the task
  (`follow_up_of_task_id`, BUILT). Outside the loop, rounds count along the follow-up chain: the task plus two
  follow-ups. After that comes one out-of-moves card.
- **Unprovable by anyone at the desk.** NEW: a criterion about flakes, load, or CI over many runs is recorded as
  unproven on the task (a notice in Activity) and never sent back or asked. It joins the two kinds `deferredProof`
  already sets aside (`packages/contracts/src/deferred-proof.ts`, BUILT). The class is a closed pattern table plus
  one judge question, "could the builder judge this better than a lane?". A no keeps it off every card.
- **Unclear.** A Question card only when the criterion needs a product decision (`BuilderOwns.ProductAndTaste`).
  Otherwise it is handled as unproven.
- **Try it.** No card. The steps (`tryItStep`) join a QA checklist: the milestone's in the loop (§5), otherwise the
  project's running checklist, or its goal's when the task is in a goal. NEW, the same document as §5. It gates
  nothing.

### 3.2 The loop's cards

**Cards that reach the builder today**

| Card (BUILT) | When it's raised today | In the loop |
|---|---|---|
| **Check** (`InboxKind.Check`, `runner/builder-check.ts`) | A no-gate project parks a finished run for approval | Not raised. NEW: the acceptance pass runs on a no-gate loop project, since today it skips one (`acceptance/AGENTS.md`), so verification still holds. |
| **Plan** (`plan_approval`, `runner/plan-approval.ts` `planGate`) | The builder asked to see plans; a call of the builder's is named; or no plan, review or call list was recorded | Raised only for a named builder call, worded as that decision. "Asked to see plans" is off. A missing plan or review goes back to the planner within the rigor's rounds. |
| **Acceptance** (`InboxKind.Acceptance`, `acceptance/card.ts`) | A criterion unproven at the round limit, or unclear with no Review | Not raised, in any project (§3.1). In the loop, rounds count per issue. |
| **Try it** (acceptance card, `detail.tryIt`, `acceptance/try-it.ts`) | After the merge, for hands-only criteria | Not raised, in any project (§3.1). In the loop, the steps go to the milestone checklist (§5). |
| **Watchpoint** (`InboxKind.Watchpoint`) | Ask hits the judge flags; any Hold hit holds the PR | Ask and Hold act as Show. A judge concern is a review finding sent back to the build session. |
| **Guardrail hold** (`guardrails/paths.ts`, #1002, #1016) | A PR touching CI workflows and rulesets, `.mcp.json`, hooks, `.claude`/`.codex` settings, `.10db/mcp-hosts.json` or lefthook config opens without auto-merge | **Kept** as one Merge card per issue (call 2). The issue waits at the convention's review step, and other issues keep running. |
| **Skipped-action card** (unattended call crossed a hard limit) | The run skips the call and finishes the rest | **Kept.** It is a decision. |
| **Stray card** (`watcher/strays.ts`) | A write outside a lane's task, such as to `AGENTS.md` or secrets | **Kept.** It isn't a loop task's gate. |
| **Out of moves** (#997, #1012, #1015), `nothing_built` | A run, gate or CI fix that can't progress | **Kept**, and also raised when an issue's fix rounds run out. A coordinating agent can take it (#1184). |
| **Question** (`ask_human`) | A lane needs a person | **Kept.** The loop's human touchpoint. |
| Permission, Proposal, Flag, Feedback | Attended prompts; knowledge and watchpoint proposals; flags; review-link notes | Unchanged. None gates a loop task: unattended work skips permission prompts, and proposals never block. |

**Linear Done (NEW, on BUILT moves).**
- The loop sets the loop project's convention step for `landed` to the team's Done status.
  - A convention step may name any status (`pickStatusMove`, BUILT).
  - `MOVABLE` only limits the types an issue is moved *from*.
- **Ownership.** Inside the loop, 10db owns a loop issue's status until Done. The rule that a person's move since 10db's
  last set stops 10db is lifted for started types, so a teammate's or GitHub's move to In Review doesn't strand an
  issue. An issue already in a completed type is left alone. The daily reconcile and the goal page count any
  mismatch.
- **Unproven criterion.** A landing with a criterion unproven moves the issue only to the review step, and a fix
  follow-up is filed on the same issue. The issue moves to Done when a follow-up lands verified. After the third
  attempt it gets one out-of-moves card ("10db couldn't prove <criterion> on <issue> after 3 attempts").

**Run end states in the loop**

| Run ends | 10db task | Linear issue | Builder sees |
|---|---|---|---|
| Verified and merged | Done | Done | Nothing; pictures and GIF on the issue (BUILT, #1171, #1185) |
| Landed, a criterion unproven, rounds left | Done; follow-up queued | review step | Nothing |
| Landed, unproven, rounds spent | Done | review step | One out-of-moves card |
| Touches a guardrail path | waiting on merge | review step | One Merge card |
| Ambiguity raised | waiting | waiting step, if named | One Question card, or the routed stakeholder does |
| Out of moves | failed | first unstarted (BUILT default) | One out-of-moves card; a reopen re-works it (§2) |

## 4. Milestone workflow sweep (M3)

**BUILT:** nothing that runs workflows. `evals/sweeps.ts` is a model sweep. The goals spec's `command` criterion is
Designed only (`2026-10-29-10db-goals-design.md` §5).

**NEW**

- **Trigger.** Every task in a milestone's goal is landed, cancelled or out of moves. Out-of-moves issues are listed
  open on the checklist rather than blocking the sweep.
- **Workflow map.** An errand writes it from three sources:
  - the issues' and umbrellas' criteria;
  - the routes the app serves;
  - earlier milestones' maps.

  Each workflow has a persona, steps across features, and an expected outcome. The map is a task attachment (BUILT,
  #1174) on the sweep task. Nobody approves it.
- **The sweep task.** "Workflow sweep: <milestone>" (kind `ui`, Careful) runs from the base branch's head. It uses
  the lane browser, the dev login and synthetic data, as the QA step does. Each workflow gets pass or fail, with a
  step GIF and pictures.
- **Fix as it goes.**
  - A break the judge sizes Light is fixed in the sweep's lane and ships in its pull request.
  - Anything bigger becomes a new Linear issue in the same milestone, and the sync turns it into a loop task.
  - An ambiguity is one Question card.
  - Creating an issue is a NEW write for the reporter's guard: `save_issue` with no `id`, for the loop project only.
    Today `reporter-guard.ts` `WRITE_KEYS` allows updates only.
- **Rounds.** After its filed issues settle, the sweep runs again: at most two more runs, or until clean. The goal is
  done when the last sweep is clean or out of rounds. A daemon restart resumes the sweep like any run (recovery,
  BUILT).

## 5. Human QA hand-off (M4)

**BUILT:** nothing. The goals spec's done card is Designed only.

**NEW.** When a milestone's goal is done, 10db writes one checklist:
- every workflow in the map, with the agent's result, GIF and pictures;
- every step that would have been a Try it card;
- the issues that ran out of moves, and the sweep's open issues.

It goes to the Linear project as a document. That is a NEW reporter write (`save_document`), with a copy kept on the
goal page, plus one Inbox notice that closes itself. It gates nothing: the issues are already Done and released with
the next build. What you find becomes new issues, and reopened issues are re-worked (§2). A goal that reopens gets
an addendum, not a new checklist.

## 6. Provider parity

| Part | Claude plan | Claude via Bedrock or API key | ChatGPT/Codex plan |
|---|---|---|---|
| Sync (§2) | Linear API key: no model; else a Claude Code errand through Linear's MCP | same | Linear API key: no model; else a Codex errand (errands on Codex, BUILT #1119) |
| Criteria errand, workflow map | Claude Code errand | same | Codex errand |
| Judge reads (acceptance, sizing, Ask hits) | Short session on the project's account (BUILT, #1004) | Decision account | Short Codex session |
| Browser QA and sweep | As `tsk_01a2336f` decides | same | As `tsk_01a2336f` decides; where a Codex lane can't drive the lane browser, the sweep runs and the checklist says what it couldn't check |
| Linear moves, new issues, the document | Reporter session's MCP writes (BUILT moves; NEW create and document) | same | same, through Codex's MCP |

Without a Linear API key, the loop still runs on every provider. It says it is syncing through an agent, and its
counts are only as good as that read.

## 7. Hard limits and the trust line

The loop removes review gates, not limits.
- The kernel sandbox, the judge on each command, the guardrail hold and the skipped-action cards are unchanged.
- Agents still can't push or merge; 10db merges after the gate.
- The only new Linear writes are creating an issue and a document in the loop project, both through the guarded
  reporter.
