import { ChosenPlace, type ProjectId } from '@10db/contracts';
import { getAppSetting, setAppSetting, type DbReader, type WriteContext } from '@10db/db';

// The builder's last answer to a project's first-change question, kept per project so the next session
// can offer it as the default. Only the builder's own answer is remembered, never a move 10db makes.

const lastChoiceKey = (projectId: ProjectId): string => `chat-work-last-choice:${projectId}`;

/** Null before the first answer, or when what is stored is not a place the builder can answer with. */
export function readLastChoice(db: DbReader, projectId: ProjectId): ChosenPlace | null {
  const stored = ChosenPlace.safeParse(getAppSetting(db, lastChoiceKey(projectId)));
  return stored.success ? stored.data : null;
}

/** Written in the same transaction as the place it answered. */
export function rememberChoice(ctx: WriteContext, projectId: ProjectId, place: ChosenPlace): void {
  setAppSetting(ctx, lastChoiceKey(projectId), place);
}
