# apps/daemon/src/watcher

- The watcher flags a write to a sensitive path (`watcher/strays.ts`: agent and tool config, `.env` and `.env.*` files but templates (`isEnvSecretName` in `strays.ts` over `isEnvTemplateName` in `guard/paths.ts`, the sandbox's list: a name ending `.example`, `.sample`, `.template` or `.dist`, so `.env.example.local` stays sensitive; decision `2026-12-03-an-env-template-raises-no-stray-card.md`), and the hooks, `info/` rules and config of every git directory in the checkout, a submodule's under `.git/modules/` and a linked worktree's under `.git/worktrees/` included, at any depth: `gitDirPart` in `git-dir-part.ts`; compared in NFC and lowercase on every platform, so `.git/HOOKS/pre-commit` cards; a `.sample` directly in a `hooks/` directory does not; decision `2026-11-30-nested-git-dirs-and-case-variants-are-sensitive.md`) even when git ignores it, and even inside a claim that covers it. An ignored sensitive file is carded whatever the claims say, and its card carries the shared stray title ("A file changed that no task was working on") even when the lane holding its folder wrote it. In any checkout, a write that leaves a sensitive file as committed (a checkout, merge or touch rewriting the same bytes) raises no card (`committedFile` in `watcher.ts`): git reports the file unchanged, and HEAD's mode and blob are either an incoming base's (a batch's copy only: `refs/remotes/origin/<base>`, the batch's recorded `baseSha`, or where HEAD last met that branch, so a base that moved on after a merge doesn't card) or what every task working there found at its start (the run's `baseHead`; a running run with none recorded keeps the card). A directory is quiet when it holds files, git reports nothing under it and every file in it is quiet. "HEAD holds it and the checkout matches" is not enough: a lane's own `mcp__10db__commit` of `.mcp.json` before its watcher batch runs looks the same, so it still cards, saying a task committed it; a guardrail card then diffs from that run's start and offers Keep only, since restoring HEAD would write the same bytes. An edit or deletion, and an ignored or untracked file (`.env`, `.git/config`), still card. A lane can run before it holds the claim its work needs (a task with no areas, such as one filed from an accepted proposal, launches holding nothing and takes a claim through `request_claim`), so when a claim is granted (`ClaimAcquired` on the bus) the watcher resolves each open stray-write card that names the lane granted it (as its workstream or a candidate), in that lane's checkout, whose path a claim the lane now holds covers. A claim granted to any other lane, including one the scheduler grants as it launches the next lane in the same copy, resolves nothing, and sensitive paths stay open. Claude Code's own bookkeeping is not sensitive (`git/claude-code-bookkeeping.ts`): only `.claude/.cc-writes` as a real directory (a link or file there is still flagged), its atomic-write staging directory, which it creates at every session start and never reads as config, so it is dropped while git ignores it and judged against the claims when git reports it. `.claude/scheduled_tasks.lock`, the session's own lock for scheduled tasks, raises no card at all (a symbolic or hard link, or a directory, there is still flagged): the watcher drops it at a batch and at a step's end. Every write dropped because it is on the list is logged as "ignored a Claude Code bookkeeping write" with the entry's `writtenBy`, so the daemon log shows what the list hides. The list applies in every `.claude/` folder of a lane's copy, not only the top-level one (a command run in `.claude/hooks` leaves `.claude/hooks/.claude/.cc-writes`): an entry matches as the whole tail of a path, so `x/.cc-writes` and `.cc-writesx` stay flagged, and a real file beside it (`.claude/hooks/.claude/settings.json`) still cards. The commit tool never stages such a file or a path inside such a directory (`stage` in `git/git.ts` puts them back as the tip has them, and `onBookkeepingDropped` logs "left a Claude Code bookkeeping file out of a commit"). A file a new Claude Code release starts writing is not on the list, so it raises a "A file changed that no task was working on" card until it is added. The list is `CLAUDE_CODE_BOOKKEEPING`, each entry naming the Claude Code behaviour that writes it. A path joins it only if Claude Code writes it unasked and never reads it back as config or instructions; settings, hooks, agents and skills under `.claude/` stay flagged. A write the builder allowed through the lane's Allow Edit card raises no stray-write card (`watcher/allowed-writes.ts`, decision `2026-11-02-a-write-its-permission-card-allowed-raises-no-stray-card.md`): the broker names the file in the card's `detail.path`; an `allow_once` card excuses the next flagged write to that file in the lane's checkout and is then used up, and the write it excused stays excused for that lane only, until its run ends (it survives a restart), and only while the file holds that exact content (mtime, size and sha256) or, for a deletion, stays gone with nothing added to or removed from its directory since (decision `2026-11-02-an-excused-write-stays-with-its-lane-its-run-and-its-content.md`); a file is read to stamp it only when a card or excused write names it; a stored edit rule for the file excuses every write, a step end excuses any file a card allowed the workstream, and a denied card, another lane's or another copy's card, or a write no card allowed still cards.
- **10db's own removal of a copy is not read as writes** (`Watcher.removing`, which `Git`'s `onRemoving` calls): the
  writes made before it are judged, then the copy is unwatched, and neither `sync` nor `stepEnd` reads it until the
  removal ends. A removal that fails watches it again.
- **A write outside every claim is a card only for a guardrail path** (`isGuardrailPath` in `strays.ts`: the sensitive
  paths above, any `AGENTS.md` or `CLAUDE.md`, `.github/workflows` and `.github/rulesets`, and lefthook's config).
  Any other path asks nothing, since a commit or a claim over it settles it, so `raise` posts an Activity notice for
  it (`noteQuietStrays`, key `stray-write:<scope>:<path>`, or `…:bulk` for several), once per path and checkout for
  as long as the daemon runs, after the same wait (`strayWaitMs`) and naming the lanes working or the failed run
  that left it. A guardrail path is carded at once, never waits, and `resolveSettledStrays` leaves its card open until
  the builder answers, unless its checkout is gone or its file is back to what is committed (it still closes an older
  card of an ordinary path once nothing is left to do). `resolveReturned`, run by each batch and by
  `resolveSettledStrays`, closes a single guardrail or sensitive stray-write card once its file is quiet by the test
  above, except while the file holds the content the card is stamped with; a path HEAD doesn't hold (`.git/hooks`,
  `.env`) never closes this way. The list is
  for now the paths the spec `2026-11-27-what-reaches-the-builder-design.md` §1 point 3 names that a project holds
  in its own checkout; the full list is a later stage.
- **A stray write onto a path of the guardrail list is a card with its diff** (`guardrailOf`, `guardrails/paths.ts`): a
  single stamped file, outside a bulk card, gets "A task changed your `<label>`. Keep the change?" (marked `CardType.GuardrailStray`; cards raised as "A task edited your …" or "A lane edited your …" still match by their old title) (`inbox/guardrail-card.ts`) in place of
  "A file changed that no task was working on". Neither title names the file: the source line and the body do, and the card's brief names its last two parts when that fits a sentence (`inbox/stray-words.ts`). The body and fold key are today's; `detail.guardrailDiff` (`GUARDRAIL_DIFF_DETAIL`,
  `GuardrailDiffDetail` in contracts) holds the file's diff against `HEAD` (`inbox/guardrail-diff.ts`), or its whole
  text as new when git does not hold it, cut at `GUARDRAIL_DIFF_MAX_LINES` lines with `cut` saying so, or a reason
  when it is not text. `raise` is async for it: the diff is read before the cards are flagged. The options are Keep
  (trusts the stamped content, as Keep It does: `applyTrustChoice`) and Revert (`inbox/guardrail-revert.ts`, a job
  after the answer commits). Revert stamps the file again and does nothing but raise the card afresh when it changed;
  a tracked file is restored from `HEAD` through `Git.restoreFiles`; an untracked one is copied by `keepCopy`
  (`kept-copy.ts`: `<home>/.10db/kept/<projectId>/<UTC stamp>-<sha12>/<rel>`, folders 0700, file 0600), the copy is read
  back and compared byte for byte, and only then is the file removed. The answer's note names what was done and the
  kept path; a failure leaves the file and brings the card back with the reason. The open card also closes by itself once
  the file is back to what is committed (`resolveReturned`, above). A path the list lacks (`AGENTS.md`,
  `CLAUDE.md`, `.env`, `.git/config`, `.git/info`), a bulk card and a file with no stamp keep the Trust card above.
- **A run that paused on a claim, hazard or lane wait keeps its uncommitted edits as its own.** A pause sends the run
  back to the queue holding no claims, so a batch would read its files as outside every claim.
  `withoutPausedWrites` (`findWrittenDuring` in `strays.ts`) drops a stray whose last write (its mtime) falls within a
  session of a run in the checkout that is not running now (`listSessions`: its start to its end), whatever claims
  it held then. A write between or after the sessions (the builder's, or a session outside 10db) is still a stray, and
  so is a deleted file, which has no write time to judge. A running lane is judged as before: its write outside its
  claims is carded. The same filter runs in `stepEnd`, where another lane's end of step would otherwise read the paused
  run's files as strays; the ending lane itself still runs (the runner parks it afterwards), so its own sessions are
  skipped. Sensitive paths are not excused this way.
- A stray names the run that left it (`watcher/left-by.ts`). A path is left by a failed run when the run is still
  its open task's current run (Retry can pick it up), in the same checkout, named the path as it failed (its failure
  reason, its last handoff's progress, code state or continuity, or a skipped call's summary; relative to the
  checkout or in full, as a whole path), and the file was last written no later than the run's row last changed.
  Such a path gets a card of its own that targets that run, lists it first in `candidates` ahead of the lanes running
  when the write was seen (so `couldBeOwned` still sees them) and says "Left by the failed run of …". The handoff's
  objective is not read: it names the files the run was asked to touch, not the ones it left. A raise of more than
  `LEFT_BY_MAX_PATHS` paths matches none. Any other stray names the lanes running when the write was seen.
- Writes in the checkout a pass works in (its copy) are classified by `passAreasOf`, not `project.areas`
  (`forCheckout` in `watcher.ts`), so a pass of one's writes are claimed by its whole-project page and raise no
  stray-write cards. A write outside every claim, such as a hazard file with no claim, is still carded. Any other
  root keeps `project.areas`.
- **Git's own upkeep is not a stray** (`git/git-housekeeping.ts`, decision
  `2026-11-30-git-housekeeping-is-not-a-stray-write.md`): `isSensitivePath` carves `isGitHousekeeping` paths out of the
  git directory test only (`.git/info/refs`, packed-refs, pack files, logs, index, FETCH_HEAD, ORIG_HEAD), so `.env*`
  still applies and `hooks`, `config` and the rest of `info/` still card. In a submodule's or linked worktree's git
  directory only `info/refs`, `objects/info/packs` and `objects/info/commit-graph` are carved out
  (`nestedGitHousekeepingAt`), so a submodule's `git gc` raises nothing; both carve-outs are exact and case-sensitive, so
  `.git/INFO/refs` cards. A single stray card is titled "A file changed
  that no task was working on: <path>" and its body (`stray-describe.ts`) says what the file is for, what probably wrote it,
  when, and the risk; Dismiss is recommended, except on `.git/config` and `.git/info`, where both answers leave the file
  in place and the real remedy is to undo it. Trust This Version is dropped for a path seen with three different
  versions within ten minutes (`keepsChanging`: two changes); Keep/Revert and Keep It cards are not judged by it. A
  `file` entry that is not a regular file with no other name (a link, a directory, a second name) is judged as sensitive
  (`isPlainHousekeepingFile`, `notHousekeeping` in `watcher.ts`); a dropped write is logged at debug as "ignored git
  housekeeping".
- **A write inside another task's claim is judged by who was running when it was written**
  (decision `2026-12-01-a-foreign-claim-write-is-judged-against-the-lanes-running-when-it-was-written.md`). `enqueue`
  records, per checkout and path, the lanes in `LANE_STATES` then (`writers`; read once per checkout and read again
  after `sync`, so an fs event costs no query). A batch takes that record with `pending`. `findForeignClaimWrites`
  cards a path only when no covering holder is among its writers, and the card names those writers, not the lanes
  running when the batch is read. A path with no record (`recheckStrays` re-adds without `enqueue`) is judged by the
  holders running now. A path whose bytes and mode equal what any active lane holds at its branch tip,
  where the tip's blob differs from the one at the lane's merge base with its base branch (`withoutCommitted`), is
  that lane's committed work and is never foreign, whichever claim covers it; a sensitive path
  is not excused this way, and a git error cards everything. Claims are exclusive by name only, while a file can
  match the globs of several areas, so two lanes' claims can both cover one file: a file written under one lane's
  claim is covered by the other's once the writer stops running. Each card is logged at info ("write inside another
  task's claim") with the covering claims' `createdAt`, the file's modification time and the writers.
  The card is the builder's only on a sensitive or guardrail path (`decisions/2026-12-02-a-foreign-claim-write-is-a-notice-off-guardrail-paths.md`):
  any other path is an Activity notice (`noteQuietForeign`, `foreign-claim-write:<scope>:<path>` or `:bulk`, told
  once per path and checkout, rule `StrayWrite`), unless the builder set that rule to ask. `daemon/notice-sweep.ts`
  closes the single cards of that kind that were open at start.
- **Strays in `.git`** stay sensitive but are narrowed, never muted.
  - **Trust This Version.** A single stray-write card (and a single foreign-claim card, where it reads Keep It)
    carries `sha256`, `root` and `foldKey` in its detail, stamped when the watcher raises it (`flagStamped`), with
    options Trust This Version and Dismiss. A repeat write whose content differs withdraws the open card and raises a new one (not a refresh in
    place, which spec §7.2 names), so an answer to the old card is a `ConflictError` and can never trust bytes the
    builder did not see; the body shows the first 12 hex of the stamp. The same content stays a silent no-op. A file
    that can no longer be stamped replaces a stamped card with an unstamped one. Answering restamps the file in the answer's own
    transaction (`applyTrustChoice`, `inbox/trusted-writes.ts`): a match stores `{ path, sha256, trustedAt }` in the
    app setting `trusted_writes.<projectId>` (zod-parsed on read, newest 500 kept), and a mismatch trusts nothing,
    closes the old card and raises a fresh one with the new stamp (its body no longer names the old version's
    config keys). A file that is still there but can't be stamped (a link, over 32 MiB) comes back as a card with
    no trust option, never closed silently. Files are read through `readSmallFile` (non-blocking, O_NOFOLLOW,
    kind and size from the open descriptor), so a FIFO or link swapped in can't hang the daemon or be followed.
    Trust suppressing a card for a sensitive path is logged at debug. A write that leaves a trusted path holding
    exactly a trusted sha256 raises no card (`withoutTrusted`). Bulk cards, a directory, a link, a deleted file and a
    file over 32 MiB have no stamp and no trust option. There is no Show the Diff: the app has no way to open a
    file's diff from a card.
  - **Checksum.** `.git/info/lefthook.checksum` is excused only at that exact path with content matching
    `^[0-9a-f]{32} \d+\s*$` (`isLefthookChecksum`); any other file in `.git/info` stays sensitive.
  - **Config.** The watcher keeps each config file's text as the builder last decided it (`baseline`) per checkout
    (`.git/config` is read when the checkout starts being watched). A write is diffed key by key with
    `git config --file <copy> --list` through the git wrapper (`Git.configText`) and `changedConfigKeys`, against
    that baseline, which does not advance while a card for the path is open: a second write refreshes the card
    and it still names the first write's keys. The card's stamp is the sha256 of the exact text diffed (one read).
    A config with no baseline (it appeared later, or could not be read at the start) is diffed against an empty
    one, so every non-bookkeeping key is named. A config that is a link, a FIFO, a directory or over 4 MiB raises a
    card saying it could not be read, with no trust option. Only git's own bookkeeping is excused: a branch's
    `merge`, a branch's `remote` when its value names a remote the config defines (a URL or path is carded), and
    `worktree.guessremote`. Every other key, `extensions.worktreeconfig` and the rest of `branch.<name>.*`
    included, raises a card whose body lists the changed keys, lowercase as git prints them. Every other git
    directory's `config` and `config.worktree` (`.git/config.worktree`, `.git/worktrees/<name>/config`,
    `.git/modules/<name>/config`, and a case variant of `.git/config`) is sensitive and diffed the same way against
    an empty start (`isConfigFile`).
- **A stray to an ordinary path waits** (`dueStrays`, `strayWaitMs`, 3 minutes unless given): the real-time batch
  holds a write outside every claim to a path that can't change what runs, with the lanes its card would name, and
  one timer per checkout (`recheckStrays`) reads every held path again when the first is due, then is set afresh for
  what still waits, so a batch that fails, or a clock behind its timer, never leaves a path waiting with no timer. It is carded then only if git still reports it, it is still outside every
  claim and allowed by no card, and one of those lanes (or, with none, any of the project's workstreams) could still
  own it, as `couldBeOwned` would judge its card. The step end cards whatever still waits, since it reads every change
  in the checkout. A sensitive path, and a path whose card is already open, card at once. Most watcher tests pass
  `strayWaitMs: 0`, since they test what a write cards, not when.
- **The watcher reads runs as places, not DTOs**: `listWorkstreamPlaces` (id, task status, state, batch, worktree,
  repo path), `listRetryableFailedRuns`, `activeClaimsOf` and `listLanePermissionRules` each answer for every run in
  one query, so a file batch and a run event make the same number of queries however many runs there are. It does
  not call `listWorkstreams`, whose DTO costs several queries per list, or read claims or rules one run at a time.
- A pass's writes are read in the checkout the pass works in (`isPassCheckout`): its batch's copy once it has one, else Your folder. `forCheckout` and `passLanes` give the pass's areas and lanes only there, so a Board lane in Your folder is judged as any lane while a pass works in a copy.
- **A stall of the system's file events is noticed by a probe file** (`file-event-probe.ts`, `probeDir` of `createWatcher`; decision `2026-12-03-a-probe-file-notices-when-file-events-stall.md`). While any checkout is watched, a file in the daemon's own `file-event-probe` folder is written every 30 s and watched; two writes in a row unheard for 15 s are a stall, ten minutes of them raise a status card per project with a watched checkout (`event-stall-card.ts`, "Your Mac has stopped telling 10db about file changes"), and the first event after a stall closes any card and re-queues the files git reports changed since the last event heard (`catchUpAfterStall`), so a write made meanwhile is flagged late, not lost. Nothing is written in a checkout, and with nothing watched nothing is probed. `startDaemon` gives `probeDir` only with `DaemonOptions.monitors`, so a daemon from source probes nothing; the watch itself stays on.
- `allowed-writes.ts`'s `EDIT_TOOLS` holds Claude Code's tool names, which is also what a permission card names for a Codex edit (`apply_patch` reaches the broker as one `Edit` per hunk). A new harness maps its edits to these names or adds its own.
