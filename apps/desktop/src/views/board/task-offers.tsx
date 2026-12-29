import {
  TaskOfferAction,
  type ConversationItemDto,
  type TaskId,
  type TaskOffer,
} from '@10db/contracts';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { ShowAllFold } from '../../shell/show-all-fold';
import { chatToolResult } from '../sessions/chat-entries';
import classes from './task-drawer.module.css';
import { ActionAnswer } from './task-now';
import type { TaskAction, TaskActions } from './use-task-actions';

/** The drawer's own actions behind each one an answer can offer; a held task's Start is another action than a fresh one's. */
const KEYS_OF: Readonly<Record<TaskOfferAction, readonly string[]>> = {
  [TaskOfferAction.Retry]: ['retry'],
  [TaskOfferAction.Start]: ['start', 'start-held'],
  [TaskOfferAction.StartOver]: ['start-over'],
  [TaskOfferAction.RunNext]: ['run-next'],
  [TaskOfferAction.Reopen]: ['reopen'],
  [TaskOfferAction.Hold]: ['hold'],
  [TaskOfferAction.CancelRun]: ['cancel'],
  [TaskOfferAction.Close]: ['close'],
};

const NOTHING: readonly TaskOffer[] = [];

/**
 * What the latest answer offers to do about the task; nothing once the builder has written again. An offer was made
 * for the task as it stood: once its run has worked since, only stopping that run still means what it did.
 */
export function standingOffers(
  items: readonly ConversationItemDto[],
  taskId: TaskId,
  runWorkedAt: string | null,
): readonly TaskOffer[] {
  for (const item of items.toReversed()) {
    // A carry-on or a request for a hand-off note is 10db's line, so it ends no offer.
    if (item.kind === 'message' && item.purpose !== 'carry_on' && item.purpose !== 'handoff')
      return NOTHING;
    if (item.kind !== 'tool_call') continue;
    const result = chatToolResult(item.call);
    if (result?.kind !== 'task_offer' || result.taskId !== taskId) continue;
    if (runWorkedAt === null || Date.parse(runWorkedAt) <= Date.parse(item.createdAt))
      return result.actions;
    return result.actions.filter(({ action }) => action === TaskOfferAction.CancelRun);
  }
  return NOTHING;
}

/**
 * The buttons under an answer. Each is the drawer's own action, under the same rules and the same confirm, so one
 * the task can't take now is not drawn, and it goes once it has been taken. A retry's note is shown before it is sent.
 */
export function TaskOffers({
  offers,
  actions,
}: {
  readonly offers: readonly TaskOffer[];
  readonly actions: TaskActions;
}) {
  const all = [...actions.now, ...actions.more];
  const drawn = offers.flatMap((offer): { offer: TaskOffer; action: TaskAction }[] => {
    const action = all.find(({ key }) => KEYS_OF[offer.action].includes(key));
    return action === undefined ? [] : [{ offer, action }];
  });
  if (drawn.length === 0 && actions.answer === null) return null;
  const note = drawn.find(({ offer }) => offer.note !== undefined)?.offer.note;
  return (
    <Stack gap="xs" px="md" py="xs" className={classes['offers']} data-testid="task-offers">
      {note === undefined ? null : (
        <Box className={classes['offerNote']}>
          <ShowAllFold maxHeight={44}>
            <Text size="sm" className={classes['offerWords']}>
              {note}
            </Text>
          </ShowAllFold>
        </Box>
      )}
      <Group gap="xs" className={classes['actions']}>
        {drawn.map(({ offer, action }) => {
          const told = offer.note;
          const { retryWith } = actions;
          return (
            <Button
              key={action.key}
              size="xs"
              variant="default"
              loading={action.pending ?? false}
              disabled={(action.refusal ?? null) !== null}
              title={action.refusal ?? action.note}
              onClick={() => {
                if (told !== undefined && retryWith !== null) retryWith(told);
                else action.run();
              }}
            >
              {told === undefined ? action.label : `${action.label} With This Note`}
            </Button>
          );
        })}
      </Group>
      <ActionAnswer answer={actions.answer} />
    </Stack>
  );
}
