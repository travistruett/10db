import {
  AcceptanceVerdict,
  CriterionVerifier,
  reviewRounds,
  Verdict,
  WorkstreamState,
  type CriterionMark,
  type OpenCheckDto,
  type TaskDto,
} from '@10db/contracts';
import { Button, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconCircle, IconCircleCheck, IconCircleX } from '@tabler/icons-react';
import { useOpenChecks } from '../../daemon/open-check-queries';
import type { RunWithSteps } from '../../daemon/run-steps';
import { criterionLead } from './criterion-lead';
import { criterionMarkLabel } from './criterion-mark-label';
import { SuggestedCriteriaList } from './suggested-criteria';
import classes from './task-drawer.module.css';
import type { SuggestedCriteria } from './use-suggested-criteria';

/** Who has to check a criterion, said beside it only when that is not a reviewer: the builder, or nobody can. */
function whoChecks(mark: CriterionMark | undefined): string | null {
  if (mark?.verifier === CriterionVerifier.Builder) return 'Yours to check';
  return mark?.verifier === CriterionVerifier.Nobody ? 'Nobody can check it' : null;
}

/** What the last review said of the criteria as a whole; null before one has. */
function reviewed(run: RunWithSteps | undefined): 'passed' | 'refused' | null {
  const last = reviewRounds(run?.steps ?? []).find((round) => round.role !== 'plan_review');
  if (last === undefined) return null;
  return last.result.verdict === Verdict.Reject ? 'refused' : 'passed';
}

/** What a merged change left open of a criterion, and what was found: a review that passed does not make it met. */
function openLine(check: OpenCheckDto): string {
  const what = check.verdict === AcceptanceVerdict.NotMet ? 'Not met' : 'Not confirmed';
  return `${what}: ${check.found}`;
}

/**
 * What must be true when the task is done, as a list to tick off: an open ring until a review accepts it. Each is
 * read by its claim, with the detail after it dimmed.
 */
function Criteria({
  task,
  run,
}: {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
}) {
  const review = reviewed(run);
  // Whose a criterion is to check matters once there is work to check it on.
  const built = review !== null || run?.state === WorkstreamState.Done;
  const checks = task.acceptanceCriteria.map((line) =>
    built ? whoChecks(task.criterionMarks.find((mark) => mark.criterion === line)) : null,
  );
  // One checker for all of them is said once, over the list.
  const all = checks.every((who) => who === checks[0]) ? (checks[0] ?? null) : null;
  const left = useOpenChecks(task.id, task.workstreamId !== null).data ?? [];
  // One the builder checks, or nobody can, already says so.
  const open = task.acceptanceCriteria.map((line, index) =>
    checks[index] === null ? left.find((check) => check.criterion === line) : undefined,
  );
  const openCount = open.filter((check) => check !== undefined).length;
  const allNotMet = open.every(
    (check) => check === undefined || check.verdict === AcceptanceVerdict.NotMet,
  );
  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="sm">
        <Text size="sm" fw={500}>
          Acceptance criteria
        </Text>
        {all !== null ? (
          <Text size="xs" c="dimmed">
            {all}
          </Text>
        ) : openCount > 0 ? (
          <Text size="xs" c="orange">
            {`${String(openCount)} of ${String(open.length)} ${allNotMet ? 'not met' : 'not confirmed'}`}
          </Text>
        ) : review === null ? null : (
          <Text size="xs" c={review === 'passed' ? 'green' : 'dimmed'}>
            {review === 'passed' ? 'Review passed' : 'Review sent it back'}
          </Text>
        )}
      </Group>
      <Stack component="ul" gap={0} p={0} m={0} aria-label="Acceptance criteria">
        {task.acceptanceCriteria.map((line, index) => {
          const mark = task.criterionMarks.find((m) => m.criterion === line);
          const who = checks[index] ?? null;
          // A review accepts what it could check; what waits on the builder stays open.
          const check = open[index];
          const accepted = review === 'passed' && who === null && check === undefined;
          const { claim, detail } = criterionLead(line);
          return (
            <li key={`${String(index)}:${line}`} className={classes['promise']}>
              <Tooltip
                label={mark === undefined ? '' : `${criterionMarkLabel(mark)}. ${mark.why}`}
                disabled={mark === undefined}
                withArrow
                multiline
                maw={280}
              >
                <span className={classes['mark']} aria-hidden>
                  {check !== undefined ? (
                    <IconCircleX size={16} stroke={1.75} color="var(--mantine-color-orange-text)" />
                  ) : accepted ? (
                    <IconCircleCheck
                      size={16}
                      stroke={1.75}
                      color="var(--mantine-color-green-text)"
                    />
                  ) : (
                    <IconCircle size={16} stroke={1.75} color="var(--mantine-color-dimmed)" />
                  )}
                </span>
              </Tooltip>
              <Text size="sm" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {claim}
                {detail === '' ? null : (
                  <Text span inherit c="dimmed">
                    {detail}
                  </Text>
                )}
                {who === null || all !== null ? null : (
                  <Text span size="xs" c="dimmed" ml={8}>
                    {who}
                  </Text>
                )}
                {check === undefined ? null : (
                  <Text span display="block" size="xs" c="dimmed">
                    {openLine(check)}
                  </Text>
                )}
              </Text>
            </li>
          );
        })}
      </Stack>
    </Stack>
  );
}

/** A task that says nothing of what done means: why that matters, and the two ways to say it. */
function NoCriteria({
  suggested,
  onSuggest,
  onWrite,
}: {
  readonly suggested: SuggestedCriteria;
  readonly onSuggest: () => void;
  readonly onWrite: () => void;
}) {
  return (
    <Stack gap="xs" data-testid="no-criteria">
      <Text size="sm" fw={500}>
        Acceptance criteria
      </Text>
      {suggested.lines.length > 0 ? null : suggested.coming !== null ? (
        <Text size="sm" c="dimmed" role="status">
          {suggested.coming}
        </Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            None yet. The agent works until each one holds and a reviewer checks it, so without any,
            both of them guess what you want.
          </Text>
          <Group gap="xs" mt={4}>
            <Button
              size="sm"
              variant="default"
              disabled={suggested.refusal !== null}
              {...(suggested.refusal === null ? {} : { title: suggested.refusal })}
              onClick={onSuggest}
            >
              Suggest Some
            </Button>
            <Button size="sm" variant="subtle" color="gray" onClick={onWrite}>
              Write Them
            </Button>
          </Group>
        </>
      )}
    </Stack>
  );
}

/**
 * What must be true when the task is done: its criteria, the ones its chat suggests, and for an open task with
 * neither, a way to get some.
 */
export function TaskCriteria({
  task,
  run,
  suggested,
  onSuggest,
  onWrite,
}: {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
  readonly suggested: SuggestedCriteria;
  readonly onSuggest: () => void;
  readonly onWrite: () => void;
}) {
  const none = task.acceptanceCriteria.length === 0;
  if (none && !suggested.open) return null;
  return (
    <Stack gap={none ? 'xs' : 'lg'}>
      {none ? (
        <NoCriteria suggested={suggested} onSuggest={onSuggest} onWrite={onWrite} />
      ) : (
        <Criteria task={task} run={run} />
      )}
      <SuggestedCriteriaList suggested={suggested} title={none ? null : 'Suggested additions'} />
    </Stack>
  );
}
