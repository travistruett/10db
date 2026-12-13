# stakeholders

- A send's workspace is its project's: the effective binding (`projectSlack`) decides where a draft is made, and the
  stored one (`boundTeam`) decides where a reserved send may still post. Every post, follow-up, reminder, move and
  closing line uses that workspace's client and the recipient's contact in it.
- Clients are made by team (`createSlackClients`); a client reads its own Keychain item at each call and is null for
  a team that is not in `slack.workspaces`.
- One reply watch runs per signed-in workspace (`createReplyWatches`), each on its own timer and state
  (`SlackConnections`), so a refused or slow workspace never delays another. A watch changes only its own team's
  state; a tick that ends after a Disconnect finds its team gone and sets nothing.
- The bot on record (`botUserId`, `botName`, `botSince` on the workspace entry) is written only by `recordBot`. A
  saved token that names a different bot is a recovery (`recoverFromBotChange`: DM channels and cursors cleared,
  sending and sent sends failed `bot_changed`); a watch's check never recovers. Every place that hands a failed
  send's card back to the builder uses `failSendsToBuilder`.
- A draft is made from the effective binding (`projectSlack`): the recipients' contacts in that workspace, or no draft
  and Copy for when the project is Off or anyone has no contact there. A reserved send checks the stored binding
  (`boundTeam`) before every Slack call: another team means it is taken back (`workspace_changed`), a workspace not
  signed in means it waits.
- A change of binding is one write (`rebindProjectSlack`, no Slack call): sending and sent sends elsewhere are failed,
  drafts elsewhere are dropped and drafted again for the same people. A post that lands after its send was failed
  (`workspace_changed`, `bot_changed`) is never recorded sent or drafted again; its thread is told it was taken back
  with the send's own client.
- A follow-up joins only threads sent at or after the workspace's `botSince`; older ones are never joined.
- A reply is one of four kinds (`reply-kind.ts`): answer, simple question, builder question, chatter. The reply
  watch routes it: `handledThroughTs` is the sorting cursor (a lone recipient's reply is the counted messages after
  it; a group's messages are sorted one by one, at most five a tick, and only when the judge can run), and
  `lastReadTs` still moves only when the card is answered. An automated answer is `autoAnswer`: the stored
  binding, the writer, a re-check of the send, the card and the binding right before the post, the scan, then the
  `auto_answer` line keyed on the reply's first `ts`, found again with `findLine` after a crash. A returned send
  never auto-answers; any question there replaces `asked`. A `ConflictError` from a route ends that send's turn only.
- The lane is told the whole exchange (the recipient's messages, `auto_answer` lines as "10db (automated)" and
  `builder_reply` lines under the builder's name) once the cursor has moved or a which-way line was posted.
- The builder answers a waiting question with `POST /inbox/:id/stakeholder-reply` (`replyAsBuilder`): it needs a
  `sent` send with `asked` set, the send's own signed-in workspace and a binding that still holds, holds the text for
  secrets only, posts a `builder_reply` line keyed on the question's `ts` and the text's hash (found again with
  `findLine` after a crash), then `answerAsked` clears the return in one write. A newer question makes that write a
  no-op and stays.

## Stakeholder questions

- `src/stakeholders/` holds the stakeholder-question logic (designed in
  `~/Agents/notes/10db/specs/2026-11-11-10db-stakeholder-questions-design.md`). `triage.ts` routes a question card
  that no explicit route claimed: `InboxService.ask` inserts it `routedBy: 'triage_pending'` with the builder when
  something is wired to run triage (`onQuestionOpened`) and the judge can run (not `TENDB_JUDGE=off`, the master
  switch and `question_route` on), and the callback runs `triage.run` after the write commits. `run` never throws,
  and every outcome leaves pending in one `setInboxRecipients` write (`judge`, `builder` or `rule`) before
  `afterRouted`, which parks the card's sessions through `Runner.parkFor`. A card no longer pending is left as it
  is. The start sweep settles a card a crash left pending.
- A routed question is drafted in the transaction that routes it (`drafts.ts`, `draftOnOpen`; a recipient with no
  Slack contact makes the card the builder's), and `sends.ts` sends it: `afterDraft` sends at once only when
  `holdFor` finds no reason (scan, limit, review, in that order; a person's send mode alone decides review, the first message included), `send` rescans and refuses a hold,
  and the post carries `tendb_send` metadata so `recoverSending` finds a post a crash left in flight instead of
  posting twice. `onCardChanged`, subscribed to `inbox.changed`, closes the send and says why in every thread it
  used (`closing-lines.ts`). With Slack off (`TENDB_SLACK=off`, no token) every draft stays as it is.
- `reply-watch.ts` reads each open send's thread and the DM's top level every minute (and twice at once after the
  clock jumped), on the injected clock. A lone recipient's reply is joined and answers the card through
  `InboxService.answerAs` once a tick finds nothing newer (`quietSince` is in memory, so a restart costs one tick);
  it also posts the reminder, looks for sends left mid-post (`recoverSending`) on every good tick, and keeps the
  connection state (`slack-connection.ts`: `refused` and `none` stop the watch until `reconnect()`, three failed
  ticks make it `unreachable`). With several open questions in one DM a top-level reply is matched by the judge
  (`reply_match`) or by asking "Which one is this for?" (`reply-match.ts`). `timer-watch.ts` returns an overdue
  send to the builder from the wall clock alone, with no Slack (`timers.ts` holds the pure rule).
- A reply is sorted before it answers the card (`reply-kind.ts`, the `reply_kind` judge decision, a rule when no judge
  runs): an `answer` answers as it always did; a `simple_question` is answered in the thread by the answer writer
  (an `auto_answer` line keyed on the reply's first `ts`, so one per question; none from a returned send; only a
  human participant's words are ever sorted); a `builder_question`, or any automated answer that cannot be posted, is put on the send (`asked`) and
  returns it to the Inbox; `chatter` is skipped.
- `bring-in.ts` moves a conversation to a group DM when a participant mentions someone (`moveSend` keeps the old
  thread as `moved_from`, forgets the proposal and approval marks, and counts nobody toward a limit), and `agree.ts`
  settles a conversation with several voices: the judge's `thread_answer` becomes a proposal line with the bot's own
  ✅ seeded, a recipient's ✅ is seen on one tick and confirmed on the next, and disagreement returns the card to
  the builder with no decision. Every line 10db posts about a send carries `tendb_send` metadata (`bot-lines.ts`),
  so a crash between a post and its write finds the line again instead of posting it twice.
- A question card routed to anyone but the builder parks its session at once (`onWaitStart` reads the card again),
  even with another wait open, so a stakeholder's words never reach a live `ask_human` call.
