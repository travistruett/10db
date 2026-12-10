import { Delivery, WorkspaceMode } from '@10db/contracts';

export interface WhereTasksWorkText {
  /** The row's one line. */
  readonly description: string;
  /** Three short sentences behind the row's info button; the guide holds the rest. */
  readonly help: string;
}

/** What Where Tasks Work says for one delivery and one mode; every sentence is a fact of that pair. */
export function whereTasksWorkText(delivery: Delivery, mode: WorkspaceMode): WhereTasksWorkText {
  switch (delivery) {
    case Delivery.PullRequest:
      return mode === WorkspaceMode.Worktree
        ? {
            description: 'Tasks work in separate copies and open pull requests.',
            help: 'Separate Copies: tasks work in git worktrees on their own branches, and tasks you start together can share one and its pull request. Your folder is left alone; you see the work in its pull request. As many tasks run together as the Most Tasks at Once setting allows.',
          }
        : {
            description: 'Tasks work in your folder on a new branch, one at a time.',
            help: 'Your Folder: 10db switches your checkout to a new branch cut from the base branch, and tasks commit there one at a time. It needs the checkout clean to start. The work goes up as one pull request.',
          };
    case Delivery.Local:
      return mode === WorkspaceMode.Worktree
        ? {
            description:
              'Each task works in its own copy; the base branch moves to it once it lands.',
            help: 'Separate Copies: each task works in its own git worktree on its own branch. After review accepts it and the gate passes, 10db moves the base branch to it. It needs a gate command.',
          }
        : {
            description: 'Tasks commit in your folder, one at a time.',
            help: 'Your Folder: tasks commit to your checkout, on the branch you have out. You see each change in your editor as it is made. One task runs at a time; the others wait for the folder.',
          };
  }
}
