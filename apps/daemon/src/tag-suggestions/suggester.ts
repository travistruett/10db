import type { ProjectId } from '@10db/contracts';
import type { Logger } from '../log';
import {
  readTags,
  tagsQuestion,
  type AskedRecord,
  type SuggestedTags,
  type TagChoices,
} from './question';

/** A question ready to be put to the project's own account, or why that account can't take one. */
export type TagQuestion =
  | {
      readonly kind: 'ready';
      readonly ask: (
        prompt: string,
        opts: { readonly signal?: AbortSignal; readonly timeoutMs: number },
      ) => Promise<string>;
    }
  | { readonly kind: 'declined'; readonly reason: 'no_account' | 'failed' };

/** What each record was filed under, by its place in the list, or why nothing was, in words. */
export type TagSuggester = (
  projectId: ProjectId,
  records: readonly AskedRecord[],
  choices: TagChoices,
  signal?: AbortSignal,
) => Promise<ReadonlyMap<number, SuggestedTags> | string>;

/** A page of records takes a mid-size model about 20 seconds; past this it is not coming. */
const ASK_MS = 90_000;

/**
 * Asks a model of the project's own account what records are about: one question for all of them, on whichever kind of
 * account the project runs. Nothing is stored; the builder decides what becomes of an answer.
 */
export function createTagSuggester(deps: {
  readonly question: (projectId: ProjectId) => TagQuestion;
  readonly log: Logger;
}): TagSuggester {
  return async (projectId, records, choices, signal) => {
    if (records.length === 0) return new Map();
    const question = deps.question(projectId);
    if (question.kind === 'declined')
      return question.reason === 'no_account'
        ? 'The project’s account can’t take a question now: it is signed out, paused or out of usage.'
        : 'The project’s account can’t start a session now.';
    try {
      const reply = await question.ask(tagsQuestion(records, choices), {
        timeoutMs: ASK_MS,
        ...(signal === undefined ? {} : { signal }),
      });
      const read = readTags(reply, records, choices);
      if (read !== null) return read;
      deps.log.warn({ projectId, reply: reply.slice(0, 500) }, 'could not read the suggested tags');
    } catch (error) {
      if (signal?.aborted !== true)
        deps.log.warn({ err: error, projectId }, 'could not ask for suggested tags');
    }
    return 'No suggestions came back. Try again in a moment.';
  };
}
