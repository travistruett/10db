import { Delivery, WorkspaceMode, type ProjectDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';

// Where tasks about to be made will work and how they land, read from the project's settings (Settings ›
// General: Where Tasks Work and Delivery), so the builder sees both before they confirm. A task's own
// placement rules can still give it a separate copy; its page says so then.

type Placed = Pick<ProjectDto, 'workspaceMode' | 'delivery' | 'baseBranch'>;

/** Whether one task or several are being made. */
export const TasksMade = { One: 'one', Several: 'several' } as const;
export type TasksMade = (typeof TasksMade)[keyof typeof TasksMade];

/** The line's words for one project. */
function whereWorkRunsWords(
  { workspaceMode, delivery, baseBranch }: Placed,
  tasks: TasksMade,
): string {
  const one = tasks === TasksMade.One;
  const subject = one ? 'This task' : 'These tasks';
  const lands = one ? 'lands' : 'land';
  switch (workspaceMode) {
    case WorkspaceMode.Worktree: {
      const where = one
        ? 'runs in its own copy of your project'
        : 'run in separate copies of your project';
      const as =
        delivery === Delivery.PullRequest
          ? one
            ? 'a pull request'
            : 'pull requests'
          : `${one ? 'a commit' : 'commits'} on ${baseBranch}`;
      return `${subject} ${where} and ${lands} as ${as}.`;
    }
    case WorkspaceMode.Shared: {
      const where = one ? 'runs in Your Folder' : 'run in Your Folder, one at a time,';
      // Tasks sharing your folder's new branch go up together; without one, each commits where you are.
      const as =
        delivery === Delivery.PullRequest
          ? 'a pull request'
          : `${one ? 'a commit' : 'commits'} on the branch you have out`;
      return `${subject} ${where} and ${lands} as ${as}.`;
    }
  }
}

export interface WhereWorkRunsProps {
  readonly project: Placed;
  readonly tasks: TasksMade;
}

/** The project's place and landing for the tasks about to be made, as one dim status line. */
export function WhereWorkRuns({ project, tasks }: WhereWorkRunsProps): ReactNode {
  return (
    <Text size="xs" c="dimmed" role="status" aria-label="Where this work runs">
      {whereWorkRunsWords(project, tasks)}
    </Text>
  );
}
