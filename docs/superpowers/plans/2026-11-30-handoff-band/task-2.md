# Task 2: `runner/band.ts`, the lines and the state table as pure functions

Read the index's Brief and Global Constraints first. Size: Core (the handoff rule table). After task 1. About 150
lines and one table test.

**Files.**

- `apps/daemon/src/runner/band.ts` (new) and `band.test.ts` (new).
- `apps/daemon/src/runner/AGENTS.md`: a paragraph on the band beside the handoff notes.

**Interfaces it implements** (quoted from the index):

```ts
export const BandState = { Below: 'below', Banded: 'banded', Asked: 'asked', Firm: 'firm', Kept: 'kept',
  Stopping: 'stopping', HandingOff: 'handing_off' } as const;
export const BandLine = { Below: 'below', Soft: 'soft', Firm: 'firm', Stop: 'stop' } as const;
export interface BandLines { readonly soft: number; readonly firm: number; readonly stop: number }
export function bandLines(arm: BandArm, baselineTokens: number | null): BandLines;
export function bandLine(lines: BandLines, totalTokens: number): BandLine;
export type BandEvent =
  | { readonly kind: 'reading'; readonly line: BandLine }
  | { readonly kind: 'checkpoint' }
  | { readonly kind: 'turn_end' }
  | { readonly kind: 'keep'; readonly keptBefore: boolean }
  | { readonly kind: 'write_handoff' }
  | { readonly kind: 'account' };
export const BandAction = { None: 'none', SoftNudge: 'soft_nudge', FirmNudge: 'firm_nudge',
  StopNudge: 'stop_nudge', Keep: 'keep', RefuseKeep: 'refuse_keep' } as const;
export interface BandStep { readonly next: BandState; readonly action: BandAction }
export function bandStep(state: BandState, event: BandEvent): BandStep;
export function restoredBand(line: BandLine, kept: boolean): BandStep;
```

**What to build.**

- `bandLines`: with a null baseline, the arm's lines. With a baseline, `soft = max(arm.soft, baselineTokens +
  BAND_BRIEFING_MARGIN_TOKENS)`, `firm = max(arm.firm, soft)`, `stop = max(arm.stop, firm)`. Nothing is capped:
  today's margin is uncapped (`runner.ts:5011-5017`), and a cap would give a continuation that starts past stop a
  stop nudge on its first reading, and its asked handoff would stand, again and again. So a briefing that starts at
  360k on control gets soft, firm and stop at 410k, and hands off there with the stop nudge.
- `bandLine`: the highest line `totalTokens` is at or past (`>=`), else `below`.
- `bandStep`: the spec §4.3 rows, as an exhaustive `switch` on the event, then on the state. In full:

| State | Event | Next | Action |
|---|---|---|---|
| Below | reading soft | Banded | none |
| Below, Banded, Asked | reading firm | Firm | firm nudge |
| Banded | checkpoint | Asked | soft nudge |
| Asked | turn end | Firm | firm nudge |
| Firm | keep, not kept before | Kept | keep |
| Firm | keep, kept before | Firm | refuse keep |
| any but Firm | keep | unchanged | refuse keep |
| Firm, Kept, Stopping | turn end, checkpoint | unchanged | none |
| any but Stopping, HandingOff | reading stop | Stopping | stop nudge |
| any | write handoff, account | HandingOff | none |
| HandingOff | anything | HandingOff | none |

  Every other pair (a reading that doesn't raise the line, a checkpoint below soft, a turn end in Below or Banded)
  is unchanged with no action. A reading never lowers the state: a reading of `below` in Asked stays Asked.

- `restoredBand(line, kept)`: `stop` → Stopping with stop nudge; else `kept` → Kept, none; `firm` → Firm with firm
  nudge; `soft` → Banded, none; `below` → Below, none.

**State-table rows:** spec §4.3 Below through account-cause, and the restart row (through `restoredBand`).

**Tests.**

1. `band.test.ts`, one `it.each` table over `bandLines` (null baseline; baseline under the margin; baseline
   pushing soft past firm; baseline pushing both to stop) and `bandLine` at each boundary (`=== soft` is soft),
   one over every row of the table above, and one over `restoredBand`'s five cases.
   `Value: protects=where a lane is nudged, asked and stopped inside a band; fails_when=a line, a transition or the
   keep allowance changes; why_new=pure rule table (handoff band, spec §4.3); no_claim=that the runner performs the
   actions`.

**Spec:** §4.1, §4.2, §4.3.

**Done when** the table is green after red and the file imports nothing from the runner.
