# apps/daemon/src/folder-hold

Who holds a project's checkout, Your folder (sessions spec §7.3). Every call is synchronous, so a take and a
lane's start can't interleave.

- `exclusion.ts` is the holder table as a pure function (`exclusion(holder, asker)`) with `holderWords`, the sentence
  part that names a holder in a notice, a refusal or a warning. A lane or a pass never excludes 10db's own git
  work here: its callers keep today's checks (`lanesInProjectCheckout`), so a shared batch's own
  row never blocks its cut or its switch back.
- `hold.ts` reads a lane (`folderLanes`) and a taken-over chat from rows, and keeps a
  chat's turn and 10db's git work in progress in memory. A restart keeps the rows and drops the memory.
  `takeTurn` shares with other chats and takeovers and returns the limits a closed pass puts on the folder git tools;
  `reserveGit` is what 10db's own git work takes before it moves HEAD.
- Every change of the memory entries emits `FolderHoldChanged` for the project.
- `reserveGitWhenFree` is a handover: the wake (`flushFree`) reserves the git token for the oldest waiting entry
  that nothing keeps out and resolves with it, so no take or start runs between the wake and the reservation. Every
  wait takes its delivery job's signal. A token handed over in the same tick as an abort is released before the
  call rejects, so an abort leaves no git holder. A caller wraps everything it does after the await, its re-checks
  included, in `try { … } finally { releaseGit(token) }`, so a throw never leaves an unowned `git_work` entry.
- `takeOver(projectId, chatId, enter)` is a chat's move to the builder's terminal: it checks `blockers` for a
  `Takeover` asker, runs `enter` (which writes `taken_over`) in the same synchronous call, then announces the
  change; a throw from `enter` takes and announces nothing. `handBack(projectId, chatId, leave)` runs `leave`,
  announces, and serves waiters, so 10db's git work that waited for the takeover is handed the folder (the wake's
  reservation) before the chat's held message, which `chat/service.ts` parks as a waiter. `takenOverChats` skips
  archived chats, so an archived chat never holds.
- A session on a branch with a worktree holds nothing in the builder's checkout: its terminal and its turns take no hold. Only a reading, choosing or Here session, or a branch with no worktree on disk, does (`takeover/service.ts` `holdsCheckout`).

## Put-back of saved work at a run's start (code in `delivery/`)

- `kept-work-start.ts`: A run of a task with saved Workbench work (`kept-work-start.ts`, call 33) has the work back before its session begins, never before it holds its lane and claims: `putBackAtStart` (the runner's `putBackSaved`) awaits one put-back through `DeliveryContext.putBack` (`putBackKeptWork`) in the batch's cut queue, in Your folder under `reserveGitWhenFree`. It writes nothing for a run not Starting, of a batch not open, held by a pass, or with nothing saved. In Your folder only the files its claims own go back (`PutBackHolding`, `holdsOwner`); the others stay saved and the thread names each with its owning claim. The scheduler's `createKeptWorkGate` says no only while a park of the task is moving files. The saved work's ref goes once a batch holding its finished run ships or lands, or a run with no batch is done (`subscribeKeptWorkLanding`).
