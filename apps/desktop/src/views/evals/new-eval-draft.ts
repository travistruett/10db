import {
  EvalBarChoice,
  type EvalCaseVerdict,
  EvalCheckKind,
  EvalEvidenceKind,
  EvalPick,
  type EvalProposal,
  MAX_NEW_EVAL_CASES,
  MAX_NEW_EVAL_MODELS,
  type NewEvalBody,
  NewEvalOrigin,
} from '@10db/contracts';

/** What the form opens with, from where New Eval was pressed. */
export interface NewEvalPrefill {
  /** A short name for the behavior; it ends in the task's title. */
  readonly behavior?: string;
  /** The one sentence on what it should do well, when the caller has one. */
  readonly goal?: string;
  readonly decision?: string;
  readonly evidence?: string;
  readonly oracle?: string;
  readonly coverageAndBar?: string;
  /** Model ids, comma separated. */
  readonly models?: string;
  readonly where?: readonly string[];
  readonly check?: EvalCheckKind;
  readonly checkRule?: string;
  readonly cases?: EvalProposal['cases'];
  readonly origin: NewEvalOrigin;
}

/** The longest behavior the task's title takes (`NewEvalRequest`). */
export const BEHAVIOR_MAX = 150;
/** The longest sentence the wizard files or asks a model to tighten. */
export const GOAL_MAX = 600;
/** Examples a build needs before the next step opens; the helper asks for more. */
export const MIN_CASES = 3;

/** One example row. `id` keys the list only. */
export interface DraftCase {
  readonly id: number;
  readonly input: string;
  /** What a good answer to it does. */
  readonly expected: string;
  /** An answer the model really gave; null while the row doesn't ask for one. */
  readonly answer: string | null;
  /** The builder's mark of `answer`. */
  readonly verdict: EvalCaseVerdict | null;
}

let nextCaseId = 1;
/** A new example row, empty or from a suggestion. */
export const draftCase = (from: { input?: string; expected?: string } = {}): DraftCase => ({
  id: nextCaseId++,
  input: from.input ?? '',
  expected: from.expected ?? '',
  answer: null,
  verdict: null,
});

export interface EvalDraft {
  readonly name: string;
  readonly goal: string;
  readonly cases: readonly DraftCase[];
  readonly check: EvalCheckKind | null;
  readonly checkRule: string;
  readonly bar: EvalBarChoice | null;
  readonly modelIds: readonly string[];
  /** Dollars as typed; empty is no cap. */
  readonly costCap: number | null;
  readonly pick: EvalPick;
}

/** The steps, in order; Review is the last. */
export const WizardStep = { Goal: 0, Examples: 1, Checking: 2, Review: 3 } as const;
export type WizardStep = (typeof WizardStep)[keyof typeof WizardStep];

/** One line cut to what a title takes, so a long objective or gap label still files. */
export const asBehavior = (text: string): string =>
  text
    .replaceAll(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, BEHAVIOR_MAX);

/** One line cut to what the wizard's sentence takes, so a long plan objective still files. */
export const asGoal = (text: string): string =>
  text
    .replaceAll(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, GOAL_MAX);

/** A model id typed or pasted as free text: one line, no backtick, which a brief can't carry. */
export const cleanModelId = (text: string): string =>
  // oxlint-disable-next-line no-control-regex -- the point is to drop control characters
  text.replaceAll(/[\u0000-\u001f\u007f`]/gu, '').trim();

export function initialDraft(prefill: NewEvalPrefill): EvalDraft {
  return {
    name: prefill.behavior ?? '',
    goal: prefill.goal ?? '',
    cases: (prefill.cases ?? []).map(draftCase),
    check: prefill.check ?? null,
    checkRule: prefill.checkRule ?? '',
    bar: null,
    modelIds: [
      ...new Set(
        (prefill.models ?? '')
          .split(',')
          .map(cleanModelId)
          .filter((m) => m !== ''),
      ),
    ],
    costCap: null,
    pick: EvalPick.Cheapest,
  };
}

/** Whether a row's real answer still needs the builder's mark. */
export const needsMark = (c: DraftCase): boolean =>
  c.answer !== null && c.answer.trim() !== '' && c.verdict === null;

/** The examples that say both what goes in and what a good answer does: the only ones that are filed. */
export const completeCases = (draft: EvalDraft): readonly DraftCase[] =>
  draft.cases.filter((c) => c.input.trim() !== '' && c.expected.trim() !== '');

/** The real answers the builder marked, which an AI judge is checked against. */
export const markedAnswers = (draft: EvalDraft): readonly DraftCase[] =>
  completeCases(draft).filter((c) => (c.answer ?? '').trim() !== '' && c.verdict !== null);

/**
 * Why a step's Next stays shut, in the words the footer shows; null when the step's minimum is met. The minimum
 * is only what the task cannot be written without.
 */
export function stepProblem(step: WizardStep, draft: EvalDraft): string | null {
  switch (step) {
    case WizardStep.Goal:
      if (draft.goal.trim() === '') return 'Say what it should do.';
      if (draft.name.trim() === '') return 'Give it a short name.';
      return null;
    case WizardStep.Examples: {
      const short = MIN_CASES - completeCases(draft).length;
      if (short > 0) return `${String(short)} more ${short === 1 ? 'example' : 'examples'} to go.`;
      return draft.cases.some(needsMark) ? 'Mark each real answer Good or Bad.' : null;
    }
    case WizardStep.Checking:
      if (draft.check === null) return 'Pick how a result is checked.';
      if (draft.bar === null) return 'Pick how often it must pass.';
      return null;
    case WizardStep.Review:
      // A plan can name more than the picker lets through.
      return draft.modelIds.length > MAX_NEW_EVAL_MODELS
        ? `Pick ${String(MAX_NEW_EVAL_MODELS)} models at most.`
        : null;
  }
}

/** The first step whose minimum is not met, with why; null when every step is. */
export function firstProblem(draft: EvalDraft): { step: WizardStep; problem: string } | null {
  for (const step of [WizardStep.Goal, WizardStep.Examples, WizardStep.Checking] as const) {
    const problem = stepProblem(step, draft);
    if (problem !== null) return { step, problem };
  }
  return null;
}

/** The request the daemon files; unfinished examples are left out, the rest of the draft goes as written. */
export function toRequest(draft: EvalDraft, prefill: NewEvalPrefill): NewEvalBody {
  return {
    behavior: asBehavior(draft.name),
    goal: draft.goal.trim(),
    decision: prefill.decision ?? '',
    evidence: prefill.evidence ?? '',
    oracle: prefill.oracle ?? '',
    coverageAndBar: prefill.coverageAndBar ?? '',
    models: '',
    execution: '',
    cases: completeCases(draft)
      .slice(0, MAX_NEW_EVAL_CASES)
      .map((c) => {
        const answer = (c.answer ?? '').trim();
        return {
          input: c.input.trim(),
          expected: c.expected.trim(),
          answer,
          verdict: answer === '' ? null : c.verdict,
        };
      }),
    check: draft.check,
    checkRule: draft.check === EvalCheckKind.Review ? '' : draft.checkRule.trim(),
    bar: draft.bar,
    modelIds: [...draft.modelIds],
    // A cap and a pick are about the models to compare, so they go only with some.
    costCapUsd: draft.modelIds.length === 0 ? null : draft.costCap,
    pick: draft.modelIds.length === 0 ? null : draft.pick,
    where: [...(prefill.where ?? [])],
    origin: prefill.origin,
  };
}

export const CHECK_LABEL = {
  [EvalCheckKind.Rule]: 'A rule or test',
  [EvalCheckKind.Judge]: 'An AI judge',
  [EvalCheckKind.Review]: 'You look at the results',
} as const satisfies Record<EvalCheckKind, string>;

export const BAR_LABEL = {
  [EvalBarChoice.EveryTime]: 'Every time',
  [EvalBarChoice.NineInTen]: '9 in 10',
  [EvalBarChoice.SevenInTen]: '7 in 10',
} as const satisfies Record<EvalBarChoice, string>;

export const BAR_HELP = {
  [EvalBarChoice.EveryTime]: 'For what must never go wrong: safety, money, data.',
  [EvalBarChoice.NineInTen]: 'For what matters but can slip now and then.',
  [EvalBarChoice.SevenInTen]: 'For nice-to-have. Start here and raise it later.',
} as const satisfies Record<EvalBarChoice, string>;

/** What a suggestion's evidence is, before its own words. */
export const EVIDENCE_LABEL = {
  [EvalEvidenceKind.Gap]: 'No eval covers this call',
  [EvalEvidenceKind.Fix]: 'Fixed before',
  [EvalEvidenceKind.Bug]: 'Open bug',
} as const satisfies Record<EvalEvidenceKind, string>;

/** A suggested eval as the wizard's start: every step filled in but the bar, which is the builder's call. */
export const prefillFromProposal = (proposal: EvalProposal): NewEvalPrefill => ({
  behavior: proposal.name,
  goal: proposal.behavior,
  evidence: [
    proposal.why,
    ...proposal.evidence.map(
      (e) => `- ${EVIDENCE_LABEL[e.kind]}: ${JSON.stringify(e.text)} (${e.ref})`,
    ),
  ]
    .filter((line) => line !== '')
    .join('\n'),
  where: proposal.where,
  check: proposal.check,
  checkRule: proposal.rule,
  cases: proposal.cases,
  origin: NewEvalOrigin.Suggestion,
});
