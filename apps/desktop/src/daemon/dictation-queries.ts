import { DictationTidyDto, type DictationTidyInput, type ProjectId } from '@10db/contracts';
import { readJson } from './client';
import { useDaemon } from './provider';

/** Asks a project's account about dictated text; `signal` gives the request up. */
export type TidyAsk = (input: DictationTidyInput, signal: AbortSignal) => Promise<DictationTidyDto>;

/** Undefined where there is no project, whose composer doesn't ask. */
export function useDictationTidy(projectId: ProjectId | null | undefined): TidyAsk | undefined {
  const { client } = useDaemon();
  if (projectId === null || projectId === undefined) return undefined;
  return async (input, signal) =>
    readJson(
      await client.projects[':projectId'].dictation.tidy.$post(
        { param: { projectId }, json: input },
        { init: { signal } },
      ),
      DictationTidyDto,
    );
}
