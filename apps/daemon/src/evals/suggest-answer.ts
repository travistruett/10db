import {
  BriefPath,
  EvalCheckKind,
  MAX_SUGGESTED_EVALS,
  type EvalProposal,
  type EvalSuggestResult,
} from '@10db/contracts';
import { z } from 'zod';
import { modelJson } from '../folders';
import type { Signal } from './proposal-signals';
import type { WizardQuestion } from './suggest-prompt';

/** The questions the wizard asks, one per step that offers a suggestion. */
export type SuggestKind = WizardQuestion['kind'];

/** What the answer made of: the usable part, or why nothing is shown. */
export type SuggestAnswer =
  | { readonly ok: true; readonly answer: Extract<EvalSuggestResult, { ok: true }>['answer'] }
  | { readonly ok: false; readonly reason: string };

/** One line with no control character, so an accepted suggestion can never be refused by the New Eval request. */
const line = (max: number, min = 0) =>
  z
    .string()
    .transform((text) => text.replaceAll(/[\p{Cc}\s]+/gu, ' ').trim())
    .pipe(z.string().min(min).max(max));

const Tighten = z.object({ behavior: line(600, 1) });
const Case = z.object({ input: line(1000, 1), expected: line(600, 1), reason: line(300) });
const Cases = z.object({ cases: z.array(Case).min(1).max(10) });
const Check = z.object({ check: z.enum(EvalCheckKind), rule: line(400) });

const Proposal = z.object({
  name: line(150, 1),
  behavior: line(600, 1),
  why: line(300),
  evidence: z.array(z.string()),
  where: z.array(z.string()).catch([]),
  check: z.enum(EvalCheckKind),
  rule: line(400),
  cases: z.array(Case).max(5).catch([]),
});
/** Each eval is read on its own, so one malformed suggestion doesn't lose the others. */
const Proposals = z.object({ evals: z.array(z.unknown()) });

const MAX_EVIDENCE = 4;
const MAX_WHERE = 10;

const UNUSABLE = "The model's answer could not be used, so nothing changed.";

/**
 * Reads a model's reply to one wizard question: the JSON from the first `{` to the last `}`, checked against
 * the shape that question asks for. A reply with no JSON, a missing or oversized field, or no case at all
 * shows nothing.
 */
export function parseSuggestAnswer(kind: SuggestKind, reply: string): SuggestAnswer {
  const json = modelJson(reply);
  switch (kind) {
    case 'tighten': {
      const parsed = Tighten.safeParse(json);
      return parsed.success
        ? { ok: true, answer: { kind, behavior: parsed.data.behavior } }
        : { ok: false, reason: UNUSABLE };
    }
    case 'cases': {
      const parsed = Cases.safeParse(json);
      return parsed.success
        ? { ok: true, answer: { kind, cases: parsed.data.cases } }
        : { ok: false, reason: UNUSABLE };
    }
    case 'check': {
      const parsed = Check.safeParse(json);
      return parsed.success
        ? { ok: true, answer: { kind, check: parsed.data.check, rule: parsed.data.rule } }
        : { ok: false, reason: UNUSABLE };
    }
  }
}

/**
 * Reads a model's suggested evals against what it was shown: evidence is the ids of `signals`, answered in the
 * project's own words, and a path is one of `shown`, the files the model was told of. An eval that names no real evidence is left out, and
 * one that names no real path takes its evidence's.
 */
export function parseProposals(
  reply: string,
  signals: readonly Signal[],
  shown: ReadonlySet<string>,
): SuggestAnswer {
  const parsed = Proposals.safeParse(modelJson(reply));
  if (!parsed.success) return { ok: false, reason: UNUSABLE };
  const byId = new Map(signals.map((s) => [s.id, s]));
  const evals = parsed.data.evals.flatMap((raw): EvalProposal[] => {
    const one = Proposal.safeParse(raw);
    if (!one.success) return [];
    const { evidence, where, ...draft } = one.data;
    const cited = [...new Set(evidence)].flatMap((id) => byId.get(id) ?? []).slice(0, MAX_EVIDENCE);
    if (cited.length === 0) return [];
    const named = where.filter((path) => shown.has(path));
    const paths = named.length > 0 ? named : cited.flatMap((s) => s.paths);
    return [
      {
        ...draft,
        evidence: cited.map(({ kind, text, ref }) => ({ kind, text, ref })),
        where: [...new Set(paths)]
          .filter((path) => BriefPath.safeParse(path).success)
          .slice(0, MAX_WHERE),
      },
    ];
  });
  // Evals that all failed their checks are an unusable answer, not a project with nothing to test.
  if (evals.length === 0 && parsed.data.evals.length > 0) return { ok: false, reason: UNUSABLE };
  // The page tells suggestions apart by name.
  const named = [...new Map(evals.toReversed().map((e) => [e.name, e])).values()].toReversed();
  return { ok: true, answer: { kind: 'evals', evals: named.slice(0, MAX_SUGGESTED_EVALS) } };
}
