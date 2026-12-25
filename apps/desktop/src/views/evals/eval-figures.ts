import type { EvalGateDto, EvalModelResultDto, EvalSuiteDto } from '@10db/contracts';

/** How many runs a suite's trend holds when it is full. */
const TREND_RUNS = 8;

/** A cost as the view says it: a report with none says "unknown", never $0. */
export function costText(usd: number | null): string {
  if (usd === null) return 'unknown';
  if (usd === 0) return '$0';
  if (usd >= 0.1) return `$${usd.toFixed(2)}`;
  if (usd < 0.001) return '<$0.001';
  return `$${usd.toPrecision(2)}`;
}

export function latencyText(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1) return '<1 ms';
  if (ms < 1000) return `${String(Math.round(ms))} ms`;
  const seconds = ms / 1000;
  // Two figures under 10 seconds; past 100 that would be exponent notation, so whole seconds from 10.
  return seconds < 10 ? `${seconds.toPrecision(2)} s` : `${String(Math.round(seconds))} s`;
}

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const DAY_TIME = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export const dayText = (iso: string): string => DAY.format(new Date(iso));
export const dayTimeText = (iso: string): string => DAY_TIME.format(new Date(iso));

/** The gate furthest under its minimum, which says why a model failed; null when every gate passed. */
export function worstGate(model: EvalModelResultDto): EvalGateDto | null {
  let worst: EvalGateDto | null = null;
  for (const gate of model.gates) {
    if (gate.passed) continue;
    // A gate with no stated minimum failed by the report's own word; it ranks below one that missed a number.
    const short = gate.minimum === null ? 0 : gate.minimum - gate.rate;
    const worstShort = worst?.minimum == null ? 0 : worst.minimum - worst.rate;
    if (worst === null || short > worstShort) worst = gate;
  }
  return worst;
}

/** What a failing model missed, and the gate furthest under its minimum with the rate it reached. */
export function missedText(model: EvalModelResultDto): string {
  const missed = model.gates.filter((g) => !g.passed).length;
  const worst = worstGate(model);
  if (worst === null) return 'Failed by its report';
  const total = model.gates.length;
  const count =
    total === 1 ? '1 gate missed' : `${String(missed)} of ${String(total)} gates missed`;
  // A gate that must always hold is the usual one, so only a lower bar is said.
  const needs =
    worst.minimum === null || worst.minimum === 1 ? '' : `, needs ${rateText(worst.minimum)}`;
  return `${count} · ${worst.name} ${rateText(worst.rate)}${needs}`;
}

export function gatesPassed(model: EvalModelResultDto): string {
  const passed = model.gates.filter((g) => g.passed).length;
  return `${String(passed)}/${String(model.gates.length)}`;
}

/** The no-answer kinds that are nouns, so their count reads "2 timeouts". */
const UNANSWERED_NOUNS = new Set(['timeout', 'provider_error', 'transport_error', 'error']);

/**
 * Trials that got no answer, in words ("3 provider errors · 1 timeout"), apart from the gates; null when
 * every trial was answered.
 */
export function unansweredText(unanswered: Readonly<Record<string, number>>): string | null {
  const parts = Object.entries(unanswered)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => {
      const words = kind.replaceAll('_', ' ');
      // Only a noun takes an s: "2 timeouts", "2 provider errors", but "rate limited: 2".
      const noun = UNANSWERED_NOUNS.has(kind);
      if (!noun) return `${words}: ${String(n)}`;
      return `${String(n)} ${n === 1 ? words : `${words}s`}`;
    });
  return parts.length === 0 ? null : parts.join(' · ');
}

/** A rate as a percentage, cut (never rounded up) to one place, so 99.96% never reads as a gate's 100%. */
export function rateText(rate: number): string {
  // The nudge undoes binary fractions such as 0.285 * 1000 = 284.99….
  return `${String(Math.floor(rate * 1000 + 1e-6) / 10)}%`;
}

/** How a failing suite got there, from its recent runs of the same eval. */
export const FailureKind = {
  /** Its last run failed and the one before passed. */
  JustBroke: 'just_broke',
  /** Every recent run failed, so the eval itself may be wrong. */
  NeverPasses: 'never_passes',
  /** It passes some runs and fails others. */
  OnAndOff: 'on_and_off',
} as const;
export type FailureKind = (typeof FailureKind)[keyof typeof FailureKind];

/** The fewest failures in a row that say a suite fails every time rather than once. */
const RUNS_TO_SAY_EVERY = 3;

/** The recent runs that graded the eval as the newest one did, oldest first. */
function sameEvalRuns(trend: EvalSuiteDto['trend']): EvalSuiteDto['trend'] {
  const changed = trend.findLastIndex((run) => run.evalChanged);
  return changed === -1 ? trend : trend.slice(changed);
}

/** Null when the suite passes, has not run, or has failed too few runs of this eval to say. */
export function failureKind(suite: EvalSuiteDto): FailureKind | null {
  if (suite.latest === null || suite.latest.passed) return null;
  const runs = sameEvalRuns(suite.trend);
  if (runs.length >= RUNS_TO_SAY_EVERY && runs.every((run) => !run.passed))
    return FailureKind.NeverPasses;
  if (runs.at(-2)?.passed === true) return FailureKind.JustBroke;
  return runs.some((run) => run.passed) ? FailureKind.OnAndOff : null;
}

/** What a suite's recent runs say to do next, for its drawer; null when they say nothing. */
export function nextStepText(suite: EvalSuiteDto): string | null {
  const runs = sameEvalRuns(suite.trend);
  if (failureKind(suite) === FailureKind.NeverPasses)
    return `All ${String(runs.length)} recent runs failed. Read a few failed answers before you blame the model: when nothing passes, a wrong expected answer or a check that is too strict is often the cause.`;
  if (runs.length === TREND_RUNS && runs.every((run) => run.passed))
    return `All ${String(runs.length)} recent runs passed. That guards against a regression, but it can't tell two good models apart. Harder cases can.`;
  return null;
}

/** A model's name in a run: the model, and its slot only when two bindings share the model. */
export function modelDisplayName(
  m: EvalModelResultDto,
  models: readonly EvalModelResultDto[],
): string {
  const shared = models.filter((other) => other.model === m.model).length > 1;
  return shared && m.slot !== null ? `${m.model} (${m.slot})` : m.model;
}

/** Past this many models the verdict counts them instead of naming each. */
const VERDICT_NAMES_MAX = 3;

interface ModelVerdict {
  readonly name: string;
  readonly passed: boolean;
  readonly missed: number;
  readonly total: number;
  readonly cost: number | null;
  readonly worst: EvalGateDto | null;
}

/** One model across the slots a run binds it in: it passed only if every slot did, as the Models view counts. */
function byModel(models: readonly EvalModelResultDto[]): ModelVerdict[] {
  const groups = new Map<string, EvalModelResultDto[]>();
  for (const m of models) groups.set(m.model, [...(groups.get(m.model) ?? []), m]);
  return [...groups].map(([name, slots]) => ({
    name,
    passed: slots.every((m) => m.passed),
    missed: slots.reduce((n, m) => n + m.gates.filter((g) => !g.passed).length, 0),
    total: slots.reduce((n, m) => n + m.gates.length, 0),
    cost: slots.some((m) => m.costUsd === null)
      ? null
      : slots.reduce((sum, m) => sum + (m.costUsd ?? 0), 0),
    worst: slots.map(worstGate).reduce<EvalGateDto | null>((low, g) => {
      if (g === null) return low;
      if (low === null) return g;
      return (g.minimum ?? 0) - g.rate > (low.minimum ?? 0) - low.rate ? g : low;
    }, null),
  }));
}

const joinNames = (names: readonly string[]): string =>
  names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;

/** What a failing model missed: a count of gates, or only that the report marks it failed. */
const missesText = (m: ModelVerdict): string =>
  m.missed === 0 ? 'fails' : `misses ${String(m.missed)} of ${String(m.total)}`;

/** One run's outcome in plain words, from its models; the cheapest model that passes when costs are known. */
export function runVerdict(models: readonly EvalModelResultDto[]): {
  readonly verdict: string;
  readonly cheapest: string | null;
} {
  const grouped = byModel(models);
  const [only] = grouped;
  if (only === undefined) return { verdict: 'No model results in this run.', cheapest: null };
  if (grouped.length === 1) {
    if (only.passed) return { verdict: 'Passes every gate.', cheapest: null };
    if (only.missed === 0) return { verdict: 'Fails.', cheapest: null };
    const w = only.worst;
    const under =
      w === null
        ? ''
        : w.minimum === null
          ? `; furthest under: ${w.name} failed`
          : `; furthest under: ${w.name} at ${rateText(w.rate)}, needs ${rateText(w.minimum)}`;
    return {
      verdict: `Misses ${String(only.missed)} of ${String(only.total)} gates${under}.`,
      cheapest: null,
    };
  }
  const passing = grouped.filter((m) => m.passed);
  const failing = grouped.filter((m) => !m.passed);
  const sentences: string[] = [];
  if (grouped.length > VERDICT_NAMES_MAX) {
    sentences.push(
      `${String(passing.length)} of ${String(grouped.length)} models pass every gate.`,
    );
  } else {
    if (passing.length > 0)
      sentences.push(
        `${joinNames(passing.map((m) => m.name))} ${passing.length === 1 ? 'passes' : 'pass'} every gate.`,
      );
    for (const m of failing) sentences.push(`${m.name} ${missesText(m)}.`);
  }
  const priced = passing.flatMap((m) => (m.cost === null ? [] : [{ name: m.name, cost: m.cost }]));
  const unpriced = passing.filter((m) => m.cost === null).map((m) => m.name);
  const best = priced.reduce<{ name: string; cost: number } | null>(
    (low, m) => (low === null || m.cost < low.cost ? m : low),
    null,
  );
  let cheapest: string | null = null;
  if (best !== null)
    cheapest =
      unpriced.length === 0
        ? `Cheapest that passes: ${best.name} at ${costText(best.cost)} a run.`
        : `${best.name} at ${costText(best.cost)} a run; ${joinNames(unpriced)} cost unknown.`;
  return { verdict: sentences.join(' '), cheapest };
}
