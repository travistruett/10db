# apps/daemon/src/mcp

- The lane `commit` tool refuses a secret file (a `.env*` other than a template, or one on or under the
  sandbox's secret list), named or inside a named folder, and writes no object for it: `Git.commit` and
  `commitOnBranch` refuse by default (`git/AGENTS.md`). A run's step end never counts a secret as left
  uncommitted (`runner/claim-yield.ts` `claimedChanges`), and a failed Commit Directly run's park leaves
  it in Your folder and names it (`runner/lane-park.ts`).
- `restore_committed { opId, paths }` (`mcp/restore-committed.ts`,
  `decisions/2026-12-01-a-lane-undoes-its-own-hazard-change-through-the-daemon.md`) puts hazard files of the
  lane's checkout back as last committed, with no claim, through `Git.restoreFiles` (repo lock, re-hashed
  against `hashOnDisk`, never through a link or over a directory, a file the commit lacks removed). The source
  is chosen per path: the lane branch's tip only for a file the lane's own commits changed (its blob at the
  tip differs from its blob at the tip's merge base with HEAD), else HEAD. The tip holds every other path as
  the base had it when the branch started, which is stale once the base moves, so it is never read for those.
  "Changed" is judged against the same source, and a file the lane's commit removed is taken away only when
  HEAD tracks it or `changedPaths` lists it, so an ignored file is never removed. Each path is refused, in the result, when it is not
  exactly one repo-relative file (`resolveInRepoReadings`, a `.git` part), is in no hazard (`classifyPath`), is
  in the task's start-dirt record (dirty at start, left, or handed with a claim), has a hazard another
  workstream in the same checkout holds (`claimHolder` with `claimScopeOf` and `copyHazardNames`), is a secret
  (`secretPaths`), or does not differ from its source (unchanged, ignored, or a folder). Only a path that passed all of these is hashed: `hashOnDisk` writes the
  file's content into the object store, which a lane can read, so a secret is never hashed. It refuses what it can tell
  is not the run's own; it can't tell a hand edit or a stray write made after the task started by a writer
  holding no claim in a shared checkout. A read-only step and a Workbench pass page (its work is at its
  page's ref, not HEAD) are refused with an error. The hazard deny in `guard/judge.ts` (outside a pass), the
  `git restore`/`git checkout` deny in `guard/git-rules.ts` and the migrations base's `uncommitted`
  instruction (`delivery/migrations-base.ts`, naming only the hazard files) name the tool.
- Which lane tools load up front (`~/Agents/notes/10db/research/2026-11-29-lane-starting-context.md`): the Claude
  server config keeps `alwaysLoad: true` (`sessions/claude-session.ts`), which loads every tool and makes the
  first turn wait for the server. Every lane tool outside `ALWAYS_LOADED_LANE_TOOLS` (`server.ts`) is listed
  with `_meta['anthropic/alwaysLoad']: false` (`ALWAYS_LOAD_META`), so Claude Code names it at the start and
  tool search loads its schema when the lane uses it. Chat, Shape and reporter tools set nothing and load
  in full. A tool every lane calls, or one it must find with no search (`write_handoff` when the context hook
  asks), belongs in the set. A Claude lane's env sets `ENABLE_TOOL_SEARCH=true` (`laneToolSearchEnv`,
  `sessions/lane-tool-search.ts`: Claude Code's default is on for the plan, an API key and Bedrock, but only
  from 2.1.304 behind a gateway, so a lane says it outright), except for a model with no tool search, Foundry, the
  experimental betas off, or a variable the builder set; where it is off everything loads. Codex ignores
  `_meta` and defers every tool itself, the set's too, for a model in its catalog; for any other model it
  loads them all. 10db filters no tools for Codex
  (`docs/architecture/decisions/2026-12-06-10db-leaves-codex-tool-deferral-to-codex.md`).
- `merge_base { opId }` is a deferred lane tool (`delivery/lane-base-merge.ts`). It writes files, so it stays out
  of `NON_WRITING_TENDB_TOOLS`, and a read-only step and a Workbench pass page are refused with an error.
- `keep_context { reason, opId }` is a deferred lane tool; only the band's firm nudge names it. The runner
  answers (`McpDeps.keepContext`); a refusal is an answer (`kept: false`), never an error. `commit` (a new
  commit, outside a pass) and a plan-first build step's `complete_step` tell the runner through
  `McpDeps.checkpoint`; whether that is a checkpoint is the runner's call, so no git read lives here.
  `write_handoff` tells it through `McpDeps.handoffWritten` once the row is written, never for a call the
  server refused or a replay, so a refused call leaves the band nudging.
- `write_handoff` from a live Codex session 10db has not asked to hand off (`handoffCauseOf` answers `unasked`) is
  refused as a result (`handoffId: null`, `HANDOFF_NOT_ASKED`), with no row and nothing kept under the opId; a
  Claude session's is written and the runner judges it. An answer that tells a session to write a handoff also
  calls `askedToHandOff`, or a Codex lane is told to do what the tool then refuses
  (`decisions/2026-12-07-a-codex-lane-hands-off-only-when-10db-asks.md`).
- `resize_task { rigor, why, opId }` (`mcp/tools.ts`, `setAgentRigor` in `packages/db`): a plan or build session sets its own task's rigor (source `agent`, reason `why`) and the next step boundary re-plans. Refusals are results (`resized: false`, `message`), never errors: any other step, a Workbench page (`task.passId`), a rigor the builder pinned (`rigorSource` builder), and a rigor below the kinds' minimum (`refuseRigorBelowKinds`). A success is recorded under its `opId` in the same write as the rigor, so a replay answers the first result and raises nothing; the notice (`postNotice` in that same write, key `resize:<taskId>`, info, on the task, no card and no answer) is posted with it, so a replay posts none and a crash loses neither; a later resize posts another notice, and Activity groups repeats.

- `wait_on_prerequisite { taskId | branch | commit, why, opId }` (`mcp/tools.ts`, `addPrerequisite` in `packages/db`;
  `decisions/2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`): exactly one of
  the three names the prerequisite. A `branch` (`10db/lane/<id>`) or a `commit` on one is resolved to its owner task
  by `lane-owner.ts` (`resolveLaneOwner`: `findRunsByLaneBranch`, the earliest run, never the asker's own task; read-only
  git for a commit, which also finds a deleted lane branch by its kept tip), and an unresolved or already-landed one
  answers `waiting: false` with the reason
  (`decisions/2026-12-02-a-lane-waits-on-the-owner-of-unlanded-work-instead-of-filing-a-task-to-land-it.md`). One write adds the
  task's dependency, takes the prerequisite out of a parked column, raises one `waits-on:<task>:<prerequisite>` status card
  (`inbox/prerequisite-card.ts`, no workstream target, withdrawn when the run starts again or is cancelled)
  and records the opId; then `McpDeps.startPrerequisite` starts it. Every answer of `waiting: true` calls
  `askedToHandOff`, since it asks for the handoff: that handoff's cause is `park`, not `unasked`. A reply is replayed only to the session it was given to; an opId an earlier session used asks again
  and takes over the record (`replaceToolOp`), so a later session never takes a wait that has ended. A prerequisite whose latest run failed, or that
  was cancelled (`dependencyWaits` `ended`), is still added, so the task starts again once the builder gets it
  landed, but raises no waits-on card and starts nothing: the queued run's Stuck stall attaches to the owner's open
  failure card (`stalls/sweep.ts`, `planAttach`), or with none open is the one card for that wait. Refusals are results (`waiting: false`,
  `message`): a Workbench page, itself, another project, a removed task, a loop. A prerequisite already done answers
  `waiting: false` and "carry on" only when the checkout has its work (`checkoutFor`: no batch, the same batch, or
  `McpDeps.baseUpdates.holdsBase`); one that lacks it answers `waiting: true`, and a CI fix batch, which can't take
  the base, `waiting: false` with `report_blocked`
  (`decisions/2026-12-07-a-run-that-waited-restarts-on-the-base.md`). The runner's `parkedOnPrerequisite` queues the
  run when its session ends by handoff or turn end.
- `report_pages` (`mcp/report-pages.ts`,
  `decisions/2026-11-10-report-pages-loads-only-a-page-areas-route.md`): the browser loads a reported route
  signed in, so `keptRoute` keeps only a page area's route, each parameter (`[id]`, `[...slug]`, `:id`) one
  `[A-Za-z0-9_-]{1,64}` value that is no page's literal segment at that depth, the agent's query dropped and the
  area route's own kept; at most four a turn (a pass page) or a run (a task outside a pass), refused in a
  read-only step, a separate copy, a pass page with no turn open or a project with no app address. Kept
  routes are `task_page_reports` rows, matched again by `keptRoute` (contracts' `page-routes.ts`, whose
  `judgePageRoute` the 10db-task CLI's `pages` also asks) when the
  picture is taken: `pictureRoutes` adds the turn's to its turn picture, and to the after a pass page's last
  turn's or another task's run's. The implement and QA briefs name the configured paths.
  For ordinary tasks `pictureCoverage` also lists usable befores and pages missing both a before
  and a story. The accepted subset of the latter comes back as `needsStory` so the caller can
  add a story. See `decisions/2026-12-21-a-late-page-report-can-still-get-a-replay.md`.
  A separate copy's task is accepted when the project's start command runs in copies (`copyStartCommand`). Optional `stories` (up to 12 steps a
  route) are judged by `judgeStories`: a story starts on a kept route, every `goto` stays on the page areas, and
  `scanOutbound` finds nothing in a caption, a value or a target string; a refusal's `why` names the step number and
  kind, never the text. Each kept story is written to its route's report row (`setTaskPageStory`) and rehearsed
  (`pictures.rehearse`) outside the write, all of them within one 25 s answer. A story not done by then answers
  `queued` or `rehearsing` and its result reaches the lane as one text block `10db: ...` on its next tool answer
  (`takeStoryNotes`, in memory: a restart loses it and the replay still runs). A story the call refused takes the route's
  stored story away only when the call could have set one: a read-only step or a call with no open turn leaves the
  implement step's story alone.
- `complete_step` refuses a QA approval that gives neither `noPageStory` nor `nothingChanged` when `needsPageStory`
  (`mcp/page-story.ts`) holds: a change a page could show, in a project whose pages are pictured, and no report of
  the run has a story (`decisions/2026-12-12-qa-names-the-page-a-change-shows-or-says-why-not.md`). The reason is
  appended to the step's summary and kept as the result's `pageAnswer` (`waived` or `unchanged`). With a story
  that has no passed rehearsal (`unprovenStories`), the approval is refused once a run, marked in the app setting
  `story-correction.<workstream>`, and the next call records it. A rejection is not held. A queued or running
  rehearsal is waited for first (`Pictures.awaitRehearsals`), and one still pending refuses without the mark.
- A story is kept only when its last step is a `wait_for` (`judgeStories`): its target is what proves the change.
- Shared areas in a pass (Workbench spec §7.2, §7.3, §12; `decisions/2026-11-09-a-shared-area-is-held-one-turn-and-lands-with-its-page.md`) are held one turn at a time. `request_claim` for a pass lane's shared area (`mcp/tools.ts`) passes `claimOrWait` a `SharedGrant`: `claimOrWait` keeps its synchronous look at the claim, so a held claim names its holder before `ClaimWaits.join` returns, and only a free claim goes to the async `grantSharedHold` (`pass/shared-chain.ts`), which first keeps an open hold on the area whose claim its lane lost, refuses (null) once the lane's turn has ended, then records the area's shared files that differ from the chain's tip (never a page's file, a page held as one, or a hazard a page holds: `sharedPathOf`) with their content in an unsigned commit, writes `acquireClaims` and `insertHold` in one write (a lost race writes nothing), then sets `refs/10db/passes/<pass>/holds/<claim>`. Before that, `askShared` (`pass/shared-ask.ts`; pure `sharedAskNeeded`) raises the builder's question when another task changed the area, by a change not dropped, or holds it; the live wait holds it and ends, withdrawing it, once the lane's turn has ended (step 2 of a turn's end withdraws it too); the slice timer has a third answer, `waiting: true` with no holder while the question is open, the answer kept under the opId when it comes between calls. A question a pass page's run asks, its own or the shared one, is raised without Park the task (`inbox/service.ts` adds it only to a question no pass holds the asker of: a page leaves its pass by Take Out); on a card raised with it before, Park the task answers a shared question as Keep It to This Page (`inbox/service.ts` never parks for one), a reply (which needs words) is written to the thread as a delivered builder message, or, once the turn has ended, an undelivered one handed to the runner (`McpDeps.deliverMessage`) so it starts a turn, and a question a restart left is withdrawn (`withdrawStaleClaimWaits`). `pass/shared-chain.ts`: `keepHold` keeps a hold's change as one unsigned commit on `refs/10db/passes/<pass>/shared` (`Git.chainCommit`, compare-and-swap, trailer `10db-hold`), numbered as its grant was, and in one write upserts the row, closes the hold, releases the claim and tells the other pages; every grant, keep and drop refuses with `PassFolderOffBranchError` while HEAD is off the pass's branch, and start-up leaves a hold open then; `closeHoldsOf` is step 2 of every turn end (`runner/pass-turn.ts`) and of a usage pause (the runner's `settleLane`); `sharedNeeded` and `landSharedChanges` (number order, one signed commit per change, `Git.landPaths`) are slice 7's sign-off seam. `pass/shared-drop.ts`: `dropShared` puts a change's files back to its hold's record, hashed again before each write, and appends a drop; refused while a later change touches its files or one changed on disk (an Abandon's `force` skips the refusals, never the hash); `sharedUnlanded` is `GET /passes/:passId/tasks/:taskId/take-out`, and the POST refuses a Drop it would not offer.
- `save_dev_login` (`sign-in-setup-tool.ts`) is offered only to the task the project's open sign-in card names as setting it up, and saves only a command 10db's sign-in check signs in with; see `../pictures/AGENTS.md`. Where the project's start command runs in copies, the check is a throwaway copy (`delivery/try-copy.ts`) cut at the lane folder's committed HEAD (its batch's worktree, else the project's folder), so a script the task committed is there; a failed try is kept on the setup card (`noteSignInSetupTry`). Otherwise it checks at the folder's app, saves, and raises a status card saying the sign-in is not proven in a copy and why (`unprovenSignInCard`, withdrawn by a later proof in a copy). A setup task's run that ends with the card still naming it (no save, no `cannot`) rewrites the card to say what failed and offer Set Up Sign-In again (`settleEndedSignInSetup`, a bus subscriber in `daemon/start.ts`).
- `save_copy_setup` and `cannot_set_up_copy` (`copy-setup/tools.ts`, registered in `server.ts`) are offered only to the lane of a task with `copy_setup_pass_id` (a pass copy's setup session); see `../copy-setup/AGENTS.md`.
- `request_read` (`read-request-tool.ts`) is offered to a session whose owner gave it a `ReadRequest` through
  `McpDeps.readRequestFor`: a lane with a sandbox (`LiveSession.readRequest`) and a sandboxed chat
  (`ChatLive.readRequest`), in read-only steps too. The judging and the card are `../inbox/read-request.ts`
  (`decisions/2026-11-30-a-session-asks-to-read-a-folder-through-request-read.md`).
- Browser tools (`browser-tools.ts`, `browser-files.ts`, `picture-spend.ts`): see `../lane-browser/AGENTS.md`. A refusal or timeout is an answer string, not an error; uploads read bytes through `readUploads`, never a path.
- A tool whose result is pictures answers a `ToolImages` (`mcp/tool-images.ts`): image blocks, which Claude Code shows its model. Codex's code mode answers a script text only, so the endpoint also calls `McpDeps.showImages(sessionId, images)` before it answers, and the owner of a Codex session sends the pictures to it, under `TOOL_PICTURES_CAPTION` (10db's own words, never the tool's text, which can carry what a page says), as a message steered into the open turn (`SessionHandle.send` with `steerOnly`; `codex-session.ts` gives a picture with no stored file as an image by data URL, and drops them, logged, when no turn is open, never starting a turn for them). A lane's owner is the runner (`LiveSession.showImages`); a chat's or Plan's is its hooks (`ChatLive.showImages`, found by the session's conversation, with the handle from `ExploreLaunch.opened`). Claude sessions get the image blocks only. Every tool that answers pictures (`check_design`, a Shape session's `see_screen`) gets this with no change of its own, and no prompt tells Codex to open a path.
- `watchpointNotes` (`WatchpointNote`: one line each, at most 40 a call): `commit` keeps them in its tool-op result and echoes them in its answer; `complete_step` keeps them on the step's result for a Review or QA step only (a plan review's are dropped). `watchpoints/notes.ts` reads both, the newest per path winning.
- A claim wait that takes a claim another task held calls `Asking.handOver(from)` inside the wait (so a grant between two calls still records it), wired to the runner's `handOverEdits` through `McpDeps.handOverClaim`: in a checkout the two share, the holder's uncommitted edits under the claim stay its own, and the grant's `instruction` names them. The deadlock card's yield and cancel descriptions and the yield refusal say so (`decisions/2026-11-27-a-task-that-gives-up-a-claim-in-a-shared-checkout-keeps-its-edits.md`). `report_deviation` leaves paths in the builder's checkout and in a copy another task shares (`leavesIn`); when it leaves none of those named, its `instruction` says why.
- A claim deadlock card's labels (`deadlockAnswers`, `claim-deadlock.ts`) fit `INBOX_OPTION_LABEL_MAX`: a long title is cut, the description names it whole, and tasks whose titles start alike are numbered. A label past the bound fails the desktop's parse of the whole list the card is in. Closed cards stored before the bound are cut when read (`toInboxItemDto`).
- A claim deadlock is broken by the later asker yielding (`decisions/2026-11-27-a-claim-deadlock-is-broken-by-the-later-asker-yielding.md`). `claim-deadlock-rule.ts`: `deadlockMove` checks in order, the first match winning: the rule set to ask → `card` (today's card, at any age); under `DEADLOCK_YIELD_AFTER_MS` (2 minutes) or nothing to give up → `wait`; then by earlier breaks between the pair, 0 → `yield`, 1 → `yield_and_queue`, 2 or more → `yield_queue_and_report`. `claim-deadlock-pairs.ts` owns two `app_settings` keys, read through zod (unset or unreadable reads as empty, an empty list deletes the key): `CLAIM_DEADLOCKS_KEY`, one record per pair keyed `a < b`, and `CLAIMS_TAKEN_KEY`, the claims taken from a queued task. `dropPair` (Undo) keeps the taken records, so an Undo can't hide a lost claim; `forgetEndedPairs` drops the pairs with a terminal task and the taken records whose `from` is terminal. A task whose row is gone counts as ended. Built in `claimOrWait`: the wait that finds the cycle is the later asker, keeps `deadlockSince` from `Asking.now` (`McpDeps.now`, `Date.now` by default) and looks again on every poll while it is set; under 2 minutes it shows the notice "Waits for … waits for a claim this one holds" once, with no card. Its yield (`breakDeadlock`) is one write: it releases what `claimsAwaitedFrom` names, calls `recordBreak` and posts an undoable notice keyed `claim-deadlock:<a>:<b>`; a yield that frees nothing writes nothing. Then `ClaimWaits.yielded` with `inboxId: null` and `to` set tells the wait, and `yieldRefusal` names the other task. Both queue moves pass `queue: true` to `recordBreak` (queued `{ yielder, behind }`), say in the notice that Undo ends the queue, and give the queued refusal, which asks the agent to commit what it holds, leave the given-up edits uncommitted and hand off; `request_claim` calls `askedToHandOff` for every refusal with `queued: true`, and a task `queuedBehind` another is answered that refusal at once (`queuedRefusal`). `yield_queue_and_report` also calls `Asking.reportRepeat` in that write (`reportClaimDeadlock`, `claim-deadlock-report.ts`): once per pair (`markReported`) it files a defect task through `defects/fileDefect`, signed `claim-deadlock:` plus the sorted contested claims and listing each break from the pair's notices (`noticesByKey`), and when none is filed (no 10db project, or an open one already carries the signature) the report is the yield notice's last paragraph instead. While queued, its claims are taken by any asker, the task it is queued behind or a third task that waits for one (the queued task has no live wait, so a chain through it shows no cycle), only in `tryAcquire`'s one write, and only when a pair's record queues it, its row is `Queued` and it holds no lease; the take adds the claim to `contested` when the asker is the task it is queued behind, writes `recordTaken`, and hands over its edits as a release would. It is told by its next brief: the runner passes `takenFrom` to both `Your claims:` lines (`prompts.ts`), until it holds the claim again. The scheduler holds a row with a turn not over (`queuingPairs`, `turnOver`) on a `Turn` queue wait, and its launch write reads the pairs again and calls `endTurn`. `start.ts` subscribes `forgetEndedPairs` to a task reaching a terminal state. A lane yielder whose work is in the folder (`Asking.ownsFolderWork`, the runner's `ownsFolderWork`: a changed path it owns under the claims it would give; git unreadable counts as yes) releases nothing: `breakDeadlock` records the pair with `queue: true` whatever the move, tells it to commit, `write_handoff` and end its turn (`Yielded.holdsWork`), and the run's next loop meets `queuedBehind` and requeues, so the park sweep owes `yield` and releases. The builder's yield for a lane run is `Yielded.settle`: the answer releases nothing, and the run's own wait looks at its files (`settleYield`) before it releases or queues. `askedToGiveWay` arms `YIELD_HANDOFF_MS` (5 minutes, `runner/give-way.ts`): a session still live then is stopped with `Runner.restartStalled`, which counts as a stall's restart.
- `request_claim` parks a run whose wait for a claim another run holds outlasts one slice (`claim-parks.ts`, the `claim_parks` app setting, no migration): it writes `parkOnClaim`, asks for a handoff and answers `waiting: false`, not kept under the opId. When that session hands off, the runner's `parkedOnClaim` puts the run back in the queue holding nothing, so the lane opens no session while it waits; the scheduler launches it once the claim frees (`scheduler/AGENTS.md`). `start.ts` subscribes `forgetEndedParks` to a task reaching a terminal state.
- `wait_on_prerequisite` on a task 10db auto-filed as a prerequisite (`autoFiledPrerequisiteOf`) whose title or
  description names a folder with an open Read card (`readCardTextDependsOn`, `openReadCardNaming` in
  `inbox/read-card-fold.ts`: a path equal to, under or above the card's folder, `~/` expanded with `McpDeps.home`)
  does not start it: it would run and fail, since only the builder's answer opens the folder. The task is added as
  the prerequisite and kept in the `prerequisite_holds` app setting (`prerequisite-holds.ts`, no migration). The
  daemon's `InboxChanged` subscription (and start-up) calls `releaseAnsweredHolds`, which drops each hold whose card
  is no longer open, whatever the answer, and starts the task if it is still open with no run (`startOnItsOwn`).
  Only a Read card is matched: another kind of open card does not hold a prerequisite.
- `propose` of a prerequisite compares open tasks and landed tasks of the lane's goal or issue (never waiting
  proposals: it needs a task to wait on), and a match answers that task's id with a note to call `wait_on_prerequisite`;
  a prerequisite naming a `10db/lane/<id>` resolves to that branch's owner with no judge (`ownerNamedIn`). Otherwise it
  is filed with no card, whatever its size, kinds, batch ask, step count or `ProposalFiled` setting; only `needsFiles`
  cards it, and an ask answered Not Now stays held
  (`decisions/2026-12-06-a-lanes-prerequisite-is-filed-whatever-its-kinds.md`).
- A prerequisite a chain can't make is asked of the builder once, filing nothing
  (`decisions/2026-12-11-a-chain-of-prerequisites-asks-the-builder-once.md`): `chainStop` (`prerequisite-chain.ts`)
  stops one whose lane task is itself auto-filed, or that repeats a missing path or a title (0.65) of the lane task or
  an open task waiting on it (`ancestorsOf`); `needsBuilder` stops any `new_task`. The stop runs after `needsFiles`;
  a join to a task in the chain is skipped. `raiseChainQuestion` (`chain-question.ts`) raises one question folded by
  `prerequisite-chain:<laneTaskId>`, assumes nothing (`insertAssumption`), carries `lanePrerequisiteDetail` so
  File It as a Task files it (with no `waits-on` card: `../assumptions/AGENTS.md`), resolves the proposal rejected with
  no proposal card (so Not Now matching never sees it), and calls `away.block` after commit so the run holds on the
  card. `ask_human` runs the same check when its
  assumed option would file a new prerequisite, and then assumes nothing.
- After the judge, every `new_task` asks `findTitleRepeat` (`title-repeat.ts`, no model call): the task's own waiting
  proposals and the open tasks filed for it match at 0.65 title overlap, other open tasks and other lanes' waiting
  proposals at 0.9, the last never for a prerequisite. A prerequisite that matches its own waiting card is filed and
  the card closes as accepted (`closeCardAsFiled`).
- `capabilityRefusalFor` (`tools.ts`) refuses a prerequisite `propose` (title and body), a `wait_on_prerequisite`
  (`why`) and a `report_blocked` (`reason`) whose own text asks for a review by another model, the full gate or the
  builder (`capability-gaps.ts` table, confirmed by `capability-judge.ts`; `report_blocked` only on the judge's
  yes). It throws or answers with `capabilityRefusal`'s words, posts one `capability-refused:<task>:<gap>` notice and
  records no tool op (`decisions/2026-12-05-a-lane-call-asking-for-what-no-lane-can-do-is-refused.md`).
- `propose` of a `new_task` that is not a prerequisite first asks `findProposalRepeat` (`proposal-match.ts`, the
  judge's `proposal_match`) whether it repeats the project's open tasks (the proposing lane's own excluded), landed tasks of the lane's goal or tracker issue, or
  waiting proposals with an open card. The answer is checked again inside the write; a match that no longer holds raises the
  card as before. A repeat of an open task raises no card: the proposal is resolved as rejected ("Repeats open task
  <id>"), a notice goes on that task's thread, and the lane gets the task's id and a `note`. A repeat of a task whose work
  has landed (done on the Board, from `listTaskWindowPlaces`) in the lane's goal or tracker issue is resolved the same
  way ("Repeats done task <id>"): a notice goes on that task's thread, no card is raised, and the `note` says how to
  propose it again if it is new. The judge accepts a `done_task_N` only when that task already did everything the
  proposal asks, and a builder who set `ProposalFiled` to ask still gets the card. A repeat of a waiting
  proposal joins its card (`inbox/proposal-join.ts`), and the `note` names how many lanes asked.
- `propose` of a `new_task` (a prerequisite too) or a `change_task` that asks again for what the builder turned down on
  the same task (`answeredNoCandidates`: a new task answered Not Now, a change task rejected, over every lane of the
  task) is held: it is resolved as rejected, no card is raised, and the tool's `note` carries the earlier answer and the
  builder's own words (`heldNote`, `not-now-match.ts`). A match is the word-overlap rule (`overlappingNotNow`) or the
  judge's `proposal_match` choosing a `declined_N` candidate (`findProposalRepeat`, which compares only those when the
  proposal joins no open work). The match is made across the two kinds, so a reworded change to the task's settings is
  held by an earlier Not Now on a new task, and the other way round. Different work is raised as before.
- `ask_human` requires `topic` (at most 40 characters). The card's title is `cardTitleFor(topic, question)`, 80
  characters at most, and its body starts with the whole question; an assumed one is titled `Went ahead with “<option>”` (the agent's option, cut to 70 by `fitTitle`), and its question is the sentence under it.
  The whole question is also kept in the card's `askedQuestion` detail. Code that needs the question (the repeat-answer
  match, the recorded decision, the pending answer, the judge) reads `askedQuestionOf(card)`, never the title (`decisions/2026-12-18-a-card-has-a-short-title-and-a-body-ceiling.md`).
- `ask_human` in a lane (`deps.awayFor` set) never waits (`decisions/2026-12-05-a-lane-question-becomes-a-recorded-assumption.md`).
  An assumable question needs `assume` (an option label) and `undo`, else it throws `InvalidError` with the fix. One
  write raises the card (`InboxService.raiseQuestion`, the insert `ask` also makes, with `foldPerLane` and `noPark`; its `afterCommit` starts triage and the Slack send), records the assumption
  (`assumptions/`) and stores the result by `opId`, so a replay returns it and raises nothing. An unassumable one
  (`oneWayDoor` or category `access`) writes the same card with no assumed option, keeps "Park the task" and answers
  `HOLD_NOTE`. `report_blocked` accepts a step with a skipped call (made by any of its sessions, `listStepSkips`; not a
  question, not already listed on an earlier card, not already approved) that is not only 10db's judge's doubt
  (`isJudgeDoubt`; a step whose skips are all doubts gets `DOUBT_ONLY_BLOCK` and `recordDoubtBlocked` notes it on the run,
  `decisions/2026-12-06-a-run-never-waits-on-the-builder-for-the-judges-doubt.md`,
  `decisions/2026-12-06-a-doubt-a-lane-needed-still-raises-its-card.md`) or a question it assumed nothing for
  (`unassumedQuestionOf`) and refuses any other; the turn then ends with the run HELD on its branch
  (`runner/branch-hold.ts`).
- A lane's choices do what they say (`laneChoices` in `tools.ts`). Outside a Workbench pass its own "Park this task"
  becomes `PARK_TASK_OPTION`. A label saying it creates a prerequisite is refused unless the `prerequisite` field names
  that option; a page can't use the field. The card keeps the field (`inbox/lane-prerequisite.ts`). Assumed, the task
  is filed in the ask's write and the answer says to wait on it; picked by the builder, `assumptions/` files it.
- `complete_step` findings (`decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`): a review role sends `findings` (`StepFinding`), and `findingsRefusal` (`packages/contracts/src/review-rounds.ts`) refuses a rejection with no blocker, an approval with one, and from round 2 a blocker naming none of `earlier`, `fromFix` and `newRisk`. Its `followUps` are stored as non-blocking findings; no task is filed, so there is no filing cap or reworded-follow-up matching (`word-overlap.ts` is what proposal and not-now matching still read).
