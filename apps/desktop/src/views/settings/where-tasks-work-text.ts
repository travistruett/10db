import { Delivery, WorkspaceMode } from '@10db/contracts';

/** Said under the default, whichever it is: the default moves no task and needs no idle project. */
const DEFAULT_CHANGE_NOTE =
  'It applies to tasks made from now on and can change while work runs; tasks that already exist keep their own.';

const YOUR_FOLDER_RULES =
  'You see each change in your editor as it is made. One task runs at a time; the others wait for the folder. A waiting task is moved aside when another needs the folder, and comes back at its next start. It needs nothing extra.';

const COPY_RULES =
  'Up to Most Tasks at Once run together, and fewer when memory is short. Landings go one at a time. Each copy takes about 1 GB of disk, plus its containers’ memory, and gets a database of its own if tasks need one (the copy set-up command). A task with no review step, or one that changes dependencies, runs in Your Folder instead and says why. Pictures of a copy’s work before it lands need a copy app command.';

export interface WhereTasksWorkText {
  /** The row's one line. */
  readonly description: string;
  /** The long version, behind the row's info button. */
  readonly help: string;
}

/** What Where Tasks Work says for one delivery and one mode; every sentence is a fact of that pair. */
export function whereTasksWorkText(delivery: Delivery, mode: WorkspaceMode): WhereTasksWorkText {
  switch (delivery) {
    case Delivery.PullRequest:
      return mode === WorkspaceMode.Worktree
        ? {
            description: 'Each task works in its own copy and opens a pull request.',
            help: `Separate Copies: each task commits to its own branch in its own copy, and 10db opens a pull request. Your folder shows nothing until it lands. ${COPY_RULES} ${DEFAULT_CHANGE_NOTE}`,
          }
        : {
            description: 'Tasks change files in your folder, one at a time.',
            help: `Your Folder: tasks change files in your checkout. ${YOUR_FOLDER_RULES} ${DEFAULT_CHANGE_NOTE}`,
          };
    case Delivery.Local:
      return mode === WorkspaceMode.Worktree
        ? {
            description: 'Each task works in its own copy; your branch moves to it once it lands.',
            help: `Separate Copies: each task commits to its own branch in its own copy. After review accepts it and the gate passes, 10db moves your branch to it. Your folder shows nothing until it lands. It needs a gate command. ${COPY_RULES} ${DEFAULT_CHANGE_NOTE}`,
          }
        : {
            description: 'Tasks commit in your folder, one at a time.',
            help: `Your Folder: tasks commit to your checkout, on the branch you have out. ${YOUR_FOLDER_RULES} ${DEFAULT_CHANGE_NOTE}`,
          };
  }
}
