import { StepRole, type StepFinding, type WorkstreamStep } from '@10db/contracts';
import { Button, Group, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useNow } from '../../shell/relative';
import classes from './task-drawer.module.css';
import type { TaskHeadline } from './task-headline';
import type { TaskAction, TaskActions } from './use-task-actions';

const STEP_NAMES: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan review',
  [StepRole.Implement]: 'Build',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'Test',
};

/** The run's steps by name, filled up to the one under way, with how long that one has run. */
function StepTrack({
  steps,
  at,
}: {
  readonly steps: readonly WorkstreamStep[];
  readonly at: number;
}) {
  const now = useNow();
  const since = steps[at]?.startedAt ?? null;
  const minutes = since === null ? 0 : Math.floor((now - Date.parse(since)) / 60_000);
  return (
    <div
      className={classes['steps']}
      role="img"
      aria-label={`Step ${String(at + 1)} of ${String(steps.length)}`}
    >
      {steps.map((step, index) => (
        <div
          // A run's steps never move, so the place is the step.
          key={index}
          className={classes['stepOf']}
          {...(index < at ? { 'data-done': true } : index === at ? { 'data-now': true } : {})}
        >
          <span />
          <Text size="xs" mt={4} truncate {...(index === at ? { fw: 500 } : { c: 'dimmed' })}>
            {STEP_NAMES[step.role]}
            {index === at && minutes > 0 ? `, ${String(minutes)} min` : ''}
          </Text>
        </div>
      ))}
    </div>
  );
}

/** How many problems the top names before the rest are left to the Reviews row. */
const PROBLEMS_SHOWN = 2;

/** What a review found wrong, in its own words: the thing to read before pressing Retry. */
function Problems({ problems }: { readonly problems: readonly StepFinding[] }) {
  const rest = problems.length - PROBLEMS_SHOWN;
  return (
    <Stack gap="xs" data-testid="open-problems">
      {problems.slice(0, PROBLEMS_SHOWN).map((problem, index) => (
        <div key={index} className={classes['problem']}>
          <Text size="sm" lineClamp={4} style={{ overflowWrap: 'anywhere' }}>
            {problem.text}
          </Text>
          {problem.location === null ? null : (
            <Text size="xs" ff="monospace" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {problem.location}
            </Text>
          )}
        </div>
      ))}
      {rest > 0 ? (
        <Text size="xs" c="dimmed">
          {`${String(rest)} more under Reviews.`}
        </Text>
      ) : null}
    </Stack>
  );
}

function ActionButton({
  action,
  primary,
}: {
  readonly action: TaskAction;
  readonly primary: boolean;
}) {
  const refusal = action.refusal ?? null;
  return (
    <Tooltip
      label={refusal ?? action.note}
      disabled={refusal === null && action.note === undefined}
      withArrow
      multiline
      maw={300}
    >
      {/* A disabled button gets no pointer events, so the tooltip hangs on its wrapper. */}
      <span>
        <Button
          size="sm"
          variant={primary ? 'filled' : 'default'}
          loading={action.pending ?? false}
          disabled={refusal !== null}
          {...(refusal === null ? {} : { 'aria-description': refusal })}
          onClick={action.run}
        >
          {action.label}
        </Button>
      </span>
    </Tooltip>
  );
}

/**
 * The top of a task's Brief: where it stands in a few words, one plain sentence, what is wrong when something
 * is, and the buttons that move it on. Everything the task offers besides is in the drawer's menu.
 */
export function TaskNow({
  headline,
  problems,
  steps,
  actions,
  links = null,
}: {
  readonly headline: TaskHeadline;
  readonly problems: readonly StepFinding[];
  /** The steps of a run under way, with the one it is on; absent when none is. */
  readonly steps: { readonly all: readonly WorkstreamStep[]; readonly at: number } | null;
  readonly actions: TaskActions;
  /** What else opens from here, such as Try It, after the buttons. */
  readonly links?: ReactNode;
}) {
  const { now, retryNote, answer } = actions;
  const [noting, setNoting] = useState(false);
  return (
    <Stack gap="md" data-testid="task-now" data-color={headline.color}>
      <Stack gap={4}>
        <Text fz={18} fw={600} lh={1.3}>
          {headline.head}
        </Text>
        {headline.text === null ? null : (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {headline.text}
          </Text>
        )}
      </Stack>
      {problems.length === 0 ? null : <Problems problems={problems} />}
      {steps === null || steps.all.length < 2 ? null : (
        <StepTrack steps={steps.all} at={steps.at} />
      )}
      {noting && retryNote !== null ? (
        <Textarea
          label="Note for the Next Session"
          description="It gets the review's findings too, when a review sent the work back."
          autosize
          minRows={2}
          maxRows={6}
          maxLength={4000}
          data-autofocus
          value={retryNote.value}
          onChange={(e) => {
            retryNote.onChange(e.currentTarget.value);
          }}
        />
      ) : null}
      <Group gap="xs" className={classes['actions']}>
        {now.map((action, index) => (
          <ActionButton key={action.key} action={action} primary={index === 0} />
        ))}
        {retryNote !== null && !noting ? (
          <Button
            size="sm"
            variant="default"
            onClick={() => {
              setNoting(true);
            }}
          >
            Add a Note
          </Button>
        ) : null}
        {links}
      </Group>
      <ActionAnswer answer={answer} />
    </Stack>
  );
}

/** What the last action answered: why it was refused, or when a task put first will run. */
export function ActionAnswer({ answer }: Pick<TaskActions, 'answer'>) {
  if (answer === null) return null;
  return (
    <Text
      size="sm"
      c={answer.failed ? 'red' : 'dimmed'}
      {...(answer.failed ? { role: 'alert' } : { role: 'status' })}
    >
      {answer.text}
    </Text>
  );
}
