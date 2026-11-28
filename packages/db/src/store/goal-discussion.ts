import { GoalId, type ChatId, type ShapeId } from '@10db/contracts';
import type { Json } from '../json';
import { getAppSetting, setAppSetting } from './settings';
import { planIdOfChat } from './shapes';
import type { DbReader, WriteContext } from './store';

/** The app setting that records which goal a session was started to discuss. */
const discussionKey = (shapeId: ShapeId): string => `goal-discussion.${shapeId}`;

/**
 * Records that this session was started to discuss the goal. It is not a `shape_links` row: that
 * table says which session made a goal, and a discussed goal was made elsewhere.
 */
export function recordGoalDiscussion(ctx: WriteContext, chatId: ChatId, goalId: GoalId): void {
  setAppSetting(ctx, discussionKey(planIdOfChat(chatId)), goalId satisfies Json);
}

/**
 * The goal the plan's session was started to discuss, or null for any other. A chat's plan has an id
 * of its own from the chat's, so the link can be recorded before the plan exists.
 */
export function discussedGoalOfPlan(db: DbReader, shapeId: ShapeId): GoalId | null {
  const stored = getAppSetting(db, discussionKey(shapeId));
  const parsed = GoalId.safeParse(stored);
  return parsed.success ? parsed.data : null;
}
