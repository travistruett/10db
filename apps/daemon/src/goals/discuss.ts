import { Answerer, type ChatDto, type GoalId } from '@10db/contracts';
import { getGoal, recordGoalDiscussion } from '@10db/db';
import type { ChatService } from '../chat';
import type { StateStore } from '../events';

/**
 * Discuss: a new Plan session in the goal's project that starts from the goal. The session is told which
 * goal it is about and records the link, so a task it proposes for that goal can be an addition under it.
 * Throws NotFoundError for an unknown goal.
 */
export function startGoalDiscussion(
  deps: {
    readonly state: StateStore;
    readonly chat: Pick<ChatService, 'create' | 'send' | 'open'>;
  },
  goalId: GoalId,
): ChatDto {
  const goal = getGoal(deps.state.db, goalId);
  const chat = deps.chat.create({
    projectId: goal.projectId,
    model: null,
    tabPosition: deps.chat.open().length,
    plan: true,
  });
  deps.state.write((ctx) => {
    recordGoalDiscussion(ctx, chat.id, goal.id);
  });
  // 10db's own words, whoever pressed for them.
  deps.chat.send(
    chat.conversationId,
    { text: discussionBrief(goal.title, goal.id), mentions: [], pictures: [] },
    Answerer.Builder,
  );
  return chat;
}

/** What a Discuss session is told: which goal, to read it first and to catch the builder up. */
export function discussionBrief(title: string, goalId: GoalId): string {
  return [
    // The first line names the session, so it is the goal's title alone.
    title,
    `Let's talk about this goal (${goalId}).`,
    `Read it first with the get_goal tool, then tell me in a few lines where it stands. Then ask me what I want to add, change or rethink.`,
    `A new task for this goal goes in the plan as additions with goalId ${goalId}; tasks that belong to no goal stay loose tasks.`,
  ].join('\n\n');
}
