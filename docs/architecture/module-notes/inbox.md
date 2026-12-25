# Inbox: longer explanations

These extend `apps/daemon/src/inbox/AGENTS.md`, whose rules stay authoritative; each section below holds the detail its rules leave out.

## The read request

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
  that holds the secret is answered "already readable", its secret files staying closed. It answers at once and never waits; the card closes once the runs that asked are finished (`resolveFinishedReadCards`). Like
  `judgeHost`'s card, an answer can wake a lane parked on another card (`deliverParkedAnswer`).

## A cause card carries the symptoms attached to it

- The ended-prerequisite card (`ended-prerequisite-card.ts`) is for a cancelled prerequisite, or a failed one with no
  open card. The card's detail keeps `causeSymptoms` (every attached fold key, so a repeat past the 20 shown
  lines is a no-op, and the newest 20 lines); its body ends in "Holding up: N tasks" (`withHoldingUp`, which
  every rewrite of the body must reapply: `flagFailedRun`, `noteOnFailedCard`) and it offers Retry Dependency,
  Drop Dependency and Cancel Waiting Tasks (`withCauseOptions` leaves Retry Dependency out beside the card's own
  Retry). `flagFailedRun` carries `causeSymptoms` across a refresh. One
  Activity notice per new symptom, none for the ended-prerequisite card. `pruneCause` drops lines whose task
  stopped waiting, and the block and answers with the last.

## A project's gate-crash card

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

## A chat's command outside the sandbox

- A chat's command outside the sandbox (`judgeBash` with `sandbox.unsandboxed`) is a `chatOnce` ask: no stored rule, carried allowance or project grant answers it, and the card offers Allow once, `allow_chat` and Deny. Its body is only what the agent says, on one line led by its name (`Claude Code: …`, `Codex: …`) through `visibleLine` and closed with a full stop, and the warning for that agent (Claude: it can read and write anywhere the builder can; Codex: the same except what 10db's profile names, with its network on the allowlist); the command is `detail.summary`, and `UNSANDBOXED_DETAIL` marks the card, so the desktop shows the command in a block of its own and nothing in it can pass for 10db's text. The loop and pnpm cards, which show only their body in the Inbox, end with `commandParagraph(command)`: the command labelled, on one line with every hidden character shown, after 10db's text. `summary` and the `allow_chat` key stay the raw command. `allow_chat` remembers the exact tool and command in the broker's closure, so it ends with the session and is never a rule or a decision. Every yes calls `mayRun` again; a refusal denies. A conversation's denial text (`chatDenialMessage`) invites another way instead of saying not to retry. `withdrawStaleConversationCards` withdraws every open conversation permission and question card at start, before any session starts, since the call that raised each ended with the daemon.
- A remembered `allow_chat` call lasts for the turn, and only until the chat changes something or the checkout moves (decision `decisions/2026-11-26-a-chats-remembered-yes-outside-the-sandbox-lasts-for-the-turn.md`): the broker stores the session's change count (`sandbox.unsandboxed.changes(toolUseId)`, from `chat/hooks.ts`, which leaves out a Codex escalation's own sandboxed attempt and also moves at the turn's end and when another chat joins) and the checkout's state (`checkoutState`: HEAD and the changed and untracked files) under the key of the call and its cwd. A changed count or state asks again, and so does a state that can't be read; a yes given while the state can't be read is not remembered. `remembers` is false while something that can write the checkout shares it; a waiting chat and a closed pass waiting for its merge don't count.
- The card names the agent that asks (`sandbox.unsandboxed.agent`: "Claude Code: …", "Codex: …", `card-reason.ts`, and the `allow_chat` option's text). A Codex chat's sandbox escalation reaches the same `chatOnce` ask as a flagged `Bash` call (`sessions/codex-escalation.ts`).

## Guardrail and watchpoint cards

- A lane's stray write onto a guardrail path is a flag card with `detail.guardrailDiff` and the options Keep and Revert
  (`guardrail-card.ts`: the title, `GuardrailStrayChoice`, the options; `guardrail-diff.ts`: the capped diff).
  `applyTrustChoice` takes Keep as it takes Keep It. Revert is `createGuardrailAnswers(...).onAnswer`, called from
  `onFlagAnswerInWrite` in `daemon/start.ts`: it returns a job that runs once the answer commits, never inside the
  transaction, and records what it did in the answered card's note (`updateInboxItem`) or raises the card again
  (`changedSinceCard`, `trusted-writes.ts`) when the file changed or could not be put back. `home` is injected, the
  builder's home by default.
- A guardrail pull request's hold card is built by `guardrail-card.ts` (`guardrailPrTitle`, `GuardrailPrChoice`,
  `guardrailPrOptions`), with `GUARDRAIL_HOLD_DETAIL` holding the root batch, the diff hash and the pull request, and
  the capped diff in `detail.guardrailDiff` (`guardrailPatchDetail`). `createGuardrailHoldAnswers(...).onAnswerInWrite`
  is called from `onFlagAnswerInWrite` in `daemon/start.ts`.
- On a held Look card, `onWatchpointAnswer` returns what runs after the answering write commits
  (`createWatchpointHoldAnswers` in `daemon/start.ts`).

## Proposals

- `fileProposalByItself` files a proposal once, by its first description line. A question option's prerequisite is
  `lane-prerequisite.ts`. A proposal that still cards also says what it costs, when the lane said (`proposalCardBody`).
  `isProposalYes` also reads the older `accept`, and the card's owner follows the risk (`proposalOwns`).
- Another lane's proposal for the same work joins a waiting proposal's card (`proposal-join.ts`, called by `propose`):
  it stays pending, its id is added to the card's `joinedProposalIds`, and the card opens with "Asked by N lanes."
  (distinct tasks whose lanes raised its proposals, also `askedByLanes`) and the other titles, replacing an earlier
  heading. `applyProposalVerdict` resolves every joined proposal still pending with the card's verdict.
- A `needsFiles` proposal's card holds the asking task in `detail.attachToTaskId` and `NEEDS_FILES_REASON` as its
  reason (no risk sentence). Attach Files posts a notice on the task.
  The files reach the lane when its next session starts.

## Cards that close by themselves

- `flagFailedRun` raises a failed run's card in a batch, with `resolvesWhen` from the run's `batchId`;
  `resolveOverBatchCards` runs at start and on every `batch.updated`.
- A left-out card that a taken Retry settles is kept while its own run is still stopped, else withdrawn (other failed
  runs keep their own cards).
- Three more cards close by themselves (`delivery/stale-cards.ts`). A review card (`Acceptance` or `Watchpoint`) goes to
  Resolved, with its reason, once its run's batch is `SHIPPED` for 24 hours (`SHIPPED_REVIEW_CARD_AGE_MS`, read from the
  batch's `updatedAt`) and its pull request merged or never existed, except a stored acceptance card that asks the builder to
  try the change (`detail.tryIt`; none is raised now), which waits for the builder's answer; a card held on an unmerged pull request stays
  (`resolveShippedReviewCards`: at start, on `batch.updated` and hourly). A failure card (`failed:<taskId>`) whose task is done or cancelled closes
  (`resolveFinishedFailedCards`, at start and on `task.changed`), behind `markDone`'s withdrawal. The migrations,
  failed-migrate and Migrate Command cards carry `resolvesWhen: { event: 'migrate_ran', projectId }`, and
  `migrateAfterLanding` closes them (`resolveMigrationCards`) when the command exits cleanly; migrations the builder
  applied without the command are not seen.

## The skipped-calls card

- A skipped-calls card (`closeFinishedSkippedCards`) closes when its task is done or abandoned; a later run of the task finishing makes it done. The calls it listed stay in the task's drawer, whose Run These Now (`POST /workstreams/:id/skips/run`, `runSkippedCalls`) makes the follow-up the card's answer makes. A finished task's run raises a card only for config it wrote (`detail.listsConfig`), which waits on the builder's approval, or for doubts its lane was refused a hold on (`wasDoubtBlocked`); either card outlasts the task. A guardrail config path (`guardrailOf` not null) is left off the card only while the guardrail hold card (`guardrail-hold:<root>`) of the run's pull request is open; otherwise (local copy, failed run, pull request not read yet) every config path is listed. When the hold card is raised, `dropHeldConfigFromSkippedCards` takes those paths off the open skipped cards of the batches that ship into it, and resolves one left with nothing. It keeps Dismiss, also when it rides on a failed run's card.

## A CI stop

- A CI stop at the limit or on an unchanged head shows the
  `ci-out-of-moves` notice, and `pr-watch` replaces it with the out-of-moves card in one write 30 minutes later; a
  missing log or a refused cut raises its card at once. `clearCiStop` lifts a stop and its notice before then. The
  `ci_out_of_moves.<root id>` setting holds the stop time, More's `ignoreFixesBefore`, Change's note (the next fix
  task opens with it) and Drop's `dropped`, which keeps the close's "pull request closed" card away; the write that
  records the merge or close deletes it, last.

## The precedent card and its counts

- `precedent-service.ts` computes the precedent card's candidates before it writes. Run and Make Routine
  (`delivery/skipped-card.ts`) is offered only when every skip is a keyed doubt. An Approve recommendation's reason
  says the stop, where it runs, the skips and the judge's top worry.
- Uses and conflicts (`hook-judge.ts`) count only a fresh verdict, never a cached one. An allow by precedent adds
  a use; a limit with `precedentConflict` adds a conflict, and at `PRECEDENT_CONFLICTS_MAX` (3) the row is paused
  and `onPrecedentPaused` raises the conflict card (`precedent-conflict:<id>`, with Keep, Edit and Remove; answered
  by `applyPrecedentConflictAnswer` in `onFlagAnswerInWrite`). A shown precedent whose runs changed since it was
  approved (`changedSince`) posts one notice per id and hash per session. The counts never fail the call. The shown
  precedent is in the verdict key, so approving, pausing or editing one judges its calls again.

## Notice cards and the lane-park card

- A flaky check's notice key is `flaky-check:<name>` (`resolveNoticeCards` closes an older open card of it); a judge
  outage whose cause may clear alone folds under `judge-outage` (`createJudgeOutageCard`).
  The judge-outage card's detail keeps `outageSince`, `pushedAt` and `failedCalls`, which its body shows as how long and how many;
  a day after `pushedAt` it is withdrawn and raised again, so the push repeats until the judge answers.
- A lane park that keeps its claims because Your folder is off the base leaves one status card per project
  (`park-held-card.ts`, key `lane-park-off-base:<projectId>`, `holdOffBaseCard`): it names the held runs, grows and
  shrinks as parks settle (`settleOffBaseCard`), closes with the last run, and asks the builder after 15 minutes.
- A failed run's open failed card also says a held lane park's files stayed; it gets no task notice.
