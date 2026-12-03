import {
  Delivery,
  WorkspaceMode,
  type AccountId,
  type AreaDef,
  type ProjectInput,
} from '@10db/contracts';

export interface ProjectChoices {
  readonly name: string;
  /** The repository's top level from the inspection, not the path the builder picked. */
  readonly root: string;
  /** Empty means no gate: the builder checks each finished task. */
  readonly gateCommand: string;
  readonly delivery: Delivery;
  /** Where new tasks work; copies under Commit Directly need a gate command, which the caller checks. */
  readonly workspaceMode: WorkspaceMode;
  readonly baseBranch: string;
  /** The areas the builder accepted, exactly as they left them. */
  readonly areas: readonly AreaDef[];
  /** Set only when the builder could choose between accounts. */
  readonly accountId: AccountId | null;
}

/**
 * What setup sends: the builder's choices over every default the first task doesn't need an answer for.
 * The context thresholds are left to the contract's defaults.
 */
export function toProjectInput(choices: ProjectChoices): ProjectInput {
  return {
    name: choices.name.trim(),
    repoPath: choices.root,
    gateCommand: choices.gateCommand.trim() === '' ? null : choices.gateCommand.trim(),
    areas: [...choices.areas],
    delivery: choices.delivery,
    workspaceMode: choices.workspaceMode,
    // Under Commit Directly the store takes copies only with `localCopies` on.
    ...(choices.delivery === Delivery.Local && choices.workspaceMode === WorkspaceMode.Worktree
      ? { localCopies: true }
      : {}),
    ...(choices.accountId === null ? {} : { accountId: choices.accountId }),
    // The pull request title prefix is left to Settings, where it is an optional override.
    // Copies are cut from the base branch and land on it, so Commit Directly with copies names it too.
    ...(choices.delivery === Delivery.PullRequest ||
    (choices.workspaceMode === WorkspaceMode.Worktree && choices.baseBranch.trim() !== '')
      ? { baseBranch: choices.baseBranch.trim() }
      : {}),
  };
}
