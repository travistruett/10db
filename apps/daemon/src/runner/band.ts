import {
  BAND_ARMS,
  BAND_BRIEFING_MARGIN_TOKENS,
  BAND_MIN_WINDOW_TOKENS,
  type BandArm,
  type BandArmName,
} from '@10db/contracts';

/** Whether a workstream's stored arm names a band; the percent arm and its stored pairs name none. */
export function isBandArm(arm: string | null): arm is BandArmName {
  return arm !== null && Object.hasOwn(BAND_ARMS, arm);
}

/**
 * Whether a session runs its workstream's band: the project has tuned nothing since the arm was
 * written, the window holds the band's lines, and the task is no Workbench pass, whose idle session
 * is closed rather than nudged.
 */
export function takesBand(session: {
  readonly learns: boolean;
  readonly maxTokens: number;
  readonly pass: boolean;
}): boolean {
  return session.learns && session.maxTokens >= BAND_MIN_WINDOW_TOKENS && !session.pass;
}

/**
 * Where a session stands in its band: `banded` waits for a checkpoint, `asked` has had the soft nudge,
 * `firm` the firm one, `kept` was allowed to keep its context and `stopping` has had the stop nudge.
 */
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

/** The highest of a session's lines a reading is at or past. */
export const BandLine = { Below: 'below', Soft: 'soft', Firm: 'firm', Stop: 'stop' } as const;
export type BandLine = (typeof BandLine)[keyof typeof BandLine];

/** One session's lines in tokens: its arm's, moved up past a large briefing. */
export interface BandLines {
  readonly soft: number;
  readonly firm: number;
  readonly stop: number;
}

/**
 * Nothing is capped: a briefing that starts past an arm's stop line moves every line past itself,
 * so a continuation isn't stopped on its first reading, handoff after handoff.
 */
export function bandLines(arm: BandArm, baselineTokens: number | null): BandLines {
  const soft =
    baselineTokens === null
      ? arm.soft
      : Math.max(arm.soft, baselineTokens + BAND_BRIEFING_MARGIN_TOKENS);
  const firm = Math.max(arm.firm, soft);
  return { soft, firm, stop: Math.max(arm.stop, firm) };
}

export function bandLine(lines: BandLines, totalTokens: number): BandLine {
  if (totalTokens >= lines.stop) return BandLine.Stop;
  if (totalTokens >= lines.firm) return BandLine.Firm;
  if (totalTokens >= lines.soft) return BandLine.Soft;
  return BandLine.Below;
}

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

const stay = (state: BandState): BandStep => ({ next: state, action: BandAction.None });

const firmNudge: BandStep = { next: BandState.Firm, action: BandAction.FirmNudge };

const stopNudge: BandStep = { next: BandState.Stopping, action: BandAction.StopNudge };

/** At the first reading, an unarmed run stays as it is. An ineligible band falls back to percent. */
export function bandForReading(
  arm: string | null,
  facts: Parameters<typeof takesBand>[0] & { readonly baselinePct: number | null },
): BandLines | 'percent' | null {
  if (!isBandArm(arm)) return null;
  if (!takesBand(facts)) return 'percent';
  const { baselinePct, maxTokens } = facts;
  return bandLines(BAND_ARMS[arm], baselinePct === null ? null : (baselinePct / 100) * maxTokens);
}

/** A reading only raises the state: a smaller one, after a compaction say, takes nothing back. */
function onReading(state: BandState, line: BandLine): BandStep {
  switch (line) {
    case BandLine.Below:
      return stay(state);
    case BandLine.Soft:
      return state === BandState.Below ? stay(BandState.Banded) : stay(state);
    case BandLine.Firm:
      return state === BandState.Below || state === BandState.Banded || state === BandState.Asked
        ? firmNudge
        : stay(state);
    case BandLine.Stop:
      return state === BandState.Stopping ? stay(state) : stopNudge;
  }
}

/** The next state and what to do about it. A session that is handing off answers nothing more. */
export function bandStep(state: BandState, event: BandEvent): BandStep {
  if (state === BandState.HandingOff) return stay(state);
  switch (event.kind) {
    case 'reading':
      return onReading(state, event.line);
    case 'checkpoint':
      return state === BandState.Banded
        ? { next: BandState.Asked, action: BandAction.SoftNudge }
        : stay(state);
    case 'turn_end':
      return state === BandState.Asked ? firmNudge : stay(state);
    case 'keep':
      return state === BandState.Firm && !event.keptBefore
        ? { next: BandState.Kept, action: BandAction.Keep }
        : { next: state, action: BandAction.RefuseKeep };
    case 'write_handoff':
    case 'account':
      return stay(BandState.HandingOff);
  }
}

/**
 * The state a resumed session takes at its first reading. `kept` is whether its conversation already
 * kept its context, so it isn't offered the choice twice.
 */
export function restoredBand(line: BandLine, kept: boolean): BandStep {
  if (line === BandLine.Stop) return stopNudge;
  if (kept) return stay(BandState.Kept);
  switch (line) {
    case BandLine.Firm:
      return firmNudge;
    case BandLine.Soft:
      return stay(BandState.Banded);
    case BandLine.Below:
      return stay(BandState.Below);
  }
}
