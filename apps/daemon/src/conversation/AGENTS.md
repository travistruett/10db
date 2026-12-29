# apps/daemon/src/conversation

- `conversation/` (sessions spec §6.1) is what every conversation shares, whoever owns it (a chat, a Plan or a task's
  thread): the picture limits of each account (`picture-limits.ts`), the image budget a live session holds
  (`inline-budget.ts`, `picture-budget.ts`, `block-pictures.ts`), the checks a dropped file or pasted picture must
  pass (`file-check.ts`, `image-check.ts`, `pictures.ts`, which also keeps a picture under its hash), the delivery
  rules a builder message reaches a session by (`delivery-rules.ts`: the uuid it goes under, what an interrupt
  pushes again) and the library that applies them to one session over any conversation (`delivery.ts`, which
  `runner/lane-messages.ts` builds over the task's thread with the thread's words), and the builder-message intake
  (`intake.ts`: limits, pictures on disk first, the rows in one write). The read-back ask after a restart is
  `readBackAsk` (`delivery-rules.ts`), which the engine's restart and the runner's read-back
  (`runner/read-back.ts`) both use. `item-recorder.ts` turns one session's item events into live
  frames and stored items, capped by `full-output.ts`; a turn's end finishes what streamed and answers the
  turn's last reply, and what an early end streamed is stored partial under the turn (`partial.ts`),
  for the engine's sessions and a page's alike; `live-registry.ts` serves what a task conversation's
  runner-owned session streams now. A task's side (sessions spec §6.1): `task-thread.ts` takes the
  builder's message (`POST /tasks/:taskId/thread` and `POST /conversations/:id/messages` or `/redo` for
  the task's conversation, a multipart form of a `text` part, a `mention` part per `@` file, kept on the
  message, and a `picture` part per picture; up to 10 pictures and 40 MB together, each at most Plan's
  20 MB), refused (409) while the page's pass is not
  open or the page is being taken out, and hands it to the runner, injected; a picture is a PNG, JPEG
  or WebP by its name's extension (a name of at most 255 characters) and its bytes must agree, kept at
  `<data dir>/tasks/<task id>/files/<sha256>.<ext>` (`task-files.ts`), mode 0600, written under a
  temporary name and renamed, its row written with the message; a write that fails removes the
  pictures that call wrote, never one an earlier message holds. `GET /conversations/:id/files/:fileId`
  serves a picture sent with one of the conversation's messages, and 404 for any other file or one whose
  bytes are gone (`readConversationPicture`). What a file dropped into a plan is comes from its bytes
  (`file-kind.ts` `classifyBytes`: PNG, JPEG, WebP or PDF by magic number, a ZIP holding `word/document.xml` a docx and
  one holding `ppt/slides/` a pptx, else text when the bytes are UTF-8 with no NUL; anything else is refused), never
  from its name or declared type; the row's `mediaType` is what the budgets and the intake line read (`isImageFile`).
  `office-text.ts` turns a docx or pptx into Markdown (`fflate`; refuses a document with no text) and `pdf-extract.ts` reads
  a PDF's text (`unpdf`, cut at 2 MB while reading); both run only inside `extract-worker.ts`, a worker thread that
  `extraction.ts` terminates at a 30 s deadline (they run synchronously for as long as a crafted file asks). The worker
  imports by `.ts` extension and nothing from `@10db/*`, so Node loads it as it is; the build bundles it as
  `extract-worker.mjs` beside `daemon.mjs`. `pdf-text.ts` keeps the text in `text/<stored>.txt` under the files folder.
  `unpdf` is bundled; do not make it external. `lane-text.ts` is how the thread reads to a lane session:
  `builderMessageText` (a message under its id, each picture attached or named by its stored path) and
  `buildThreadDigest` (the brief, then the builder's messages and the agent's replies before the
  message a fresh session acts on, from the latest handoff on). It holds the explore engine (sessions spec
  §6.3–§6.8, decision `decisions/2026-11-13-one-explore-engine-runs-sessions-and-plan.md`): `explore-state.ts` is
  §6.7's table as a pure reducer; `explore-engine.ts` keeps one runtime per conversation and applies the effects one
  at a time on its chain; `explore-session.ts` turns one open handle's events into the engine's events and, through the item
  recorder, live frames (`live-buffers.ts`, sent on `events/live-frames.ts`, never stored) and stored
  items; `explore-recovery.ts` is what a start does for each conversation before the restart row;
  `explore-hooks.ts` is what an owner gives it. It imports none of `pass`, `pictures`, `mcp`, `screens`, `thread`,
  `shape` or `runner`.

- A request holds a limited number of pictures as well as bytes (`PictureLimits.maxPictures`, from the launch ID by
  `maxPicturesFor`): 600, or 100 for a Claude model under a 1M context window. The API caps images and PDF pages
  apart; 10db holds the two together to that one number, since a PDF reaches a Shape session only by a paged Read.
  `picturesCarried` counts a plan's live session: its pictures, screens and Read pages. A model that is not
  Claude's, or an ID that names no model (an inference profile ARN), gets 600; Codex's byte budget runs out first.
  A plan's message pictures, files, `see_screen` and `Read` are held to the count, and a resume that would resend
  more starts fresh from the digest; the builder or the agent is told why. A model pick that changes the count
  closes the warm session, which keeps the count of the model it opened on. A chat with no plan holds only its
  message pictures to it, and no budget counts an image another tool's result returns.
- A task's files directory is one content-addressed store: a pasted picture and an attached file
  (`attachments/AGENTS.md`) are both `<sha256><ext>` there, written to a `.part` and placed by `settleKept`
  (`kept-file.ts`), which renames it in or removes it when the hash is kept already. `receiveToPart`
  (`kept-stream.ts`) writes a request body to a `.part` while hashing and counting it, stops past its limit and
  leaves no part on any failure.
- A session's `background_tasks` report is kept by `openSession` in memory (never stored): `ExploreEngine.view` reads it from the open session, so it is empty with no session, and each report emits a `conversation.state` event with `backgroundTasks: true` for the screen to read the view again.
- An interrupt ends a Claude Code turn's subagents, and they report nothing: the CLI spares them only for a client that declares `perTaskStopAffordance`, which 10db does not: the builder's Stop of one subagent is its own route over `stopTask`, and an interrupt still ends them all (read from the SDK's typings, not run live; the fake session's `interrupt` empties its list to match). So a stop 10db makes for a reason of its own is `stopOwn`, which names what it ended in the thread and to the owner (`onBackgroundStopped`), and a caller that can wait asks `subagentsPending` or `awaitAgents` first. `subagentsPending` stays true after the last subagent finishes until a turn ends: the turn that reads its report is one the session begins itself (the next note).
- Claude Code begins turns of its own, on a notice that background work ended. A `started` from an idle session is one:
  the state moves to `running` with no starter, after `turnWoke` lets the owner take what a turn needs. Its result
  carries `own` when it took no message. A session resumed with unfinished work runs such a turn, often empty, ahead of
  the message it was started with, so an `own` result never ends a turn that still has starters.
- No event moves a conversation to `sealed`: only a stored row is in it. A message body may carry `purpose: 'brief'`
  (the brief request, which digests skip), and a notice may carry `handedTo` (the task the chat became).
- `openTerminal`, `handBack` and `terminalFailed` move a conversation to and from `taken_over` (the reducer's rows, `explore-state.ts`); a message sent while taken over is stored held, with `holdStarts` keeping its turn from starting until Hand Back parks it on the folder (`releaseStarts` if Hand Back fails).
- A hand-off note (`explore-handoff.ts`) is the reply to an ordinary turn, never a side channel, so every account kind
  writes it the same way. Nothing joins that turn: a message sent while the note is written waits for the fresh
  session. An owner with `handoff` never has a session left behind without being asked for its note; a session that
  didn't hold the conversation is never asked.
- A Linear reporter's conversation (`ConversationOwnerKind.Reporter`) and a Plan reviewer's (`ConversationOwnerKind.Reviewer`, `shape/AGENTS.md`), each registered like a chat's owner, are 10db's own errands: `busy()` and the warm cap leave them out (one predicate for both), so an update drain never waits on them and they never evict a builder's chat.
- A conversation runs on the pair `accountOf` gives now. A session records its pair (`Session.pair`): a builder message to a warm session, a next turn (`NextTurn`) and the replay after a Stop compare it first, and on another pair the handle is stopped, the queued messages kept, and a fresh session starts from the digest. A start resumes the thread only when the session row that ran it (`getSessionOfConversationThread`) is on the same account and harness. What a start goes on from (its own thread, a copy of another conversation's, the digest, nothing) is one rule table, `start-from.ts`.
