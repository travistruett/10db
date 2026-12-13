import type { ShapeId, ShapeMergedTaskDto, ShapeProposalDto } from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useSplitShapeTask } from '../../../daemon/shape-queries';
import { FormModal } from '../../../shell/form-modal';

type GoalProposal = Extract<ShapeProposalDto, { kind: 'goal' }>;

const LIST = new Intl.ListFormat('en');

/** The plan's tasks a merged task was made from, as “A” and “B”. */
function namesOf(goal: GoalProposal, merged: ShapeMergedTaskDto): string {
  return LIST.format(
    merged.keys.map((key) => `“${goal.body.tasks.find((t) => t.key === key)?.title ?? key}”`),
  );
}

/**
 * On an accepted goal: which of its plan tasks are one task on the Board, with Split Back while
 * nothing has started it. The daemon refuses in words once it has; they show in the confirm.
 */
export function MergedTasks({
  shapeId,
  goal,
}: {
  readonly shapeId: ShapeId;
  readonly goal: GoalProposal;
}) {
  const [target, setTarget] = useState<ShapeMergedTaskDto | null>(null);
  const split = useSplitShapeTask(shapeId);
  const close = () => {
    split.reset();
    setTarget(null);
  };
  return (
    <>
      {goal.converted?.merged?.map((merged) => (
        <Group key={merged.taskId} gap={8} wrap="nowrap" justify="space-between" px={12} py={4}>
          <Text fz={12} c="dimmed">{`One task on the Board: ${namesOf(goal, merged)}`}</Text>
          {merged.canSplit ? (
            <Button
              variant="default"
              size="compact-xs"
              style={{ flex: 'none' }}
              onClick={() => {
                setTarget(merged);
              }}
            >
              Split Back
            </Button>
          ) : null}
        </Group>
      ))}
      <FormModal
        opened={target !== null}
        onClose={close}
        title="Split Back"
        size="md"
        error={split.error?.message ?? null}
        actions={
          <>
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button
              loading={split.isPending}
              onClick={() => {
                if (target) split.mutate(target.taskId, { onSuccess: close });
              }}
            >
              Split Back
            </Button>
          </>
        }
      >
        <Stack gap="xs">
          <Text size="sm">
            {target === null ? '' : `Make ${namesOf(goal, target)} separate tasks again?`}
          </Text>
          <Text size="sm" c="dimmed">
            Each takes its text from the plan, so edits made to the one task are lost.
          </Text>
        </Stack>
      </FormModal>
    </>
  );
}
