import {
  BatchState,
  endedOnBranch,
  isSettled,
  latestPerTask,
  LEFT_OUT_NOTICE_KEY,
  shipReadiness,
  ShipReadiness,
  WorkstreamState,
  type BatchDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Code,
  CopyButton,
  Group,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useAbandonBatch, useShipBatch } from '../../daemon/queries';
import { FAILURE_LABELS } from './batch-labels';
import { abandonNote } from './batch/abandon-note';
import { AddFixTask } from './batch/add-fix-task';

const B = BatchState;

/** `A`, `A and B`, `A, B and C`. */
function joinNames(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

export interface BatchPanelProps {
  readonly batch: BatchDto;
  /** Every workstream, so the batch's members decide whether it can ship anyway. */
  readonly workstreams: readonly WorkstreamSummaryDto[];
  /** The project's gate command, named beside a failed gate's exit code. */
  readonly gateCommand: string | null;
  /** The batch is a separate copy of a project that delivers locally, not a pull request's worktree. */
  readonly localCopy?: boolean | undefined;
  /** Opens the Workbench, from a Workbench pass's batch. */
  readonly onOpenWorkbench?: (() => void) | undefined;
}

/**
 * Where a task's work ships: its branch, why a ship failed and what the builder can do about it. The
 * pull request link is on the drawer's status line, beside the CI link, and is not repeated here.
 */
export function BatchPanel({
  batch,
  workstreams,
  gateCommand,
  localCopy = false,
  onOpenWorkbench,
}: BatchPanelProps) {
  const ship = useShipBatch();
  const abandon = useAbandonBatch();
  const [fixOpen, fix] = useDisclosure(false);
  const members = latestPerTask(workstreams.filter((w) => w.batchId === batch.id));
  // A run held on its branch for a question or plan leaves the batch by itself: it blocks nothing.
  const readiness = shipReadiness(
    members
      .filter((w) => !(endedOnBranch(w) && w.nextAction.kind !== 'builder_review'))
      .map((w) => w.state),
  );
  const failed = batch.state === B.Failed;
  const canShipAnyway =
    batch.state === B.Open &&
    readiness === ShipReadiness.ShipAnyway &&
    members.some((w) => !isSettled(w.state));
  // Ship anyway ships the branch as it stands, so a failed task's commits go in the pull request
  // unless Ship without it already reverted them.
  const shipsFailed = members
    .filter((w) => w.state === WorkstreamState.Failed && w.notice?.key !== LEFT_OUT_NOTICE_KEY)
    .map((w) => w.taskTitle);
  const canAbandon = batch.state === B.Open || failed;
  const path = batch.worktreePath;
  // A fix task joins a separate copy's batch; the shared batch takes tasks through the sheet. A batch
  // is a separate copy while it has a worktree. A local copy takes one only after it fails: while it is
  // open, a run that failed is retried instead.
  const canAddFix = path !== null && (localCopy ? failed : canAbandon);
  const note = abandonNote(batch, workstreams);
  const error = ship.error ?? abandon.error;
  // Each action clears the other's error first, so the panel shows only the latest action's refusal.
  const shipBatch = () => {
    abandon.reset();
    ship.mutate(batch.id);
  };
  const abandonBatch = () => {
    ship.reset();
    abandon.mutate(batch.id);
  };
  const exit = batch.gateExitCode;

  // A pass's batch ships when its pass closes and is abandoned with it; the Workbench acts on it.
  if (batch.passId != null)
    return (
      <Stack gap="xs" aria-label="Delivery" role="group" align="flex-start">
        {batch.branch ? <Code>{batch.branch}</Code> : null}
        <Text size="xs" c="dimmed">
          It ships when the UI Workbench pass closes, and is abandoned with it.
        </Text>
        {onOpenWorkbench ? (
          <Button size="xs" variant="default" onClick={onOpenWorkbench}>
            Open UI Workbench
          </Button>
        ) : null}
      </Stack>
    );

  return (
    <Stack gap="xs" aria-label="Delivery" role="group">
      <Group gap="xs" wrap="nowrap">
        {batch.branch ? (
          // The branch is a slug of the title; a long one is cut with an ellipsis, whole in its tooltip.
          <Code
            title={batch.branch}
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {batch.branch}
          </Code>
        ) : null}
        {path ? (
          <CopyButton value={path}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? 'Copied' : `Copy worktree path: ${path}`} withArrow>
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color={copied ? 'green' : 'gray'}
                  aria-label="Copy worktree path"
                  onClick={copy}
                >
                  {copied ? (
                    <IconCheck size={16} stroke={1.5} />
                  ) : (
                    <IconCopy size={16} stroke={1.5} />
                  )}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        ) : null}
      </Group>
      {batch.failure ? (
        <Stack gap={2}>
          <Text size="sm" c="red">
            {`Not shipped: ${FAILURE_LABELS[batch.failure].charAt(0).toLowerCase()}${FAILURE_LABELS[batch.failure].slice(1)}`}
          </Text>
          {exit !== null && gateCommand ? (
            <Text size="xs" c="dimmed">{`${gateCommand} exited with code ${String(exit)}`}</Text>
          ) : null}
          {batch.gateLogPath ? (
            <Anchor size="xs" href={`file://${batch.gateLogPath}`} title={batch.gateLogPath}>
              Gate Log
            </Anchor>
          ) : null}
        </Stack>
      ) : null}
      {failed || canShipAnyway || canAddFix || canAbandon ? (
        <Group gap="xs">
          {failed ? (
            <Button size="xs" loading={ship.isPending} onClick={shipBatch}>
              Retry
            </Button>
          ) : null}
          {canShipAnyway ? (
            <Button size="xs" variant="light" loading={ship.isPending} onClick={shipBatch}>
              Ship Anyway
            </Button>
          ) : null}
          {canAddFix ? (
            <Button size="xs" variant="light" onClick={fix.open}>
              Add a Fix Task
            </Button>
          ) : null}
          {canAbandon ? (
            <Button
              size="xs"
              variant="default"
              color="red"
              loading={abandon.isPending}
              disabled={note.refusal !== null}
              onClick={abandonBatch}
            >
              Abandon
            </Button>
          ) : null}
        </Group>
      ) : null}
      {canShipAnyway && shipsFailed.length > 0 ? (
        <Text size="xs" c="dimmed">
          {`Ship anyway puts the commits of ${joinNames(shipsFailed)}, which failed, in the pull request.`}
        </Text>
      ) : null}
      {canAbandon ? (
        <Text size="xs" c="dimmed">
          {note.line}
        </Text>
      ) : null}
      {error ? (
        <Alert color="red" variant="light">
          {error.message}
        </Alert>
      ) : null}
      {canAddFix ? (
        <AddFixTask
          batch={batch}
          workstreams={workstreams}
          localCopy={localCopy}
          opened={fixOpen}
          onClose={fix.close}
        />
      ) : null}
    </Stack>
  );
}
