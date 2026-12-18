# apps/daemon/src/inbox

- Two routes list cards. `GET /inbox` (`?state=OPEN,ANSWERED`, comma-separated `InboxState`s) answers every
  card in those states, most urgent then oldest first; notifications, Shape's waiting permissions and tests read
  it. It reads all sends in a fixed few statements (`sendsForCards`,
  `inbox-list.test.ts`). `GET /inbox/page` (`pageInbox` in `packages/db/src/store/inbox-page.ts`) answers one
  page, filtered, sorted and counted in the query; the Inbox's lists, counts, badge and the chat tab's resolved
  cards read it, as does any list that can grow without limit.
- `InboxPageQuery` (contracts) is strict and holds the keys and the combinations it refuses.
  - `open` is an `OPEN` card, answered grouped into rows (a pass's cards are one row), and `total` counts rows.
    `waiting` is an `OPEN` card whose live send is `sent` with no `returnedAt`, under every connection;
    `resolved` is a `RESOLVED` card.
  - Waiting is per workspace, read at each request (`services.ts` passes
    `connectedTeams: slackConnections.connectedTeams()`): Open leaves out a sent, unreturned card whose send is
    in a connected workspace; a send in a workspace that is `refused`, `none`, `unreachable` or `checking`, one
    signed out, or any send with Slack off, stays in Open.
  - `outcome` follows `inboxOutcome` in contracts, in its order: a Slack answer (`answer.via` is `slack`), then
    10db's close (a `detail.resolution` that `CardResolution` accepts), then `answered` for the rest. The SQL
    is one `CASE` built from `CARD_RESOLUTION`, so change it and `inboxOutcome` together.
  - `person` keeps cards with a send to that person as a recipient; in Waiting, the send that is out now.
  - With no `sort`, Resolved is newest updated first, Waiting the longest out first (a card with no send
    last), and Open most urgent then newest. Ties go by id. A page past the last answers the last, with its
    own number in `page`.
- `GET /inbox/:id/context` answers an `InboxCardContextDto`: the last three `message` and `agent_message`
  items, oldest first, of the card's conversation (`inboxCardContext` in
  `packages/db/src/store/inbox-context.ts`): `detail.conversationId`'s, else the first target's task's, else
  `{ messages: [] }`. No tool calls or reasoning; an unknown card is a 404.
- Open's rows are grouped in code (`openRowsPage`, `packages/db/src/store/inbox-open-rows.ts`) over the open
  cards' light columns, with `inboxRowKey` from contracts, not in SQL
  (`decisions/2026-11-17-the-daemon-groups-inbox-rows-in-its-code-and-the-browser-groups-nothing.md`).
- The page has no own index and search is `LIKE`; add a `(state, updated_at)` index once resolved cards reach six
  figures.
- A screen's render token may read `/inbox/page` and `/inbox/:id/context` (`screens/render-access.ts`), as it reads `/inbox`; the app
  names the frame's project in the query.
- Every card has a tier (`CardTier` in `card-tier.ts`: `ask`, `notice`, `status`), and `decisions/2026-11-17-every-card-has-a-tier.md`
  says why. `FlagInput` requires `tier` (an `StoredTier`: a notice is never stored), `urgency` and `closesWhen`
  (`BY_ANSWER`, `{ by: 'event', when }` or `{ by: 'withdrawn', when }`); `flagCard` stores the urgency it is given,
  writes an event closer into `detail.resolvesWhen` on insert and on a refresh, and never throws for a missing tier
  (the contract is the compiler's). A new card builder declares its tier, urgency and `closesWhen`; a notice is
  posted, never flagged.
- A status card is never the builder's (`decisions/2026-11-30-a-status-card-is-never-the-builders.md`): `flagCard` throws
  `StatusCardError` for `CardTier.Status` with `decidedByBuilder`, a status declares `decidedByRule()`, and a new one posts
  one notice (key `status:<fold key>`) so it shows in Activity. A status that may need the builder carries
  `FlagInput.escalation` (`status-escalation.ts`: `afterMs`, what the builder then owns, its answers, and detail keys its
  answers read); `createStatusSweep` (every minute, injected clock) turns one past its deadline into the builder's ask in
  place (`escalateDueStatusCards`, with an `inbox.triaged` event so the desktop and phone tell the builder), and a repeat
  of the status afterwards rewrites only its words and detail. `tests/repo/src/card-deciders.test.ts` fails on a builder
  that declares both. A card the builder must act on is an `ask`; a status with no real answer to offer has no escalation.
- A repeated picture sign-in failure starts the setup task without a click (`startSignInRepair` in `sign-in-card.ts`,
  `decisions/2026-12-08-a-repeated-sign-in-failure-starts-its-repair.md`): it posts a `SignInRepair` notice whose Undo
  is `cancel_sign_in_repair`, `isRuleAsking` turns it back into the Set Up card, and Not Now holds it until the command changes.
- The ceiling card (`auto-ceiling-card.ts`) is a Money card, `decidedByBuilder(BuilderOwns.Money)`, raised by the scheduler
  for a project whose self-started runs it holds at the daily ceiling; its words are the pure `autoCeilingCard`. One
  card per allowance: none once answered, so Wait Until Tomorrow stays quiet that day, and Carry On Today lets a
  second ceiling that day raise another. A tick on a later day withdraws an earlier day's open card.
- A notice is `postNotice(ctx, NoticeInput)` (`notice.ts`; `InboxService.notice` for a caller with no write open): a
  `notice.posted` event appended in the caller's write, with the key cut by `fitNoticeKey` (200 characters, a
  readable head and a sha256) and the line and body by `fitNotice`. A task's notice is on entity `task` (it needs a
  `projectId`, or `InvalidNoticeError`), a project's on `project`, any other on `app`. It never counts, badges or
  notifies.
- `GET /activity/page` (`ActivityPageQuery`: `project` or `task`, not both, `q`, `after` a `seq`, `pageSize`) answers
  an `ActivityPageDto` from `pageActivity` (`packages/db/src/store/activity.ts`): notices newest first, a repeat of
  one key, project and task within 10 minutes folded into one row with a count (`groupNotices`). A project's page
<<<<<<< e733b614a5cd98cb3a8dda508812cf6e741e0f96
  includes its tasks' notices.
||||||| 3f39ff843
  includes its tasks' notices. It reads the events table, so it needs no migration.
=======
  includes its tasks' notices. It reads the events table.
>>>>>>> a25064f102ac76ca7dec3c00e6b5cdf652a46327
- Three updates that were cards are notices: Docker turned on by 10db (`postDockerOnNotice`, key `docker-on:<project>`;
<<<<<<< e733b614a5cd98cb3a8dda508812cf6e741e0f96
  Settings › Sandbox, not the notice, turns it off), Auto-start reaching its daily limit (`createAutoStartNotices`, one per project, day and limit) and the
  Gatekeeper scan tip (`load/gatekeeper-card.ts`, an app notice once per install; a notice carries no link, so it
  names the Privacy & Security pane in words). The Docker-needed card stays an ask.
||||||| 3f39ff843
  Settings › Sandbox turns it off, and a notice has no Turn It Off action, as that would need a new decision rule and
  undo move), Auto-start reaching its daily limit (`createAutoStartNotices`, one per project, day and limit) and the
  Gatekeeper scan tip (`load/gatekeeper-card.ts`, an app notice once per install; a notice carries no link, so it
  names the Privacy & Security pane in words). The Docker-needed card stays an ask.
=======
  Settings › Sandbox turns it off; a Turn It Off action here would need a new decision rule and undo move), Auto-start
  reaching its daily limit (`createAutoStartNotices`, one per project, day and limit) and the Gatekeeper scan tip
  (`load/gatekeeper-card.ts`, an app notice once per install; notices carry no link, so it names the Privacy &
  Security pane). The Docker-needed card stays an ask.
>>>>>>> a25064f102ac76ca7dec3c00e6b5cdf652a46327
- At start `resolveNoticeCards` (`daemon/notice-sweep.ts`) resolves each open card of the 19 kinds that are notices
  now, one write each, reason `NOTICE_SWEEP_REASON`. A kind is matched by its raiser's fold key, and by title,
  body or option count where an ask shares the prefix. A new notice kind that replaces a card adds a row and a
  near-miss row to its table.
- Find or close a card by its fold key, never its title, which changes with wording; the sweep's title match is a legacy fallback.
- A card whose `closesWhen` is `by: 'event'` is a condition card (a `by: 'withdrawn'` card keeps its Dismiss, as an answered one does): `flagCard` writes `detail.closesItself`
  (`CARD_CLOSES_ITSELF`), a repeat of it with the same fold key updates it in place (an identical
  one writes nothing), and `InboxService.answer` refuses a dismiss of it with `CardClosesItselfError` (409). The Inbox offers it no Dismiss
  (`isDismissable` in contracts). A condition card with options still takes those answers.
  A condition card is only right when its closer cannot miss. Where the fix can be made somewhere the closer does not
  see, or the card can outlive its event (a repo MCP card, whose cause can be an environment variable or an AWS sign-in;
  a left-out card for a batch that is over), the card is `BY_ANSWER`, keeps its Dismiss, and may
  still carry the event closer by writing `[CARD_RESOLVES_WHEN]` into its own `detail`, so `resolveStaleCards` still closes
  it by itself. A ship-failure card is a condition card whose batch's abandon withdraws it (`shipFailureFoldKey`).
- `stall_cleared` closes a Stuck card once the stall sweep (`stalls/sweep.ts`) no longer finds the stall its
  `key` names.
- The three event closers are `update_installed` (`SelfUpdate.closeInstalled`, at start and after each check that reached GitHub: a card whose commit is the
  running one or behind it), `branch_ready` (`resolveBranchReadyCards`, from the scheduler's `onBranchReady` and
  `onBranchRestored`, and after Switch Back) and `mcp_config_changed` (`resolveMcpConfigCards`, on every repo MCP config read; a card
  carries `repoMcpHash` of `.mcp.json` and the hosts file at the project's own checkout, never a worktree's). Each goes through `resolveStaleCards`.
- A card that says where its fix is made carries `detail.opens` (`CARD_OPENS`, a `CardOpens`: a Settings section or a
  path on this Mac); the desktop draws it as a link beside the answers (`views/inbox/card-opens-link.tsx`).
- `answered-from-record.ts` answers a lane's `ask_human` with the builder's own answer to the same question, when
  the project's `answerFromRecords` is on
  (`decisions/2026-12-07-a-repeat-lane-question-is-answered-from-the-builders-decision.md`). Only that lane branch
  calls it, so 10db's own cards never answer themselves. A doubt asks: do not loosen the key, the risky ground (a
  risk kind on the task, or what implies one among its areas and its run's active claims) or the word list
  without a new decision. The card it writes is decided by a rule in `detail` too, and carries
  `detail.answeredFrom`, which the human-touch counts and the Linear reporter read.
- `read-request.ts` (`createReadRequest`, behind the MCP tool `request_read`) is how a session asks to read a folder
  outside its copy without a Read tool (a Codex session reads with commands, whose refusals raise no card;
  `decisions/2026-11-30-a-session-asks-to-read-a-folder-through-request-read.md`). It judges the path as a tree read
  (`readAccess`), refuses protected, secret and other-copy paths with no card, and otherwise raises the Claude Read
  card's twin (`detail: { toolName: 'Read', summary: <real path> }`), offering Allow for project and Deny only.
  Both Read cards fold by path (`read-card-fold.ts`: fold key `read:<path>`), so a Claude lane's Read, Grep, Glob
  or LS card and a Codex session's card behave alike: a path under a folder with an open card joins the widest
  such card, and `InboxService.answer` of Allow for project or for this task on a folder closes the open Read cards
  beneath it (`closeCoveredReadCards`), answered `allow_once` by the rule with a note, storing no rule of its own;
  a task's allow closes only cards its lanes raised. Several paths in one call fold only into a card for a folder
  that holds them all. A conversation's, escalated, once-only or limit-noted Read card never folds. A read tool's
  ask that reaches the checkout's secret (a Read of it, or a Grep, Glob or LS of a folder that holds it:
  `reachesSecretOnCard`) folds only with asks for the same path (`secretReadCardFoldKey`, `read-secret:<path>`), and
  only when the call names one path, so no folder's card joins it or closes it, and no rule for a folder above it
  answers it (the broker keeps only rules whose pattern `isSecretOnCard`). A request for a folder on the read list
  that holds the secret is answered "already readable", its secret files staying closed. It answers at once and never waits or withdraws: the card outlives the session. Like
  `judgeHost`'s card, an answer can wake a lane parked on another card (`deliverParkedAnswer`).
- `repo-mcp-servers.ts` (`createRepoMcpServers`) is Settings › Trust's view of the repo's `.mcp.json` servers: `list`
  raises no card, and `set` answers the server's open approval card through `InboxService` (so `applyMcpApproval`
  writes and the card closes) or, with none open, records the same verdict itself. A hash that is no longer current is
  a `ConflictError`.
- A question card whose lane went ahead on an option (`detail.assumedOption`) is resolved by `resolveFinishedAssumptionCards`
  (`delivery/stale-cards.ts`, at start and on `task.changed`) once its task is done (`Landed with "<option>"`) or closed;
  the builder then overrides by filing a task. An unassumed question holds a run and is never touched; the assumption
  row settles `unanswered` through `settleClosedAssumptions`. An orphaned-worktree card (`worktree-orphan:<path>`,
  `worktree-orphan-ignored:<path>`) closes at start and on each hand-made folder look once its path is gone
  (`closeGoneOrphanWorktreeCards`).
- A skipped-calls card (`closeFinishedSkippedCards`) closes when its task is done or abandoned; a later run of the task finishing makes it done. The calls it listed stay in the task's drawer, whose Run These Now (`POST /workstreams/:id/skips/run`, `runSkippedCalls`) makes the follow-up the card's answer makes. A finished task's run raises a card only for config it wrote (`detail.listsConfig`), which waits on the builder's approval, or for doubts its lane was refused a hold on (`wasDoubtBlocked`); either card outlasts the task. A guardrail config path (`guardrailOf` not null) is left off the card only while the guardrail hold card (`guardrail-hold:<root>`) of the run's pull request is open; otherwise (local copy, failed run, pull request not read yet) every config path is listed. When the hold card is raised, `dropHeldConfigFromSkippedCards` takes those paths off the open skipped cards of the batches that ship into it, and resolves one left with nothing. It keeps Dismiss, also when it rides on a failed run's card.
- The precedent card (`precedent-card.ts`) is one per project. `refreshPrecedentCard` drops each candidate that
  already has a `trust_precedents` row, read inside its write, and `precedent-service.ts` computes the candidates
  before it writes, so a slow refresh never re-offers an answered kind. Run and Make Routine
  (`delivery/skipped-card.ts`) is offered only when every skip is a keyed doubt. Nothing here writes a trust grant
  (`trust/AGENTS.md`). `precedent-advice.ts` recommends by fixed rules, no model call: Approve only a kind whose calls
  all ran in copies, whose program is not Docker or Podman and with no limit stop; its reason says the stop, where it runs, the skips and the
  judge's top worry. It never reads what a target runs.
- Uses and conflicts (`hook-judge.ts`) count only a fresh verdict, never a cached one. An allow by precedent adds
  a use; a limit with `precedentConflict` adds a conflict, and at `PRECEDENT_CONFLICTS_MAX` (3) the row is paused
  and `onPrecedentPaused` raises the conflict card (`precedent-conflict:<id>`, with Keep, Edit and Remove; answered
  by `applyPrecedentConflictAnswer` in `onFlagAnswerInWrite`). A shown precedent whose runs changed since it was
  approved (`changedSince`) posts one notice per id and hash per session. The counts never fail the call. The shown
  precedent is in the verdict key, so approving, pausing or editing one judges its calls again.
- A card that asks nothing of the builder is a notice (`what-reaches-the-builder` spec §3): a write outside every
  claim to a path that is no guardrail (`watcher/AGENTS.md`), a flaky check (`prCards.flakyCheck`, key
  `flaky-check:<name>`; `resolveNoticeCards` closes an older open card of it), and a judge outage whose cause may clear
  alone, a timeout or a 5xx (`createJudgeOutageCard`, key `judge-outage`). No key, no credits, a 401 or 403 and an
  expired AWS sign-in are `hard` (`JudgeOutage.hard`): one high-urgency card at once, even after a notice for a transient outage.
  The card's detail keeps `outageSince`, `pushedAt` and `failedCalls`, which its body shows as how long and how many;
  a day after `pushedAt` it is withdrawn and raised again, so the push repeats until the judge answers.
- Every card builder declares who decides it (`what-reaches-the-builder` spec §1, §3, §9; `card-decider.ts` in contracts):
  `FlagInput.decision` is `decidedByBuilder(BuilderOwns.X)` (one of the seven things the builder owns) or a rule,
  judge or stakeholder, and `flagCard` stores it as `detail.decider` and `detail.owns`. Open (`openRowsPage`) holds
  only builder cards, a card with no stored decider is the builder's, and `shouldNotifyOpened` pushes only a builder
  card; a builder card is never folded away or expired. `tests/repo/src/card-deciders.test.ts` fails when a card
  builder declares none. A card whose rule has not been built yet stays a builder card: moving a kind off the
  builder means posting a notice with a `NoticeDecision` instead, so it shows in Activity with who decided and its
  Undo (`undo: undoable`) or why it is final. `createActivityActions` (`activity-actions.ts`) serves Undo
  (`POST /activity/:seq/undo`, once per row) and Ask Me Next Time (`PUT` and `DELETE /activity/:seq/ask-next-time`):
  a project's asking rules sit in `app_settings` (`rules.asking`, read through `isRuleAsking`), and a raiser of a
  rule-decided notice checks it and raises a card instead when its rule is asking.
- Two undos of one rule in one project inside 30 days set that rule to ask there (`recordRuleMark`,
  `packages/db/src/store/rule-record.ts`). The second undo switches the rule and raises one card in the same write
  (`rule-asks-card.ts`, `decidedByBuilder(BuilderOwns.Guardrails)`, since the rule deciding alone was a standing yes);
  Let 10db Decide Again also clears its undone marks. A rule already asking raises no card, a row with no project
  records nothing, and Ask Me Next Time stays one click, with no card.
- A card a rule raised only because it asks is the rule's sent-up mark: the site sets `sentUp` on its `FlagInput`
  (delivery cards: `Card.sentUp`), and `flagCard` records `RuleMark.SentUp` when the card is new, so a repeat that folds
  counts once. A site that raises no card through `flagCard` records it itself (`recordRuleMark`), where asking made
  the move the builder's: the plan gate, the plan-review route and a proposal's filing. Each site tests asking against
  what the rule would have done (`planGate`, `planReviewRoute` with `asking: false`), so a card raised for another
  reason is not counted. Settings › Decisions › Rules reads the marks (`ruleStats`, `GET /rules/stats`).
- **A cause card carries the symptoms attached to it** (`cause.ts`, `cause-detail.ts`; spec
  `~/Agents/notes/10db/specs/2026-12-02-a-card-names-its-cause-design.md`). A raiser calls `planAttach` (read only) or
  `causeFor` (in its write); null means it raises its own card. Only `SymptomKind`s with
  `ATTACHABLE_SYMPTOMS` true attach, and `cause.test.ts` is that table: a new kind of card keeps its own card by
  default, and a question, proposal, permission, guardrail, sensitive path, acceptance, watchpoint or money card
  never attaches. Causes: a failed run's open failure card (`openFailedCardFor`), and the ended-prerequisite card
  (`prerequisite-ended:<id>`, `ended-prerequisite-card.ts`) for a cancelled prerequisite or a failed one with no
  open card. The card's detail keeps `causeSymptoms` (every attached fold key, so a repeat past the 20 shown
  lines is a no-op, and the newest 20 lines); its body ends in "Holding up: N tasks" (`withHoldingUp`, which
  every rewrite of the body must reapply: `flagFailedRun`, `noteOnFailedCard`) and it offers Retry Dependency,
  Drop Dependency and Cancel Waiting Tasks. `flagFailedRun` carries `causeSymptoms` across a refresh. One
  Activity notice per new symptom, none for the ended-prerequisite card. `pruneCause` drops lines whose task
  stopped waiting, and the block and answers with the last
  (`decisions/2026-12-05-a-prerequisite-that-ended-puts-what-waits-on-one-card.md`). A failed card with waiters
  takes no Later (`failed-card-choices.ts`; `decisions/2026-12-13-a-failed-card-others-wait-on-takes-no-later.md`).
- **A project's gate-crash card** (`gate-crash-cause.ts`, `gate-crash-reports.ts`, `gate-crash-sweep.ts`,
  `gate-crash-answers.ts`; `decisions/2026-12-02-a-gate-that-keeps-crashing-is-one-card-per-project.md`) is keyed
  `cause:gate-infra:<projectId>`, one per project. The runner's and the shipper's timed crash hold call
  `GateCrashes.crashed`, which opens the card with that run's line or adds one; `planAttach`/`causeFor` route
  `SymptomKind.GateCrash` to it. Every rewrite rebuilds title and body from the detail (`causeSymptoms`,
  `crashLabel`, `openedAt`). `closeGateCrashCause` is the one close (the sweep after two passing gates of the
  project since `openedAt`, or an answer) and remembers `cause_closed.<key>`: a reopen within 24 hours sets
  `noPush`. Run Gate Again (`Runner.releaseHeldGates`) maps a crash hold's abort to settled only while no stop is
  requested; `Shipper.releaseHeldGates` does the same for a ship gate held on others' files or a crash rerun
  (`delivery/ship-gate-release.ts`, which never releases a ship whose own signal is aborted). There is
  no folder cause.
- A failed run's card in a batch carries `resolvesWhen: { event: 'batch_over', batchId }` (`flagFailedRun`, from the
  run's `batchId`), and `resolveOverBatchCards` (`delivery/stale-cards.ts`, at start and on every `batch.updated`)
  closes it, and the batch's `branch_ready` and `batch_shipped` cards, once the batch is over; a FAILED batch's not-shipped card stays.
- A stopped Ship without it's card (`left-out:<batchId>`) belongs to the batch. A taken Retry settles it
  (`settleRetriedLeftOutCard`): kept while its own run is still stopped, else withdrawn (other failed runs keep their
  own cards); a card holding a revert stays (`keptRevertOf`).
- Three more cards close by themselves (`delivery/stale-cards.ts`). A review card (`Acceptance` or `Watchpoint`) goes to
  Resolved, with its reason, once its run's batch is `SHIPPED` for 24 hours (`SHIPPED_REVIEW_CARD_AGE_MS`, read from the
  batch's `updatedAt`) and its pull request merged or never existed, except a stored acceptance card that asks the builder to
  try the change (`detail.tryIt`; none is raised now), which waits for the builder's answer; a card held on an unmerged pull request stays
  (`resolveShippedReviewCards`: at start, on `batch.updated` and hourly). A failure card (`failed:<taskId>`) whose task is done or cancelled closes
  (`resolveFinishedFailedCards`, at start and on `task.changed`), behind `markDone`'s withdrawal. The migrations,
  failed-migrate and Migrate Command cards carry `resolvesWhen: { event: 'migrate_ran', projectId }`, and
  `migrateAfterLanding` closes them (`resolveMigrationCards`) when the command exits cleanly; migrations the builder
  applied without the command are not seen.
- An acceptance card's Accept and Drop are the builder's alone: `InboxService.answer` refuses them from any other `Answerer` (an agent over the API without the builder header, a rule), and its recommendation is always null.
  A Read-tool permission card refuses any answer but Deny from an agent too. The builder can delegate these kinds
  (`delegation.ts`, Settings › Lane Permissions; `decisions/2026-12-01-the-builder-can-delegate-card-kinds-to-a-coordinating-agent.md`):
  while `readDelegation` covers a card, an agent's answer is applied and stored with `onBehalfOf: builder`, and the
  same write posts a `delegated-answer:<cardId>` notice. A Read card is delegable only when plain (`delegableKindOf`).
  The API reads a call as the builder's only through `api/answerer.ts`. Unproven criteria go back for proof by rule with no card while the fix budget lasts (`acceptance/AGENTS.md`). A held Look card's Merge is the builder's alone too, refused in the answering write by `applyWatchpointAnswer` (`watchpoints/AGENTS.md`).
- A stray-write card could still be owned by a Failed run whose task is open (Retry), so it stays until the task finishes or is abandoned.
- A chat's command outside the sandbox (`judgeBash` with `sandbox.unsandboxed`) is a `chatOnce` ask: no stored rule, carried allowance or project grant answers it, and the card offers Allow once, `allow_chat` and Deny. Its body is only what the agent says, on one line led by its name (`Claude Code: …`, `Codex: …`) through `visibleLine` and closed with a full stop, and the warning for that agent (Claude: it can read and write anywhere the builder can; Codex: the same except what 10db's profile names, with its network on the allowlist); the command is `detail.summary`, and `UNSANDBOXED_DETAIL` marks the card, so the desktop shows the command in a block of its own and nothing in it can pass for 10db's text. The loop and pnpm cards, which show only their body in the Inbox, end with `commandParagraph(command)`: the command labelled, on one line with every hidden character shown, after 10db's text. `summary` and the `allow_chat` key stay the raw command. `allow_chat` remembers the exact tool and command in the broker's closure, so it ends with the session and is never a rule or a decision. Every yes calls `mayRun` again; a refusal denies. A conversation's denial text (`chatDenialMessage`) invites another way instead of saying not to retry. `withdrawStaleConversationCards` withdraws every open conversation permission and question card at start, before any session starts, since the call that raised each ended with the daemon.
- A remembered `allow_chat` call lasts for the turn, and only until the chat changes something or the checkout moves (decision `decisions/2026-11-26-a-chats-remembered-yes-outside-the-sandbox-lasts-for-the-turn.md`): the broker stores the session's change count (`sandbox.unsandboxed.changes(toolUseId)`, from `chat/hooks.ts`, which leaves out a Codex escalation's own sandboxed attempt and also moves at the turn's end and when another chat joins) and the checkout's state (`checkoutState`: HEAD and the changed and untracked files) under the key of the call and its cwd. A changed count or state asks again, and so does a state that can't be read; a yes given while the state can't be read is not remembered. `remembers` is false while something that can write the checkout shares it; a waiting chat and a closed pass waiting for its merge don't count.
- The card names the agent that asks (`sandbox.unsandboxed.agent`: "Claude Code: …", "Codex: …", `card-reason.ts`, and the `allow_chat` option's text). A Codex chat's sandbox escalation reaches the same `chatOnce` ask as a flagged `Bash` call (`sessions/codex-escalation.ts`).
- `out-of-moves-card.ts` uses `detail.outOfMoves`. The shipper raises the gate's (`outside` only for a base that failed twice, never for
  another task's files, files nobody owns or a crash; a separate copy's card answers too, unless its landing may have
  written the folder), the stall sweep a stalled run's (`stalls/card.ts`), and the runner and recovery a run's. A
  run's card keeps `BATCH_CARD_DETAIL` beside it, so `left-out-settle.ts` and the shipper's withdrawals still find it.
  Change the Task requires a note (`InboxAnswerRefused`). In `delivery/ci-stop.ts`, More and Change reset
  the CI attempt count. The landed sweep keeps one Unproven card per project (`acceptance/unproven-card.ts`), a row in
  `detail.outOfMoves.rows` per landed run, and `InboxService.answer` refuses any answer to it that is not the
  builder's. An answer with `picks` (run ids) acts on those rows and keeps the card open without them
  (`unprovenCardAfter`); the last row's answer resolves it.
- A flag answer whose own move closes the card (a retry cancels its run's cards, an abandon its batch's) is still
  recorded on it: `InboxService.answer` writes the answer to a flag `onFlagAnswer` closed instead of refusing it.
- A lane's stray write onto a guardrail path is a flag card with `detail.guardrailDiff` and the options Keep and Revert
  (`guardrail-card.ts`: the title, `GuardrailStrayChoice`, the options; `guardrail-diff.ts`: the capped diff).
  `applyTrustChoice` takes Keep as it takes Keep It. Revert is `createGuardrailAnswers(...).onAnswer`, called from
  `onFlagAnswerInWrite` in `daemon/start.ts`: it returns a job that runs once the answer commits, never inside the
  transaction, and records what it did in the answered card's note (`updateInboxItem`) or raises the card again
  (`changedSinceCard`, `trusted-writes.ts`) when the file changed or could not be put back. `home` is injected, the
  builder's home by default.
- A pull request that touches a guardrail path is held with one flag card, "A change to your `<label>` is ready"
  (`guardrail-card.ts`: `guardrailPrTitle`, `GuardrailPrChoice` Merge and Close, `guardrailPrOptions`,
  `GUARDRAIL_HOLD_DETAIL` holding the root batch, the diff hash and the pull request), with the capped diff in
  `detail.guardrailDiff` (`guardrailPatchDetail`). It is raised and answered from `delivery/guardrail-hold-card.ts`;
  `createGuardrailHoldAnswers(...).onAnswerInWrite` is called from `onFlagAnswerInWrite` in `daemon/start.ts`. A diff
  that could not be read offers only Close, since no hash can be approved.
- A Look card (`InboxKind.Watchpoint`) that holds a pull request carries `detail.held` and offers Merge and Send Back.
  `onWatchpointAnswer` returns what runs after the answering write commits (`createWatchpointHoldAnswers` in
  `daemon/start.ts`): Merge arms the pull request, Send Back closes it. Merge on a card with a holding entry that has
  no `hash` is refused (`InboxAnswerRefused`) and the card stays open.
- A CI stop has its card or its pending notice, never neither, and replaces "Pull request checks failed":
  `stopCiFixing` (`delivery/ci-stop.ts`) withdraws the root's `prCardKey.checks` card in the stop's write, and
  `pr-watch` raises none while `ciStopped` is set. A stop at the limit or on an unchanged head shows the
  `ci-out-of-moves` notice, and `pr-watch` replaces it with the out-of-moves card in one write 30 minutes later; a
  missing log or a refused cut raises its card at once. `clearCiStop` lifts a stop and its notice before then. The
  `ci_out_of_moves.<root id>` setting holds the stop time, More's `ignoreFixesBefore`, Change's note (the next fix
  task opens with it) and Drop's `dropped`, which keeps the close's "pull request closed" card away; the write that
  records the merge or close deletes it, last.
- A lane's proposal is routed in `proposal-task.ts` (`decisions/2026-11-27-a-lanes-proposal-is-routed-by-rule.md`):
  `planReviewRoute` turns `plan_review` on Core work into a step, `proposalFiling` always files a new-task
  `prerequisite`, and `fileProposalByItself` files it once, by its first description line. A question option's
  prerequisite is `lane-prerequisite.ts`. Each move posts a rule notice; a proposal that still cards says why the builder is asked and, when the lane said, what it costs (`proposalCardBody`); a new-task card's answers are Create Task and Not Now (`ProposalChoice`; `isProposalYes` also reads the older `accept`), and its owner follows the risk (`proposalOwns`). Accepting a `plan_review`
  card marks the lane's Plan step as the automatic route does (`acceptPlanReview`); once that step has ended the answer
  is refused, since a yes could add nothing.
- Another lane's proposal for the same work joins a waiting proposal's card (`proposal-join.ts`, called by `propose`):
  it stays pending, its id is added to the card's `joinedProposalIds`, and the card opens with "Asked by N lanes."
  (distinct tasks whose lanes raised its proposals, also `askedByLanes`) and the other titles, replacing an earlier
  heading. `applyProposalVerdict` resolves every joined proposal still pending with the card's verdict.
- A new-task proposal with `needsFiles` (the lane asks for an input) always cards, before `proposalFiling`, with
  Attach Files, Create Task and Not Now, the asking task in `detail.attachToTaskId` and `NEEDS_FILES_REASON` as its
  reason (no risk sentence). Attach Files (`applyAttachFiles`) is refused while that task carries no file or link;
  otherwise it resolves the proposal, and the joined ones, as accepted, files no task and posts a notice on the task.
  The files reach the lane when its next session starts.
- A lane park that keeps its claims because Your folder is off the base leaves one status card per project
  (`park-held-card.ts`, key `lane-park-off-base:<projectId>`, `holdOffBaseCard`): it names the held runs, grows and
  shrinks as parks settle (`settleOffBaseCard`), closes with the last run, and asks the builder after 15 minutes. A
  failed run's open failed card also says its files stayed; it gets no task notice. A `changed` or `git` hold goes
  on the run's failed card or a `lane-park:<taskId>` notice instead. Either names the lane branch only if it exists.
- The reason and 10db's line also travel apart in `detail.card_reason_why` and `detail.card_reason_consequence` (`CARD_WHY_DETAIL`, `CARD_CONSEQUENCE_DETAIL`) on the outside-the-sandbox and read-request cards; the desktop draws two rows (`views/inbox/card-reason.tsx`): "Why", then a dim shield row. The joined body stays for readers of the body alone.
- `onboarding-card.ts`: the one card for a project whose app 10db worked out (proved) or could not (failed), raised from
  the onboarding service's `ended` and closed on commit, a new outcome or removal; Not Now closes it
  (`apps/daemon/src/onboarding/AGENTS.md`).

- `failedYours` (`failure-words.ts`) writes the failed card's "why it is yours" line from the failure's kind and
  recorded counts, never a reason's text; the judge's ask, recovery's card and a kindless failure write their own.
  It names a used-up limit only for the gate and the retry limit, never counts off `attempt` (gate, merge and
  builder send-backs share it). A review stopped at its fix limit counts only this attempt's send-backs
  (`sentBack`), in its body, and blames no one: a finding is a reported concern. A failed gate's cause line
  (`failure-cause.ts`) names the failed checks, cause unknown: an exit code or failing test proves nothing.
- The nothing-built card is titled `Nothing was built: <task title>`; the review's blocker is the first line of its
  body, not the title. That card offers Change the Task and Drop It only: Park the task is answered for a live
  run's question (`park-answer.ts` skips an ended run), so a failed run's card does not carry it.
  Drop It ends that run. Close Task retires the task.
