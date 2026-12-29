import { ChosenPlace, FirstChangeKind, type ChatId, type ProjectId } from '@10db/contracts';
import { z } from 'zod';
import {
  deleteAppSetting,
  getAppSetting,
  listSetting,
  readAppSetting,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { fitsBeside, HeldEdit } from './held-edits';

// The builder's last answer to a project's first-change question, kept per project so the next session
// can offer it as the default. Only the builder's own answer is remembered, never a move 10db makes.

const lastChoiceKey = (projectId: ProjectId): string => `chat-work-last-choice:${projectId}`;

/** Null before the first answer, or when what is stored is not a place the builder can answer with. */
export function readLastChoice(db: DbReader, projectId: ProjectId): ChosenPlace | null {
  return readAppSetting(db, lastChoiceKey(projectId), ChosenPlace, null);
}

/** Written in the same transaction as the place it answered. */
export function rememberChoice(ctx: WriteContext, projectId: ProjectId, place: ChosenPlace): void {
  setAppSetting(ctx, lastChoiceKey(projectId), place);
}

const askedForKey = (chatId: ChatId): string => `chat-work-asked-for:${chatId}`;

/** What made the session ask where it works; an edit when nothing was recorded. */
export function readAskedFor(db: DbReader, chatId: ChatId): FirstChangeKind {
  return readAppSetting(db, askedForKey(chatId), z.enum(FirstChangeKind), FirstChangeKind.Edit);
}

const askedBothKey = (chatId: ChatId): string => `chat-work-asked-both:${chatId}`;

/** Whether an edit and a command outside the sandbox were both refused while the question was open. */
export function readAskedBoth(db: DbReader, chatId: ChatId): boolean {
  return getAppSetting(db, askedBothKey(chatId)) === 'true';
}

/** Written when a second kind of first change joins an open question. */
export function recordAskedBoth(ctx: WriteContext, chatId: ChatId): void {
  setAppSetting(ctx, askedBothKey(chatId), 'true');
}

const heldEdits = (chatId: ChatId) => listSetting(`chat-work-held-edits:${chatId}`, HeldEdit);

/** Kept once however often it is asked: made twice, a replacement would find its text gone. */
export function holdEdit(ctx: WriteContext, chatId: ChatId, edit: HeldEdit): void {
  const { read, write } = heldEdits(chatId);
  const kept = read(ctx.tx);
  const asked = JSON.stringify(edit);
  if (kept.some((other) => JSON.stringify(other) === asked)) return;
  write(ctx, [...kept, fitsBeside(kept, edit) ? edit : { path: edit.path, change: null }]);
}

const heldEditsTakenKey = (chatId: ChatId): string => `chat-work-held-edits-taken:${chatId}`;

/**
 * The held edits, for a move to make once. `before` says an earlier take was never finished: the daemon stopped
 * while it made them, so a file may hold its change already, and making it again would change it twice.
 */
export function takeHeldEdits(
  ctx: WriteContext,
  chatId: ChatId,
): { readonly edits: HeldEdit[]; readonly before: boolean } {
  const edits = heldEdits(chatId).read(ctx.tx);
  const before = getAppSetting(ctx.tx, heldEditsTakenKey(chatId)) === true;
  if (!before && edits.length > 0) setAppSetting(ctx, heldEditsTakenKey(chatId), true);
  return { edits, before };
}

/** A new message may change what the builder wants, so what an earlier turn asked to edit is let go. */
export function forgetHeldEdits(ctx: WriteContext, chatId: ChatId): void {
  heldEdits(chatId).write(ctx, []);
  deleteAppSetting(ctx, heldEditsTakenKey(chatId));
}

/** Forgotten once the question is answered or the chat is archived, so a later question starts clean. */
export function forgetAskedFor(ctx: WriteContext, chatId: ChatId): void {
  deleteAppSetting(ctx, askedForKey(chatId));
  deleteAppSetting(ctx, askedBothKey(chatId));
  forgetHeldEdits(ctx, chatId);
}

/** Written in the transaction that asks, so the bar and the card say what the session is waiting to do. */
export function recordAskedFor(ctx: WriteContext, chatId: ChatId, kind: FirstChangeKind): void {
  setAppSetting(ctx, askedForKey(chatId), kind);
}
