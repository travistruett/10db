import { ChosenPlace, FirstChangeKind, type ChatId, type ProjectId } from '@10db/contracts';
import { z } from 'zod';
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';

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

const askedForKey = (chatId: ChatId): string => `chat-work-asked-for:${chatId}`;

/** What made the session ask where it works; an edit when nothing was recorded. */
export function readAskedFor(db: DbReader, chatId: ChatId): FirstChangeKind {
  const stored = z.enum(FirstChangeKind).safeParse(getAppSetting(db, askedForKey(chatId)));
  return stored.success ? stored.data : FirstChangeKind.Edit;
}

/** Forgotten once the question is answered or the chat is archived, so a later question starts clean. */
export function forgetAskedFor(ctx: WriteContext, chatId: ChatId): void {
  deleteAppSetting(ctx, askedForKey(chatId));
}

/** Written in the transaction that asks, so the bar and the card say what the session is waiting to do. */
export function recordAskedFor(ctx: WriteContext, chatId: ChatId, kind: FirstChangeKind): void {
  setAppSetting(ctx, askedForKey(chatId), kind);
}
