import { Delivery, WorkspaceMode } from '@10db/contracts';
import { Radio, Stack } from '@mantine/core';
import { ChoiceCard } from './delivery-field';

const NEEDS_GATE = 'Needs a gate command.';

/** The two lines each card says for a delivery; every sentence is a fact of that mode and delivery. */
const CARD_LINES = {
  [Delivery.PullRequest]: {
    [WorkspaceMode.Shared]: [
      'Tasks change files in your folder, and you see each change in your editor.',
      'One task runs at a time; the others wait for the folder.',
    ],
    [WorkspaceMode.Worktree]: [
      'Each task works in its own copy and opens a pull request. Your folder shows nothing until it lands.',
      'Up to Most Tasks at Once run together. Each copy takes about 1 GB of disk.',
    ],
  },
  [Delivery.Local]: {
    [WorkspaceMode.Shared]: [
      'Commits go to the branch you have out, and you see each change in your editor.',
      'One task runs at a time; the others wait for the folder.',
    ],
    [WorkspaceMode.Worktree]: [
      'Each task works in its own copy. After review and the gate pass, your branch moves to its work.',
      'Up to Most Tasks at Once run together. Each copy takes about 1 GB of disk.',
    ],
  },
} as const;

/** The mode setup starts on: copies for pull requests, your folder for Commit Directly. */
export function recommendedMode(delivery: Delivery): WorkspaceMode {
  return delivery === Delivery.PullRequest ? WorkspaceMode.Worktree : WorkspaceMode.Shared;
}

export interface WhereTasksWorkFieldProps {
  readonly delivery: Delivery;
  readonly mode: WorkspaceMode;
  readonly onMode: (mode: WorkspaceMode) => void;
  /** Whether the gate field holds a command; Commit Directly lands a copy only after the gate runs. */
  readonly hasGate: boolean;
}

/** Where new tasks work: your folder or a copy each, with what each costs and the recommended one marked. */
export function WhereTasksWorkField({ delivery, mode, onMode, hasGate }: WhereTasksWorkFieldProps) {
  const lines = CARD_LINES[delivery];
  const recommended = recommendedMode(delivery);
  const copiesBlocked = delivery === Delivery.Local && !hasGate;
  const copyLines = lines[WorkspaceMode.Worktree];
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
          value={WorkspaceMode.Shared}
          title="Your Folder"
          lines={lines[WorkspaceMode.Shared]}
          recommended={recommended === WorkspaceMode.Shared}
        />
        <ChoiceCard
          value={WorkspaceMode.Worktree}
          title="Separate Copies"
          lines={copiesBlocked ? [copyLines[0], NEEDS_GATE] : copyLines}
          recommended={recommended === WorkspaceMode.Worktree}
          disabled={copiesBlocked}
        />
      </Stack>
    </Radio.Group>
  );
}
