import { ShapeToolName, type ProjectId } from '@10db/contracts';
import { listPrinciples, type DbReader } from '@10db/db';
import { UNKNOWN_WORK } from './matching';
import { CONTEXT_PACK_BUDGET_TOKENS, packKnowledge } from './pack';
import { renderLeftOut, renderRules } from './render';

/**
 * The standing rules a Plan conversation starts with (spec §9): the builder-wide and the project's
 * policies, then heuristics, packed and worded as a lane gets them. No area applies to a
 * conversation, so area principles stay out; the session finds them with `find_records`. Empty when
 * no rule applies. A chat's agent talks to the builder, so it is told the keys and ids are 10db's references and
 * never to be quoted (`quotable: false`); a Radar run cites ids to name what is already decided.
 */
export function principlesBrief(db: DbReader, projectId: ProjectId, quotable = true): string {
  const pack = packKnowledge({
    // A conversation has no task yet, and may plan, build or review.
    work: UNKNOWN_WORK,
    principles: listPrinciples(db, { projectId }),
    rankedPrinciples: [],
    decisions: [],
    ranked: [],
    budgetTokens: CONTEXT_PACK_BUDGET_TOKENS,
  });
  const rules = renderRules(pack);
  if (rules.length === 0) return '';
  return [
    quotable
      ? "The builder's standing rules for this project. Follow the policies and prefer the heuristics; cite one by its id."
      : "The builder's standing rules for this project. Follow the policies and prefer the heuristics. The bracketed keys and the braces after each rule are 10db's references: never quote or name them to the builder, say what the rule asks instead.",
    ...rules,
    ...renderLeftOut(pack.leftOut, pack.dropped, ShapeToolName.FindRecords),
  ].join('\n');
}
