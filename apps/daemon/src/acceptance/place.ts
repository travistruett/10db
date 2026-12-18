import { CriterionClass, criterionClassByTable, deferredProof } from '@10db/contracts';
import { proofNeedsHands } from './hands';

/**
 * The class the closed tables place `criterion` in, or null when none does: a criterion left to the pull request's
 * checks or to later is no one's to prove (`deferredProof`), a process is void, one only the builder can try is the
 * builder's, and one whose proof lives outside the checkout is outside. A criterion no table decides is code unless
 * the judge's repository question says otherwise (`ask.ts`).
 */
export function placeCriterion(criterion: string): CriterionClass | null {
  if (deferredProof(criterion) !== null) return null;
  const byTable = criterionClassByTable(criterion);
  if (byTable === CriterionClass.Void) return CriterionClass.Void;
  if (proofNeedsHands(criterion) !== null) return CriterionClass.Builder;
  return byTable;
}
