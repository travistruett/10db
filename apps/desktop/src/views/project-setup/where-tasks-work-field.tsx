import { Delivery, WorkspaceMode } from '@10db/contracts';
import { Radio, Stack, Text } from '@mantine/core';
import { FOLDER_EXPERIMENTAL_LINE } from '../board/placement';
import { ChoiceCard } from './delivery-field';

const NEEDS_GATE = 'Needs a gate command.';

const SEVERAL = 'Several tasks run at the same time.';

/** The two lines the Separate Copies card says for a delivery; each sentence is a fact of it. */
function copyLines(delivery: Delivery, baseBranch: string): readonly [string, string] {
  if (delivery === Delivery.PullRequest)
    return [
      'Tasks work in git worktrees and open pull requests, shared when started together. Your folder is left alone.',
      SEVERAL,
    ];
  return [
    `Each task works in its own git worktree. After review and the gate pass, ${baseBranch === '' ? 'the base branch' : baseBranch} moves to its work.`,
    SEVERAL,
  ];
}

export interface WhereTasksWorkFieldProps {
  readonly delivery: Delivery;
  readonly mode: WorkspaceMode;
  readonly onMode: (mode: WorkspaceMode) => void;
  /** Whether the gate field holds a command; Commit Directly lands a copy only after the gate runs. */
  readonly hasGate: boolean;
  /** The branch copies land on under Commit Directly. */
  readonly baseBranch: string;
}

/**
 * Where new tasks work: Separate Copies, recommended and first, then Your Folder under Advanced,
 * marked experimental.
 */
export function WhereTasksWorkField({
  delivery,
  mode,
  onMode,
  hasGate,
  baseBranch,
}: WhereTasksWorkFieldProps) {
  const copiesBlocked = delivery === Delivery.Local && !hasGate;
  const lines = copyLines(delivery, baseBranch);
  return (
    <Radio.Group
      label="Where Tasks Work"
      value={mode}
      onChange={(value) => {
        onMode(value === WorkspaceMode.Worktree ? WorkspaceMode.Worktree : WorkspaceMode.Shared);
      }}
    >
      <Stack mt="xs" gap="xs">
        <ChoiceCard
          value={WorkspaceMode.Worktree}
          title="Separate Copies"
          lines={copiesBlocked ? [lines[0], NEEDS_GATE] : lines}
          recommended
          disabled={copiesBlocked}
        />
        <Text size="xs" c="dimmed" mt="xs">
          Advanced
        </Text>
        <ChoiceCard
          value={WorkspaceMode.Shared}
          title="Your Folder"
          lines={[FOLDER_EXPERIMENTAL_LINE]}
          experimental
        />
      </Stack>
    </Radio.Group>
  );
}
