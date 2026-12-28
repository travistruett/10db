import { PlanChoice } from '@10db/contracts';
import { Stack } from '@mantine/core';
import { ShowAllFold } from '../../shell/show-all-fold';
import { Markdown } from '../../conversation';
import { CardActions } from './card-actions';
import { CardSurface, type SendBackCardProps } from './card-surface';
import { decisionLine } from './decision-line';
import classes from './inbox-card.module.css';
import { useCardAnswer } from './use-card-answer';
import { useViewTaskButton } from './view-task';

/** A plan is the card's point, so it shows about thirty lines before the rest folds behind Show All. */
const PLAN_FOLD_PX = 600;

/**
 * A plan waiting for the builder before the build starts, drawn as markdown (the conversation's renderer:
 * raw HTML stays text, links are https only): they read it and either approve it or send
 * it back with a note saying what to change. Answered by its buttons, never by an Inbox key.
 */
export function PlanCard({
  item,
  header,
  note,
  onNote,
  onAnsweredElsewhere,
  framed = true,
}: SendBackCardProps) {
  const answer = useCardAnswer(item, {
    onAnswered: () => {
      onNote('');
    },
    onAnsweredElsewhere,
  });
  const viewTask = useViewTaskButton(item, !framed);

  return (
    <CardSurface framed={framed}>
      <Stack gap={framed ? 'sm' : 'md'} className={framed ? undefined : classes['content']}>
        {header}
        {item.body === '' ? null : (
          <ShowAllFold maxHeight={PLAN_FOLD_PX}>
            <div style={{ overflowWrap: 'anywhere', fontSize: 'var(--mantine-font-size-sm)' }}>
              <Markdown text={item.body} />
            </div>
          </ShowAllFold>
        )}
      </Stack>
      <CardActions
        framed={framed}
        start={[viewTask]}
        error={answer.failure}
        decision={decisionLine(item)}
        sendBack={{
          label: 'What Needs to Change in the Plan',
          buttonLabel: 'Re-plan',
          description: 'The planner gets this note and plans again.',
          note,
          onNote,
          onSend: (trimmed) => {
            answer.respond({ choice: PlanChoice.SendBack, note: trimmed });
          },
          pending: answer.pending,
        }}
        primary={{
          label: 'Start Building',
          loading: answer.pending,
          onClick: () => {
            answer.respond({ choice: PlanChoice.Approve });
          },
        }}
      />
    </CardSurface>
  );
}
