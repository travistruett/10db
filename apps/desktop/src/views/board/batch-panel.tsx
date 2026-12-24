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
import { Alert, Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useAbandonBatch, useShipBatch } from '../../daemon/queries';
import { FAILURE_LABELS } from './batch-labels';
import { abandonNote } from './batch/abandon-note';
import { AddFixTask } from './batch/add-fix-task';
import { CopyName } from './copy-name';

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

/** Whether there is anything about a batch besides its branch's name: a folder, a failed ship, or what to do with it. */
export function batchHasMore(batch: BatchDto): boolean {
  return (
    batch.passId != null ||
    batch.worktreePath !== null ||
    batch.failure !== null ||
    batch.state === B.Open ||
    batch.state === B.Failed
  );
}

/**
 * Where a task's work ships, under its branch's name: its folder, why a ship failed and what the builder can do
 * about it. The pull request opens from the top of the drawer and is not repeated here.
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
      {path === null ? null : (
        <Group gap={4} wrap="nowrap">
          <Text size="xs" ff="monospace" c="dimmed" truncate title={path}>
            {path}
          </Text>
          <CopyName name={path} what="Worktree Path" />
        </Group>
      )}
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
