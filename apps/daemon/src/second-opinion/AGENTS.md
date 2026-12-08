# apps/daemon/src/second-opinion

- A second opinion (spec `~/Agents/notes/10db/specs/2026-12-08-sessions-doc-to-work-and-second-opinion.md`, "M3: Second
  Opinion") asks another model, on an account the builder picks, to review a chat's work. Nothing leaves the Mac
  before the builder presses Ask: the agent's `draft_second_opinion` tool only fills a Draft.
- It is one `second_opinion` item in the asking chat's conversation (`store.ts`), body `SecondOpinionBody`, saved in
  place as it moves. `SecondOpinionId` (`sop_…`) is the item's own id (`ConversationItemId` reads `sop`), and the
  reviewer conversation's `ownerId` is the same value. No migration: both columns are free text.
- `service.ts` is the state machine: one Draft per chat; `fillDraft` fills only while `briefEdited` is false and
  never refills a Draft the builder cancelled unless they have typed since; `ask` and `again` refuse a missing or
  archived account, an account that runs no agent, a model it doesn't offer, an empty brief, and a chat that is
  archived or sealed. `runs.ts` is the port to the reviewer run.
- Boot recovery (`runs.ts` `recover`) fails each opinion a restart left Running and retires only that opinion's
  reviewer conversation, if one was made. A settled reviewer is not retired again: retirement lives in memory, but
  nothing can start it. `owner.ts` `build` calls `runs.begin` first, which throws while no live run holds the
  conversation; `conversation-services.ts` `ownerOf` refuses a second opinion conversation, so no message, Send now,
  stop or redo reaches it; and a restart writes only a Send now line. Only `runs.prepare` queues a reviewer, and it
  unretires first. Do not put a boot retire of every reviewer back.
- Archiving a chat deletes its context folders except a Running opinion's. `runs.ts` deletes that one after the
  run's reviewer is retired, and boot recovery sweeps the folders a restart left. Both go through
  `context-folder.ts` `dropContextIfOver`, which keeps the folder of a Running opinion or an unarchived chat.
- The reviewer sends `reply` as one string and can run two sentences together, so both writers store it through
  `reply-breaks.ts`. It parts run-on sentences and single-newline blocks in the prose the Markdown parser reports,
  never inside code, so a name written bare as `word.Word` is parted too. Read Markdown there with the parser, not
  with line patterns: indented, quoted and listed code all pass as prose to those.
- Every route is builder-only (`api/builder-only-settings.ts`) and refused to the skill's token. The default account
  of a new Draft is the first one whose harness differs from the chat's, else the chat's own; the effort is high and
  the launch snaps it to what the model offers.
- The reviewer (`owner.ts`) runs in a read-only lane sandbox with sandboxed, read-only Bash, whether or not
  Repository is ticked. Ticked, the sandbox roots at the chat's checkout. Unticked, it roots at the context folder,
  which is no repository: `prepare` gets `repository: false`, so no git dirs are read, and no `setup`, so the
  builder's skill folders aren't opened, and none of the project's stored rules, so no stored read path or host
  opens either. Its PreToolUse is `shape/` `judgeReviewerCall`: a Bash line the lanes' read-only list passes
  (`laneReadOnlyWords`) that reads no endless file runs as a settled allow, and every other ask is refused, naming
  what runs. The hook refuses a write, a delete and the network. Behind it the kernel denies every write to the
  sandbox's root on both providers; ticked, it still lets a command reach the hosts the project has stored. On
  Codex the same sandbox becomes the lane permissions (the root maps to `read`, also under the data dir), and the
  context folder opens as Plan's files do.
- Every ask's message carries the whole opening (`runs.ts` `firstMessage`: the folder, the lens, how to finish), Ask
  Again's too. The engine can start a fresh session after the message is stored (a failed resume, another account),
  and that session gets the stored message and no digest.
- `finish_second_opinion` runs inside the reviewer's turn, and only that turn's result carries its tokens and cost,
  so an answered run is retired at the turn's end (`conversation/wind-down.ts`), never from the call: a retire
  interrupts the turn and drops the result. Ask Again waits for that retirement. Cancel, the 15 minute limit and
  the wind-down's grace still stop a turn mid-way, and that turn's usage is lost.
- Once `return.ts` has saved an answer, nothing after it may throw out of `finish_second_opinion`: the reviewer's
  call would read as failed beside a Done card. So the weigh message is cut to one chat message
  (`TASK_MESSAGE_MAX_CHARS`; the card keeps the whole answer), and a turn that can't be queued is only logged.
