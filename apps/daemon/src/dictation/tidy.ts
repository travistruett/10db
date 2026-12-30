import type { DictationTidyDto, DictationTidyInput, ProjectId } from '@10db/contracts';
import { getProject, type DbReader } from '@10db/db';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import { projectWords } from './project-words';
import { createRepoNames, type RepoReader } from './repo-names';
import { spellWords } from './spell-words';
import { checkTidied, readAnswer, tidyPrompt } from './tidy-prompt';

/** How long the model has: the text is already in the draft, waiting to be sent. */
const TIDY_TIMEOUT_MS = 12_000;

/** A question ready to be put to the project's own account, or why that account can't take one. */
export type DictationQuestion =
  | {
      readonly kind: 'ready';
      readonly ask: (
        prompt: string,
        opts: { readonly signal?: AbortSignal; readonly timeoutMs: number },
      ) => Promise<string>;
    }
  | { readonly kind: 'declined' };

export type DictationTidy = (
  projectId: ProjectId,
  input: DictationTidyInput,
  signal?: AbortSignal,
) => Promise<DictationTidyDto>;

const Outcome = {
  Off: 'off',
  Declined: 'declined',
  Failed: 'failed',
  Aborted: 'aborted',
  Refused: 'refused',
  Tidied: 'tidied',
} as const;
type Outcome = (typeof Outcome)[keyof typeof Outcome];

/**
 * Spells dictated text as the project does, then asks the project's own account to tidy it. The second
 * step only adds: however it ends, the spelled words come back. The log never holds the text or the terms.
 */
export function createDictationTidy(deps: {
  readonly db: DbReader;
  readonly git: RepoReader;
  readonly clock: Pick<Clock, 'now' | 'setTimeout'>;
  readonly question: (projectId: ProjectId) => DictationQuestion;
  readonly log: Logger;
}): DictationTidy {
  const repoNames = createRepoNames(deps);
  const ask = async (
    projectId: ProjectId,
    words: string,
    terms: readonly string[],
    signal: AbortSignal | undefined,
  ): Promise<{ readonly outcome: Outcome; readonly tidied: string | null }> => {
    try {
      const question = deps.question(projectId);
      if (question.kind === 'declined') return { outcome: Outcome.Declined, tidied: null };
      const { repoPath } = getProject(deps.db, projectId);
      const names = new Set([...terms, ...(await repoNames(projectId, repoPath))]);
      const answer = await question.ask(tidyPrompt(words, [...names]), {
        timeoutMs: TIDY_TIMEOUT_MS,
        ...(signal === undefined ? {} : { signal }),
      });
      const read = readAnswer(answer);
      const tidied = read === null ? null : checkTidied(words, read);
      return { outcome: tidied === null ? Outcome.Refused : Outcome.Tidied, tidied };
    } catch {
      // The error is dropped: a harness's message can quote the prompt.
      const outcome = signal?.aborted === true ? Outcome.Aborted : Outcome.Failed;
      return { outcome, tidied: null };
    }
  };

  return async (projectId, { text, tidy }, signal) => {
    const started = deps.clock.now().getTime();
    const terms = projectWords(deps.db, projectId);
    // Without the model the words can be sent unread, so only exact names are taken.
    const words = spellWords(text, terms, { nearMisses: tidy });
    const { outcome, tidied } = tidy
      ? await ask(projectId, words, terms, signal)
      : { outcome: Outcome.Off, tidied: null };
    const ms = deps.clock.now().getTime() - started;
    deps.log.info({ projectId, outcome, ms }, 'dictation tidied');
    return { words, tidied };
  };
}
