import { OVER_BUDGET_REFUSAL, type Git, type SurveyTexts } from '../git';

/** How much of the list is kept each time it holds more than the budget. */
const KEPT = 0.75;

/**
 * The texts of `paths` at HEAD, most telling first, within a budget: `surveyTexts` reads nothing at all when the
 * files hold more than it may read, so the least telling are dropped until the rest fit. A project with many
 * large eval files is read in part, never refused.
 */
export async function readWithinBudget(
  git: Pick<Git, 'surveyTexts'>,
  repoPath: string,
  paths: readonly string[],
  budget: { readonly maxBytes: number; readonly maxTotalBytes: number },
): Promise<SurveyTexts> {
  let wanted = paths;
  for (;;) {
    const read = await git.surveyTexts(repoPath, wanted, budget);
    if (read.refused !== OVER_BUDGET_REFUSAL || wanted.length <= 1) return read;
    wanted = wanted.slice(0, Math.floor(wanted.length * KEPT));
  }
}
