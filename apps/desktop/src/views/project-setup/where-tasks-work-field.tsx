import { Delivery, WorkspaceMode } from '@10db/contracts';
import { Radio, Stack } from '@mantine/core';
import { ChoiceCard } from './delivery-field';

const NEEDS_GATE = 'Needs a gate command.';

const SEVERAL = 'Several tasks run at the same time.';

/** The two lines each card says for a delivery; every sentence is a fact of that mode and delivery. */
function cardLines(
  delivery: Delivery,
  mode: WorkspaceMode,
  baseBranch: string,
): readonly [string, string] {
  if (delivery === Delivery.PullRequest) {
    return mode === WorkspaceMode.Worktree
      ? [
          'Each task works in its own git worktree and opens a pull request. Your folder is left alone.',
          SEVERAL,
        ]
      : [
          'Tasks work in your folder on a new branch, one at a time, and you see each change in your editor.',
          'The work goes up as one pull request; your folder must be clean to start.',
        ];
  }
  return mode === WorkspaceMode.Worktree
    ? [
        `Each task works in its own git worktree. After review and the gate pass, ${baseBranch === '' ? 'the base branch' : baseBranch} moves to its work.`,
        SEVERAL,
      ]
    : [
        'Commits go to the branch you have out, and you see each change in your editor.',
        'One task runs at a time; the others wait for the folder.',
      ];
}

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
  /** The branch copies land on under Commit Directly. */
  readonly baseBranch: string;
}

/** Where new tasks work: your folder or a copy each, with what each costs and the recommended one marked. */
export function WhereTasksWorkField({
  delivery,
  mode,
  onMode,
  hasGate,
  baseBranch,
}: WhereTasksWorkFieldProps) {
  const recommended = recommendedMode(delivery);
  const copiesBlocked = delivery === Delivery.Local && !hasGate;
  const copyLines = cardLines(delivery, WorkspaceMode.Worktree, baseBranch);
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
          lines={cardLines(delivery, WorkspaceMode.Shared, baseBranch)}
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
