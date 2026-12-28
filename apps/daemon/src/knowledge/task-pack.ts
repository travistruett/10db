import type { DecisionId, PrincipleId, ProjectId } from '@10db/contracts';
import {
  listDecisions,
  listPrinciples,
  searchDecisionIds,
  searchPrincipleIds,
  type DbReader,
} from '@10db/db';
import type { Work } from './matching';
import {
  CONTEXT_PACK_BUDGET_TOKENS,
  PACK_SEARCH_LIMIT,
  packKnowledge,
  type KnowledgePack,
} from './pack';

/**
 * The search hits for the task's words among the principles and among the decisions, best first. An index the
 * startup check could not rebuild throws here; with no hits the pack falls back to its order without them (the
 * area's records, then the newest) instead of failing the session's briefing, so no caller needs to know
 * the index is broken.
 */
function rankedFor(
  db: DbReader,
  projectId: ProjectId,
  query: string,
): { readonly principles: PrincipleId[]; readonly decisions: DecisionId[] } {
  const orNone = <T>(search: () => T[]): T[] => {
    try {
      return search();
    } catch {
      return [];
    }
  };
  const q = { projectId, query, limit: PACK_SEARCH_LIMIT };
  return {
    principles: orNone(() => searchPrincipleIds(db, q)),
    decisions: orNone(() => searchDecisionIds(db, q)),
  };
}

/** What a task's briefing holds of the project's knowledge: the one read behind it and What Applies Here. */
export function packForTask(
  db: DbReader,
  projectId: ProjectId,
  work: Work,
  budgetTokens: number = CONTEXT_PACK_BUDGET_TOKENS,
): KnowledgePack {
  const ranked = rankedFor(db, projectId, work.text);
  return packKnowledge({
    work,
    principles: listPrinciples(db, { projectId }),
    rankedPrinciples: ranked.principles,
    decisions: listDecisions(db, { projectId }),
    ranked: ranked.decisions,
    budgetTokens,
  });
}
