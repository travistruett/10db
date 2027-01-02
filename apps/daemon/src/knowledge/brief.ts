import { ShapeToolName, WorkStage, type ProjectId } from '@10db/contracts';
import { listPrinciples, type DbReader } from '@10db/db';
import { UNKNOWN_WORK } from './matching';
import { CONTEXT_PACK_BUDGET_TOKENS, packKnowledge } from './pack';
import { renderLeftOut, renderRules, ruleBullet } from './render';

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

/**
 * The rules the builder keeps for every project, as the file their own sessions outside 10db load: the rules a
 * lane's pack would hold, in its order and budget. Such a session may plan, build, review or do none of these, so a rule
 * for any stage is in, with its stage said. No rule carries its key or id, which are nearly half the tokens and which the
 * session finds with a search when it changes one. Null when there is no rule to load.
 */
export function everyProjectRules(db: DbReader): string | null {
  const { policies, heuristics, leftOut, dropped } = packKnowledge({
    work: { ...UNKNOWN_WORK, stages: Object.values(WorkStage) },
    principles: listPrinciples(db, { projectId: null }),
    rankedPrinciples: [],
    decisions: [],
    ranked: [],
    budgetTokens: CONTEXT_PACK_BUDGET_TOKENS,
  });
  if (policies.length + heuristics.length === 0) return null;
  return [
    '# Rules for every project',
    '',
    "The builder's standing rules, from 10db's Knowledge (All Projects). Where a project's own instructions say otherwise, those win. 10db writes this file, so change a rule in 10db, not here.",
    ...(policies.length > 0 ? ['', 'Follow these:', '', ...policies.map(ruleBullet)] : []),
    ...(heuristics.length > 0 ? ['', 'Prefer these:', '', ...heuristics.map(ruleBullet)] : []),
    ...['', ...renderLeftOut(leftOut, dropped, "10db-builder's tendb_read (command knowledge)")],
  ].join('\n');
}
