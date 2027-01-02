import {
  CommandTestStep,
  copyStartCommand,
  currentStep,
  PROJECT_FILE_NAME,
  SAVE_DEV_LOGIN_DESCRIPTION,
  SAVE_DEV_LOGIN_TOOL,
  SaveDevLoginInput,
  SignInCheckState,
  ToolAccess,
  WorkspaceMode,
  type ProjectDto,
  type ProjectId,
  type SignInCheckDto,
  type WorkstreamId,
} from '@10db/contracts';
import { getBatch, getProject, getTask, getWorkstreamRow, type DbReader } from '@10db/db';
import type { TryCopyResult } from '../delivery';
import { signInSetupTaskOf, type SignInSetupTry } from '../inbox';
import { maskedProse, realAccountProblem, type SignInProof } from '../pictures';

// The sign-in setup task's lane fixes the repository's dev login and hands it to `save_dev_login`.
// 10db, not the agent, decides whether it is saved: where the project's app runs in copies, only a
// command that signs the picture browser in in a throwaway copy cut at the lane's last commit, as a
// pass's copy would run it; otherwise one that signs in at the app in the project's folder, saved with
// a card saying it is not proven in a copy.

/** What `save_dev_login` needs of the daemon. */
export interface SignInSetup {
  /** Checks a command not saved yet at the folder's app, as Check Sign-in checks the saved one. */
  check(projectId: ProjectId, command: string): Promise<SignInCheckDto>;
  /** Runs the project's start, this command and its teardown in a throwaway copy cut at `sha`. */
  /** Tries the command in a copy, as work of `forRun` that never asks the builder anything. */
  prove(
    projectId: ProjectId,
    command: string,
    sha: string,
    forRun: WorkstreamId,
  ): Promise<TryCopyResult>;
  headOf(folder: string): Promise<string>;
  /** Saves the project's dev login, as Settings › App Preview does, with the commit a copy proved it at. */
  save(
    projectId: ProjectId,
    command: string,
    provenAt?: Omit<SignInProof, 'command'>,
  ): Promise<void>;
  /** Keeps a failed try on the setup card, for the card that says why the setup ended. */
  tried(projectId: ProjectId, attempt: SignInSetupTry): void;
  /** The saved dev login was proven only at the folder's app; the card says why. */
  unproven(projectId: ProjectId, why: string): void;
  /** The saved dev login was proven in a copy: the cards say so, and the folder is checked for it. */
  proven(projectId: ProjectId): void;
  /** The project's one card says no dev login can work, in these masked words. */
  cannot(projectId: ProjectId, words: { readonly found: string; readonly decide: string }): void;
}

/** Whether the lane's task is the one the project's sign-in card says is setting its sign-in up. */
export function offersSignInSetup(db: DbReader, workstreamId: WorkstreamId): boolean {
  const task = getTask(db, getWorkstreamRow(db, workstreamId).taskId);
  return signInSetupTaskOf(db, task.projectId) === task.id;
}

/** The folder the lane commits in: its batch's worktree, else the project's own folder. */
function laneFolder(db: DbReader, workstreamId: WorkstreamId, project: ProjectDto): string {
  const { batchId } = getWorkstreamRow(db, workstreamId);
  const worktree = batchId === null ? null : getBatch(db, batchId).worktreePath;
  return worktree ?? project.repoPath;
}

/** Why a project's dev login is checked at the folder's app and not in a copy. */
function unprovenWhy(project: ProjectDto): string {
  return project.appStartCommand === null
    ? 'the project has no App Start Command, so 10db cannot start its app in a copy'
    : 'Copies Run Their Own App is off, so 10db does not run the start command in a copy unattended';
}

/** What a check that did not sign in came to, for the agent to fix the command by. */
function checkWords(check: SignInCheckDto, shared: boolean): string {
  const lines = [
    `Not saved. The check came to ${check.state}: ${check.problem ?? 'no reason given'}.`,
    ...(check.exitCode === null ? [] : [`Exit code: ${String(check.exitCode)}.`]),
    ...(check.output === '' ? [] : ['What it printed (masked):', check.output]),
  ];
  if (check.state === SignInCheckState.Unchecked)
    lines.push('That is the app, not the command: start the app at its address and call again.');
  if (!shared)
    lines.push(
      "The check runs from the project's own folder, not this task's copy, so a script this task adds is not there until its work lands. Use a command that needs no new file, or call with cannot naming the script to add.",
    );
  lines.push(`Fix it and call ${SAVE_DEV_LOGIN_TOOL} again, or call it with cannot.`);
  return lines.join('\n');
}

/** What a try in a copy that did not sign in came to. */
function tryWords(attempt: Extract<TryCopyResult, { ok: false }>, sha: string): string {
  const lines = [
    `Not saved. In a throwaway copy cut at ${sha.slice(0, 12)}, the ${attempt.step} step failed: ${attempt.problem}`,
    ...(attempt.output === '' ? [] : ['What it printed (masked):', attempt.output]),
  ];
  if (attempt.step === CommandTestStep.Start)
    lines.push(
      "That is the project's start command, not the dev login: the copy's app never answered, so the dev login was not run.",
    );
  lines.push(
    `Commit what you change: the copy has only what is committed. Fix it and call ${SAVE_DEV_LOGIN_TOOL} again, or call it with cannot.`,
  );
  return lines.join('\n');
}

/** The tool as the lane endpoint registers it. */
export function saveDevLoginTool(
  deps: { readonly db: DbReader; readonly signInSetup: SignInSetup },
  workstreamId: WorkstreamId,
): {
  readonly name: string;
  readonly description: string;
  readonly schema: typeof SaveDevLoginInput;
  run(input: SaveDevLoginInput): Promise<string>;
} {
  return {
    name: SAVE_DEV_LOGIN_TOOL,
    description: SAVE_DEV_LOGIN_DESCRIPTION,
    schema: SaveDevLoginInput,
    async run(input) {
      const { db, signInSetup } = deps;
      const row = getWorkstreamRow(db, workstreamId);
      if (currentStep(row).tools === ToolAccess.ReadOnly)
        return 'This step is read-only; only an implement step saves a dev login.';
      if (!offersSignInSetup(db, workstreamId))
        return "The project's sign-in no longer waits on this task, so there is nothing to save.";
      const task = getTask(db, row.taskId);
      if (input.cannot !== undefined) {
        signInSetup.cannot(task.projectId, {
          found: maskedProse(input.cannot.found),
          decide: maskedProse(input.cannot.decide),
        });
        return "Recorded: the builder's card says what you found and what they must decide. Nothing was saved.";
      }
      const command = input.command ?? '';
      const real = realAccountProblem(command);
      if (real !== null) return `Not saved, and not run. ${real}`;
      const project = getProject(db, task.projectId);
      // The file's command would shadow one saved beside it.
      if (project.repoFile?.copy?.signIn !== undefined)
        return `Not saved, and not run. ${project.name}'s copies sign in through the copy profile in ${PROJECT_FILE_NAME}, so change copy.signIn there and commit it; it applies once the change is on the base branch on origin and 10db has fetched it (never for a local project that doesn't push).`;
      if (project.repoFile?.actions.signIn !== undefined)
        return `Not saved, and not run. ${project.name}'s sign-in command comes from ${PROJECT_FILE_NAME}, so change actions.signIn.command there and commit it; it applies once the change is on the base branch on origin and 10db has fetched it (never for a local project that doesn't push).`;
      if (copyStartCommand(project) !== null) {
        const sha = await signInSetup.headOf(laneFolder(db, workstreamId, project));
        const proof = await signInSetup.prove(project.id, command, sha, workstreamId);
        if (!proof.ok) {
          signInSetup.tried(project.id, {
            step: proof.step,
            problem: proof.problem,
            output: proof.output,
          });
          return tryWords(proof, sha);
        }
        await signInSetup.save(project.id, command, { taskId: task.id, sha });
        signInSetup.proven(project.id);
        return `Saved: in a throwaway copy cut at ${sha.slice(0, 12)}, the app started, the command signed the picture browser in and loaded ${proof.route ?? 'the app'}, and the copy was torn down. 10db checks it again every day.`;
      }
      const check = await signInSetup.check(project.id, command);
      if (check.state !== SignInCheckState.SignedIn) {
        signInSetup.tried(project.id, {
          step: CommandTestStep.SignIn,
          problem: check.problem ?? `the check came to ${check.state}`,
          output: check.output,
        });
        return checkWords(check, task.workspaceMode === WorkspaceMode.Shared);
      }
      await signInSetup.save(project.id, command);
      const why = unprovenWhy(project);
      signInSetup.unproven(project.id, why);
      return `Saved: the command signed the picture browser in at the folder's app and loaded ${check.route ?? 'the app'}. It is not proven in a copy, because ${why}; the builder's card says so. 10db checks it again every day.`;
    },
  };
}
