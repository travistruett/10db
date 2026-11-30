# Task 4: the runner runs the band

Read the index's Brief and Global Constraints first. Size: Core (handoffs, resume, the workstream state machine).
After tasks 2 and 3. About 250 lines in `runner.ts` and the workstream store, plus two tests.

**Files.**

- `apps/daemon/src/runner/runner.ts`: `SessionState`, `case 'context'`, `case 'tool_call'`, the turn-end chain,
  `requestHandoff`, the `live.register` call, and the session start that inherits from a resumed session.
- `packages/db/src/store/workstreams.ts`: the arm written at insert.
- `apps/daemon/src/briefing/prompts.ts`: `bandSoftNudge`, `bandFirmNudge`.
- `apps/daemon/src/runner/runner.test.ts`: two new tests.
- `apps/daemon/src/runner/AGENTS.md`: how a session picks the band or the percent path, and what resume rebuilds.

**Interfaces it calls** (quoted from the index): `bandLines`, `bandLine`, `bandStep`, `restoredBand`, `BandState`,
`BandAction`, `CheckpointKind`, `KeepAnswer`, `learnsBand`, `BAND_ARMS`, `HandoffArm`, `BAND_MIN_WINDOW_TOKENS`,
`LiveSession.checkpoint`, `LiveSession.keepContext`, `setKeepReason`.

```ts
/** The edit soft nudge at a checkpoint past the soft line; spec §4.2. */
export function bandSoftNudge(lines: BandLines): string;
/** Names keep_context and the session's own firm and stop lines; spec §4.2. */
export function bandFirmNudge(lines: BandLines): string;
```

**What to build.**

1. **The arm at insert.** `workstreams.ts:501` writes `HandoffArm.Control` when `learnsBand(project)`, else
   `percentPairArm(...)` as today. A retry or continuation keeps its workstream's arm, since it is the same row.
   Workstreams open before this build keep `percent:30/40` and stay on the percent path.
2. **Choosing the path.** `SessionState` gains `band: { lines: BandLines; state: BandState } | null`. It is null
   until the session's first reading. At that reading the session takes the band only when all four hold:
   - the workstream's arm is a `BandArmName`;
   - `learnsBand(project)` still holds, since the builder may have tuned the pair since insert;
   - `reading.maxTokens >= BAND_MIN_WINDOW_TOKENS`;
   - the task is not a Workbench pass.

   Then `lines = bandLines(BAND_ARMS[arm], baselineTokens)`, where `baselineTokens` is the briefing baseline in
   tokens (`briefingBaselinePct / 100 * maxTokens`, by today's inheritance and first-reading rule).

   Otherwise `band` stays null, every percent-path line runs as today, and the arm is patched to
   `HandoffArm.Percent`, as slice 1 already does for a small window.
3. **Performing an action.** One local function takes a `BandStep`, stores `next`, and acts:
   - `soft_nudge`: `requestHandoff('context', …)`, with `bandSoftNudge(lines)` in place of today's edit text. A
     read-only step sends today's read-only text, though one only reaches Asked through a plan checkpoint. The
     workstream moves RUNNING to HANDING_OFF.
   - `firm_nudge`: if no handoff is requested yet, set `handoffRequested` and `handoffCause = 'context'`, and move
     to HANDING_OFF as `requestHandoff` does, without its soft text. Then send `bandFirmNudge(lines)` and set
     `firmSent`.
   - `stop_nudge`: ensure HANDING_OFF and `handoffRequested` as above, send `HANDOFF_FIRM_NUDGE`, set `firmSent`.
   - `keep`: in one `state.write`, call `setKeepReason` and move HANDING_OFF to RUNNING with the fence (the
     `onWaitEnd` pattern). Then set `handoffRequested = false` and `firmSent = false`, so a later account handoff still gets its firm
     nudge; the stop nudge doesn't read `firmSent`.
   - `refuse_keep` and `none`: nothing.
4. **Events.** All of them only while `band` is set and `handoffCause` is not `account`.
   - **A reading** calls `bandStep(state, { kind: 'reading', line: bandLine(lines, totalTokens) })` in place of
     today's `handoffAt` and `nudgePct` comparisons.
   - **A checkpoint** comes from `live.register`'s `checkpoint(kind)`:
     - a `commit` counts only when `claimedChanges(row)` is empty (the runner's bound helper, `runner.ts:5474`; it
       already drops secret files, task-start dirt and lane-tip matches);
     - a `plan` counts as is;
     - either then feeds `{ kind: 'checkpoint' }`;
     - a git read that fails logs, and feeds nothing.
   - **`write_handoff`** is heard at its `tool_call` event (an Mcp call on `TENDB_MCP_SERVER`, tool
     `write_handoff`, first sight) and feeds `{ kind: 'write_handoff' }`.
   - **`requestHandoff('account', …)`** feeds `{ kind: 'account' }`.
   - **`keepContext(reason)`** runs `bandStep(state, { kind: 'keep', keptBefore })`, where `keptBefore` is whether
     this session's row holds a keep reason. It answers:
     - `{ kept: true, message: '10db: go on. You will hand off by <stop>k.' }` on `keep`;
     - on `refuse_keep`, either task 1's refusal (not in Firm) or `'10db: this conversation has already kept its
       context once; call write_handoff.'`.

     With `band` null, it returns task 1's refusal. `checkpoint` with `band` null does nothing.
   - **The turn-end chain** (`runner.ts:5197-5252`) is one `else if` ladder. While `band` is set and the cause is
     not `account`, the `handoffRequested && !firmSent` rung computes `bandStep(state, { kind: 'turn_end' })`. It
     is taken only when that step's action is `firm_nudge`, which it performs. Otherwise it falls through to the
     next rung, so the background hold, `RESULT_NUDGE` and `step_done` run as today.
   - **An account-cause handoff** on a band session runs today's two branches untouched: the reading's `nudgePct`
     firm and the turn-end firm, both in the account's words.
5. **A handoff written in Kept.** The live `handoffCause` callback returns `'context'` in Kept, so the handoff row
   is tagged with the context cause. Whether it stands is still today's unasked rule (`runner.ts:5151`:
   `handoffRequested` is false after a keep). That rule starts a fresh session when the note names work left or the
   tree is dirty, and ends the step when nothing is left, which is right for a lane that chose to stop early.
6. **Builder messages, pause, stop, past the window.** Unchanged. A nudge that is due waits for the turn after a
   builder's message, as today's do. Pause and stop drop the in-memory state. Compaction keeps its deviation.
7. **Resume.** A session that resumes another copies the predecessor's `keep_reason` onto its own row at start, as
   `briefingBaselinePct` is inherited. At its first reading on the band it takes
   `restoredBand(line, keepReason !== null)` and performs the action. A resumed Asked session comes back as Banded
   and is asked again at its next checkpoint. `started`'s HANDING_OFF → RUNNING move stays.
8. **Texts.**
   - `bandSoftNudge`: "10db: your context is past <soft>k and you have reached a checkpoint. Call write_handoff now and
     end your turn; a fresh session carries on."
   - `bandFirmNudge`: "10db: your context is past <firm>k. Call write_handoff now and end your turn. If what you hold
     is worth more than a fresh start (a debugging thread, a half-built model of the code), you may instead call
     keep_context once with why; you will still hand off by <stop>k."

   The numbers come from the session's lines.

**State-table rows:** spec §4.3's workstream-state paragraph and its rows for the account cause, a builder message,
pause or stop, a restart and past the window.

**Tests.**

1. `runner.test.ts`: one test through `createTestEngine` on a 30/40 project, with fake readings at
   `maxTokens: 1_000_000`. The script:
   1. reads 310k: no nudge, and the workstream stays RUNNING;
   2. edits two files in the task's claimed area and commits one: no nudge;
   3. commits the other: the soft nudge is awaited, and the workstream is HANDING_OFF;
   4. ends the turn: the firm nudge naming `keep_context` is awaited;
   5. calls `keep_context`: the answer is `kept: true`, the workstream is RUNNING, and `sessions.keep_reason` is set;
   6. calls `keep_context` again: refused, with the reason unchanged;
   7. reads 400k: the stop nudge is awaited;
   8. writes the handoff: the exit reason is `handoff`, and the continuation runs.

   Assert the events and rows, not call order.
   `Value: protects=a lane on a 1M window waits for a clean commit, may keep once, and stops at the stop line;
   fails_when=the runner nudges at the soft line, double-keeps, misses stop, or leaves a turn without an outcome;
   why_new=pure rule table's one test through the wiring (spec §4.3); no_claim=Codex or small-window lanes`.
2. `runner.test.ts`: a standalone test, not a `ROWS` row, because that table's engine runs at 12/90 on a 200k
   window. A kept conversation at 1M on a 30/40 project crashes and is resumed. Its first reading is past firm and
   under stop. It comes back Kept with no nudge, `keep_context` is refused, and it gets the stop nudge at 400k.
   `Value: protects=a resumed lane keeps its band state; fails_when=resume re-offers keep or nudges a kept lane;
   why_new=recovery; no_claim=a daemon restart mid-tool-call`.

Every existing handoff test, the account one at `:2385` included, runs at the fake's 200k window and must pass
unchanged. That is the percent path's check.

**Spec:** §4.1 (windows, a tuned project), §4.3, and §6.1's "a retry or continuation keeps its arm".

**Done when** both tests are green after red, `runner.test.ts` and the related tests pass, and a `grep` shows no
band rule (a line comparison or a state decision) outside `band.ts`.
