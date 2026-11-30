# Lanes hand off at a checkpoint inside a token band (slice 2)

**Size.** Core (the runner's handoff states, resume and recovery, a new lane tool). Five cards in one track, built
by one 10db lane end to end (task `tsk_01a22a81-1859`), about 700 lines before tests. No migration: every column it
writes exists since slice 1 (#1106), and the new note field lives in `handoffs.content`'s JSON.

Spec: `docs/superpowers/specs/2026-11-29-checkpoint-aware-handoffs-design.md` (cited as "spec §n"), slice 2 of §10.
Status: designed, not built. This pull request holds only this plan.

## Brief

**What changes for the builder.** On a project at the default 30/40 pair, a lane on a 1M-token window no longer
hands off the moment it reaches 300k. Past 300k it hands off at its next clean commit (with nothing left uncommitted). At 380k it is
asked to hand off now, and may answer once, with a reason, that its context is worth keeping. By 400k it hands off
whatever it said. The handoff note can name up to 12 files the next session should read first. Settings › General's
Fresh Session line says this in a sentence. Everything else is today's: a tuned project, a smaller window (Codex's,
a 200k model), a Workbench pass and an account handoff run exactly as now. Only workstreams created after
the build take the band; ones already open finish on the percent path.

**What it buys.** Fewer handoffs in the middle of a thought, which each cost about 170k weighted tokens of
re-orientation (spec §1), and the mechanism slice 3's loop and slice 4's paired eval vary. Every learning
workstream runs the control arm (300k/380k/400k) until slice 3 adds the others.

**What could go wrong, and how we'd know.**

- _A lane never reaches a checkpoint and runs to 380k on every task._ The firm line catches it at 380k, 20k
  before today's hard point; `sessions.peak_context_tokens` and `handoff_crossings` (slice 1) show the spread, and
  the coordinating session reads them after the first day.
- _`keep_context` becomes the default answer._ It is offered only in the firm nudge, once per conversation, and the
  stop line holds at 400k. Its reasons are stored on `sessions.keep_reason`; the coordinating session reads them.
- _A resumed session loses its band state and nudges twice or never._ The state is rebuilt from the next reading
  and the stored keep reason (spec §4.3, last rows); task 4's wiring test resumes a kept conversation.
- _The percent path changes by accident._ Every existing handoff test runs on the fake's 200k window, so it stays
  on the percent path and keeps passing unchanged.

**Calls the builder might disagree with,** each with its cost if wrong:

1. **A checkpoint is a clean commit, and nothing else** (or a plan-first build step recording its plan, while that
   setting is on). The spec also names a gate result and `complete_step`. A gate never reports into a live session:
   it runs after the session ends. A plain implement step can't call `complete_step`. For a review, plan review or
   QA step, `complete_step` records the finished result, and a handoff then would make a fresh session redo the
   review. Cost: read-only steps have no checkpoint and meet the firm line at 380k, as the spec expects (§4.2).
2. **The firm nudge always names `keep_context`**, including when a lane goes from Asked to Firm on a reading (the
   spec's table omits it on that one row). Cost: none; the tool refuses outside Firm anyway.
3. **No e2e.** The spec's "long-lane e2e path" doesn't exist, and the only screen change is one sentence; the
   runner test through `createTestEngine` with a 1M fake window is the real-pipeline rung. Cost: the Settings
   sentence is checked by eye in the dev window.
4. **Workbench passes keep today's rule.** A pass closes a session between turns instead of nudging
   (`passHandoff`), so the band doesn't fit it; its workstream is marked `percent`. Cost: passes stay out of the
   comparison, which they would be anyway.
5. **Resume rebuilds from the next reading**, not from a restored handing-off flag: today nothing restores
   `handoffRequested` (it starts `false`, and `started` moves a HANDING_OFF workstream back to RUNNING). Cost: a
   resumed Firm session gets the firm nudge once more, and a resumed Asked session is asked again at its next
   checkpoint.
6. **A decision record ships with this slice.** The spec has a person amend the 300k/400k decision only when the
   loop declares an arm. But this slice changes behaviour on its own (the firm line at 380k, the checkpoint wait,
   `keep_context`), and the repo rule is a decision file per design decision. So task 5 adds
   a new decision file named `2026-11-30-lanes-on-a-1m-window-hand-off-at-a-checkpoint`, amending the older one for learning
   projects on a 1M window. Cost: one more file the loop's declaration later amends.

**What is needed from the builder.** Nothing. The 10db project is back on 30/40 (16:50Z, 2026-11-30), so it learns.

## Global Constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md` and `.claude/rules/testing.md` bind every card. Read the
  `AGENTS.md` of every folder a card touches and update it in the same commit; docs are part of done.
- **One lane, one pull request.** The 10db lane works the cards in order on its own branch. It runs the tests related
  to its change (`vitest related <files>`), typecheck and lint; 10db runs the gate. Never the full gate by hand.
- **The percent path is unchanged.** A session runs the band only when all hold: the workstream's arm is a band
  arm (written at insert), the project's stored pair is still 30/40 (`learnsBand`), the session's first reading has
  `maxTokens ≥ BAND_MIN_WINDOW_TOKENS` (800k), and the task is not a Workbench pass. Otherwise the arm is patched to
  `percent` and every line of today's `case 'context'` and turn-end rule runs as it does now. An account-cause
  handoff runs today's rule even on a band session.
- **zod at every boundary:** `keep_context`'s input and the note's `orientation` parse through schemas in
  `packages/contracts`; regenerate `packages/contracts/generated/` with `pnpm --filter @10db/contracts generate`.
- **The band's rules are pure** (`runner/band.ts`): the runner calls them and performs their actions; no rule is
  decided in `runner.ts`.
- **No migration.** If a card finds it needs a column, it stops and says so; it does not add one.
- **Tests:** only those the cards name, each proved red first, each commit that adds one carrying its `Value:` card.
- Nudge and tool texts start "10db:" like today's and name tools by their plain name in Claude's text and
  `mcp__10db__…` where today's do.
- Commits name their paths; subjects are Conventional Commits with scopes from `commitlint.config.js`.

## Provider parity

- **Claude plan.** Every lane model has a 1M window, so a 30/40 project's lanes learn.
- **Claude through Bedrock or an API key.** The same rule on the window each session reports; a model with a
  smaller window keeps the percent path. Slice 3 keeps these accounts' lanes as their own population (spec §9).
- **ChatGPT/Codex plan.** Codex reports windows under 800k, so its lanes keep the percent path and are marked
  `percent` (slice 1 already does this). `keep_context` is registered for every lane, as every 10db tool is, and
  Codex loads all tools; it refuses outside Firm, and a Codex lane is never in Firm.
- **The gap.** Small-window arms (spec §4.1, §9) are a follow-up the coordinating session files in 10db when this
  merges, so Codex and 200k models learn later.

## Interfaces

```ts
// packages/contracts/src/handoff.ts (HandoffArm and percentPairArm exist; the rest is new)
export const HandoffArm = { Percent: 'percent', Control: 'control', A: 'a', C: 'c' } as const;
export type HandoffArm = (typeof HandoffArm)[keyof typeof HandoffArm];
export type BandArmName = typeof HandoffArm.Control | typeof HandoffArm.A | typeof HandoffArm.C;
export interface BandArm {
  readonly soft: number;
  readonly firm: number;
  readonly stop: number;
}
/** Tokens. Spec §4.1 and the brief's call 1. */
export const BAND_ARMS: Readonly<Record<BandArmName, BandArm>> = {
  [HandoffArm.Control]: { soft: 300_000, firm: 380_000, stop: 400_000 },
  [HandoffArm.A]: { soft: 200_000, firm: 300_000, stop: 400_000 },
  [HandoffArm.C]: { soft: 400_000, firm: 450_000, stop: 500_000 },
};
/** Moved from apps/daemon/src/runner/handoff-measures.ts. */
export const BAND_MIN_WINDOW_TOKENS = 800_000;
/** A briefed session's lines sit at least this far past its first reading. */
export const BAND_BRIEFING_MARGIN_TOKENS = 50_000;
export const LEARNING_PAIR = { handoffPct: 30, nudgePct: 40 } as const;
export const CheckpointKind = { Commit: 'commit', Plan: 'plan' } as const;
export type CheckpointKind = (typeof CheckpointKind)[keyof typeof CheckpointKind];
export interface KeepAnswer {
  readonly kept: boolean;
  readonly message: string;
}
export function learnsBand(project: { readonly handoffPct: number; readonly nudgePct: number }): boolean;

export const HandoffOrientation = z.object({
  files: z
    .array(z.object({ path: z.string().min(1).max(500), why: z.string().min(1).max(200) }))
    .max(12),
});
// HandoffInput gains `orientation: HandoffOrientation.optional()`.

// packages/contracts/src/mcp-tools.ts
// McpToolName gains KeepContext: 'keep_context'.
// McpToolInputs.keep_context = z.object({ reason: z.string().min(1).max(500), opId: OpId })
// McpToolOutputs.keep_context = z.object({ kept: z.boolean(), message: z.string() })

// apps/daemon/src/runner/band.ts (pure)
export const BandState = {
  Below: 'below',
  Banded: 'banded',
  Asked: 'asked',
  Firm: 'firm',
  Kept: 'kept',
  Stopping: 'stopping',
  HandingOff: 'handing_off',
} as const;
export type BandState = (typeof BandState)[keyof typeof BandState];
export const BandLine = { Below: 'below', Soft: 'soft', Firm: 'firm', Stop: 'stop' } as const;
export type BandLine = (typeof BandLine)[keyof typeof BandLine];
export interface BandLines {
  readonly soft: number;
  readonly firm: number;
  readonly stop: number;
}
/** soft = max(arm.soft, baseline + margin); firm = max(arm.firm, soft); stop = max(arm.stop, firm). Uncapped. */
export function bandLines(arm: BandArm, baselineTokens: number | null): BandLines;
export function bandLine(lines: BandLines, totalTokens: number): BandLine;
export type BandEvent =
  | { readonly kind: 'reading'; readonly line: BandLine }
  | { readonly kind: 'checkpoint' }
  | { readonly kind: 'turn_end' }
  | { readonly kind: 'keep'; readonly keptBefore: boolean }
  | { readonly kind: 'write_handoff' }
  | { readonly kind: 'account' };
export const BandAction = {
  None: 'none',
  SoftNudge: 'soft_nudge',
  FirmNudge: 'firm_nudge',
  StopNudge: 'stop_nudge',
  Keep: 'keep',
  RefuseKeep: 'refuse_keep',
} as const;
export type BandAction = (typeof BandAction)[keyof typeof BandAction];
export interface BandStep {
  readonly next: BandState;
  readonly action: BandAction;
}
export function bandStep(state: BandState, event: BandEvent): BandStep;
/** The state a resumed session takes at its first reading (spec §4.3, the restart row). */
export function restoredBand(line: BandLine, kept: boolean): BandStep;

// apps/daemon/src/mcp/tools.ts: McpDeps gains (bridged in daemon/start.ts and test/engine.ts)
/** A new commit, or a plan-first build step recording its plan. The runner decides if it is a checkpoint. */
readonly checkpoint?: (sessionId: SessionId, kind: CheckpointKind) => void;
/** keep_context's answer, from the runner; absent or with no live session, the refusal. */
readonly keepContext?: (sessionId: SessionId, reason: string) => KeepAnswer | null;

// apps/daemon/src/runner/live-sessions.ts: LiveSession gains
checkpoint(kind: CheckpointKind): void;
keepContext(reason: string): KeepAnswer;

// packages/db/src/store/sessions.ts
export function setKeepReason(ctx: WriteContext, sessionId: SessionId, reason: string): void;

// apps/daemon/src/briefing/prompts.ts
/** The edit soft nudge at a checkpoint past the soft line; spec §4.2. */
export function bandSoftNudge(lines: BandLines): string;
/** Names keep_context and the session's own firm and stop lines; spec §4.2. */
export function bandFirmNudge(lines: BandLines): string;
// The stop nudge is today's HANDOFF_FIRM_NUDGE; a read-only soft nudge is today's HANDOFF_NUDGE_READ_ONLY.
```

## State table

Spec §4.3 is the design; task 2 owns every row a pure function can (readings, checkpoint, turn end, keep, handoff,
account, restart), task 4 the rows that are runner plumbing (a builder message waits, pause or stop, past the
window, the workstream state of each band state).

## Tasks

| # | Task | Size | Needs |
|---|---|---|---|
| 1 | Contracts: arms, `learnsBand`, `keep_context`, `orientation.files`; the fake's window | Core | — |
| 2 | `runner/band.ts`: lines and the state table, as pure functions | Core | 1 |
| 3 | Checkpoint signals and `keep_context`: the tools, the `McpDeps` bridge, the stored reason | Core | 1 |
| 4 | The runner runs the band: readings, turn end, keep, resume, the control arm on new workstreams | Core | 2, 3 |
| 5 | The note's files in the brief and the skill; Settings' sentence; the decision record and docs | Feature | 4 |

Cards: `docs/superpowers/plans/2026-11-30-handoff-band/task-<n>.md`.

## Facts the cards rely on

Read 2026-11-30 at `5760ea7f0`; line numbers drift, names don't.

- Readings: `{ type: 'context', percentage, totalTokens, maxTokens }` (`sessions/types.ts:402`). Claude's window is
  the SDK's `maxTokens` per session (`claude-session.ts:1254`); Codex's is `modelContextWindow`, and with none it
  emits no reading (`codex-mapping.ts:369`).
- Today's rule: `case 'context'` (`runner.ts:4973-5030`) computes `handoffAt` from `project.handoffPct` and the
  briefing baseline (`HANDOFF_BASELINE_MARGIN_PCT = 5`), calls `requestHandoff('context', …)` (`runner.ts:4772`),
  and sends `NUDGES[cause].firm` at `nudgePct`. The turn-end chain (`runner.ts:5197-5252`) sends the firm nudge
  once when `handoffRequested && !firmSent`. `SessionState` holds `handoffRequested`, `handoffCause`, `firmSent`,
  `briefingBaselinePct`, `awaitingBriefingBaseline`, `armMarked` (`runner.ts:1111-1197`).
- `HANDING_OFF → RUNNING` is already in `WORKSTREAM_TRANSITIONS` (`contracts/src/workflow.ts:4-31`);
  `transitionWorkstream` needs the fence, as `onWaitEnd` (`runner.ts:4320`) uses it.
- A resumed session finds its predecessor by provider id (`runner.ts:3575`) and inherits `briefed` and
  `briefingBaselinePct`; `handoffRequested` always starts `false` (`runner.ts:4165`), and `started` moves a
  HANDING_OFF workstream back to RUNNING when it is false (`runner.ts:4866-4872`).
- Tools: names in `McpToolName` (`contracts/src/mcp-tools.ts:64`), inputs and outputs beside it, descriptions in
  `TOOL_DESCRIPTIONS` and handlers in `createToolHandlers` (`mcp/tools.ts`). Every name is registered for every lane
  (`mcp/server.ts` `laneTools`); a name not in `ALWAYS_LOADED_LANE_TOOLS` is deferred on Claude by itself. Refusals
  are answers, not errors (`resize_task`, `report_blocked`). Handlers dedupe by `opId`.
- The commit handler (`mcp/tools.ts:1203-1335`) knows `checkout`; its result says nothing about cleanliness.
  `claimedChanges` (`runner/claim-yield.ts:40-62`) shows how a checkout's changed paths are read less secret files
  and task-start dirt.
- Slice 1: `sessions.keep_reason` exists and is always null; `workstreams.handoff_arm` is written at insert as
  `percentPairArm(handoffPct, nudgePct)` (`db/src/store/workstreams.ts:501`) and patched to `percent` on a window
  under 800k (`runner.ts:4226`); `BAND_MIN_WINDOW_TOKENS` and `HANDOFF_CROSSING_LINES` are in
  `runner/handoff-measures.ts`.
- A plain implement step's `complete_step` is refused ("An implement step ends by ending your turn",
  `mcp/tools.ts:1523-1526`); a read-only step's `complete_step` records its final result. A handoff 10db asked for
  always stands (`runner/handoff-rule.ts:23`).
- `mcp/tools.ts` reaches the runner only through `McpDeps` callbacks (`askedToHandOff`, `handoffCauseOf`), bridged
  to the live session in `daemon/start.ts:4211-4223` and `test/engine.ts`.
- The fake's `context` step takes only a percentage and reports `maxTokens: 200_000` (`fake-session.ts:342`,
  `fake-script.ts:9`).
- Handoff tests: `runner.test.ts:519` (threshold and firm nudge), the `ROWS` table at `:1192-1331` (the margin on
  resumed and continued conversations), `:2385` (account handoff), `:2769` (read-only handoff).
