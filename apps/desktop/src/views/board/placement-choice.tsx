import { WorkspaceMode, type TaskDto } from '@10db/contracts';
import { Badge, Group, SegmentedControl, Text, Tooltip } from '@mantine/core';
import { FOLDER_EXPERIMENTAL_LINE, PLACEMENT_ORDER, placementLabel } from './placement';

export interface PlacementChoiceProps {
  readonly task: Pick<TaskDto, 'title' | 'workspaceMode' | 'placementReason'>;
  readonly pending: boolean;
  /** Says the reason beside the control; off where a badge already carries it as a tooltip. */
  readonly showReason?: boolean;
  readonly onChange: (mode: WorkspaceMode) => void;
}

/** A segment's label: Your folder carries its Experimental badge, with the reason as a tooltip. */
function segmentLabel(mode: WorkspaceMode) {
  switch (mode) {
    case WorkspaceMode.Worktree:
      return placementLabel(mode);
    case WorkspaceMode.Shared:
      return (
        <Group gap={4} wrap="nowrap" justify="center">
          {placementLabel(mode)}
          <Tooltip label={FOLDER_EXPERIMENTAL_LINE} multiline w={240} withArrow>
            <Badge size="xs" variant="light" color="orange">
              Experimental
            </Badge>
          </Tooltip>
        </Group>
      );
  }
}

/**
 * Where the task will run: a separate copy, the default, or Your folder, with the reason it was
 * proposed beside it.
 */
export function PlacementChoice({
  task,
  pending,
  showReason = true,
  onChange,
}: PlacementChoiceProps) {
  return (
    <Group gap="sm" wrap="nowrap">
      <SegmentedControl
        size="xs"
        aria-label={`Where ${task.title} runs`}
        value={task.workspaceMode}
        disabled={pending}
        data={PLACEMENT_ORDER.map((mode) => ({ value: mode, label: segmentLabel(mode) }))}
        onChange={(value) => {
          const mode = PLACEMENT_ORDER.find((m) => m === value);
          if (mode !== undefined && mode !== task.workspaceMode) onChange(mode);
        }}
      />
      {showReason && task.placementReason ? (
        <Text size="xs" c="dimmed">
          {task.placementReason}
        </Text>
      ) : null}
    </Group>
  );
}
