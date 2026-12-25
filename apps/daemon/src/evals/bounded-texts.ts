import { OVER_BUDGET_REFUSAL, type Git, type SurveyTexts } from '../git';
import type { AssessFile } from './assess-prompt';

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

/** The files of `paths` that were read, in their order, each cut to its first lines and each line to a length. */
export function assessFilesOf(
  paths: readonly string[],
  texts: SurveyTexts['texts'],
  limits: { readonly maxLines: number; readonly maxLineChars: number },
): AssessFile[] {
  const cut = (line: string): string =>
    line.length > limits.maxLineChars ? `${line.slice(0, limits.maxLineChars - 1)}…` : line;
  return paths.flatMap((path): AssessFile[] => {
    const text = texts.get(path);
    if (text === undefined) return [];
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return [{ path, lines: lines.slice(0, limits.maxLines).map(cut) }];
  });
}
