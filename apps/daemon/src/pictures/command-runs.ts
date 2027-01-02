import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppCommandIntent,
  CommandRunDto,
  CommandRunPlace,
  copySignInCommand,
  copyStartCommand,
  folderCommand,
  type ProjectCommandsDto,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import { getAppSetting, setAppSetting, SettingPrefix, type TendbDatabase } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { loginOutputTail } from './sign-in-output';
import { browserDir } from './storage-state';

// Each of a project's three app commands, and the setup action its 10db.json names, keeps its last real
// run, wherever it ran, so Settings can say whether it works. A run is kept by the text of the command
// that ran: once the command is edited, the run no longer speaks for it. A passed sign-in also keeps one
// picture of the signed-in page.

/** How a run went; the time is the recorder's. */
export type CommandOutcome = Omit<CommandRunDto, 'at' | 'step' | 'sha'> &
  Partial<Pick<CommandRunDto, 'step' | 'sha'>> & {
    /** The project's app address as the command started: a change landing meanwhile is not what it ran. */
    readonly appUrl: string | null;
  };

export type CommandRecorder = (
  projectId: ProjectId,
  intent: AppCommandIntent,
  command: string,
  outcome: CommandOutcome,
) => void;

const Stored = CommandRunDto.extend({ commandHash: z.string() });

const keyOf = (projectId: ProjectId, intent: AppCommandIntent): string =>
  `${SettingPrefix.CommandRun}${projectId}:${intent}`;
/**
 * What a run vouches for: the command's text, and for the app and the sign-in the address they ran against,
 * since a pass at one address says nothing of another.
 */
const hashOf = (intent: AppCommandIntent, command: string, appUrl: string | null): string => {
  const addressed = intent === AppCommandIntent.Start || intent === AppCommandIntent.SignIn;
  return createHash('sha256')
    .update(addressed ? `${command}\n${appUrl ?? ''}` : command)
    .digest('hex');
};

export function createCommandRecorder(
  state: Pick<StateStore, 'write'>,
  logger: Logger,
  /** Called once a run is kept, so what reads the runs can read them again. */
  onRecorded?: (projectId: ProjectId) => void,
): CommandRecorder {
  return (projectId, intent, command, { appUrl, ...outcome }) => {
    try {
      state.write((ctx) => {
        setAppSetting(ctx, keyOf(projectId, intent), {
          ...outcome,
          // A command's output can hold addresses and secrets: only its masked tail is kept.
          output: loginOutputTail(outcome.output),
          step: outcome.step ?? null,
          sha: outcome.sha ?? null,
          at: ctx.now,
          commandHash: hashOf(intent, command, appUrl),
        });
      });
      onRecorded?.(projectId);
    } catch (error) {
      // What the command did stands whether or not it could be noted.
      logger.warn(
        { projectId, intent, err: error instanceof Error ? error.message : String(error) },
        "a command's run not recorded",
      );
    }
  };
}

/** The setup's proof as a run of each command the proved file names; null for one it does not name. */
function provedRun(
  file: ProjectDto['repoFile'],
  names: (file: NonNullable<ProjectDto['repoFile']>) => boolean,
): CommandRunDto | null {
  if (file == null || file.provedAt === null || !names(file)) return null;
  return {
    ok: true,
    at: file.provedAt,
    where: CommandRunPlace.Copy,
    problem: null,
    output: '',
    step: null,
    sha: null,
  };
}

const laterOf = (a: CommandRunDto | null, b: CommandRunDto | null): CommandRunDto | null =>
  a === null || (b !== null && Date.parse(b.at) > Date.parse(a.at)) ? b : a;

/**
 * Each intent's last run of the command as it is saved now, or as a copy runs it (a copy profile builds its
 * own); null when that command has not run. A run in the folder says nothing of a command only a copy can run.
 * The setup's proof of the project's 10db.json counts as a run of the commands it names.
 */
export function lastCommandRuns(
  db: TendbDatabase,
  project: Pick<
    ProjectDto,
    | 'id'
    | 'appUrl'
    | 'appStartCommand'
    | 'devLoginCommand'
    | 'copyTeardownCommand'
    | 'copiesRunApp'
    | 'repoFile'
  >,
): ProjectCommandsDto['runs'] {
  const read = (
    intent: AppCommandIntent,
    ...commands: readonly (string | null)[]
  ): CommandRunDto | null => {
    const stored = Stored.safeParse(getAppSetting(db, keyOf(project.id, intent)));
    if (
      !stored.success ||
      !commands.some(
        (command) =>
          command !== null &&
          stored.data.commandHash === hashOf(intent, command, project.appUrl) &&
          (stored.data.where === CommandRunPlace.Copy || folderCommand(command) !== null),
      )
    )
      return null;
    const { ok, at, where, problem, output, step, sha } = stored.data;
    return { ok, at, where, problem, output, step, sha };
  };
  const file = project.repoFile;
  return {
    setup: laterOf(
      read(AppCommandIntent.Setup, file?.actions.setup?.command ?? null),
      provedRun(file, (f) => f.actions.setup !== undefined),
    ),
    start: laterOf(
      read(AppCommandIntent.Start, project.appStartCommand, copyStartCommand(project)),
      provedRun(file, (f) => f.actions.app !== undefined || f.copy !== null),
    ),
    signIn: laterOf(
      read(AppCommandIntent.SignIn, project.devLoginCommand, copySignInCommand(project)),
      provedRun(file, (f) => f.actions.signIn !== undefined || f.copy?.signIn !== undefined),
    ),
    teardown: laterOf(
      read(AppCommandIntent.Teardown, project.copyTeardownCommand),
      provedRun(file, (f) => f.actions.teardown !== undefined || f.copy !== null),
    ),
  };
}

const proofPath = (dataDir: string, projectId: ProjectId): string =>
  join(browserDir(dataDir, projectId), 'proof.png');

/** Keeps the picture of the signed-in page. It may show the app's data, so only the builder reads it. */
export function writeProofShot(dataDir: string, projectId: ProjectId, png: Uint8Array): void {
  mkdirSync(browserDir(dataDir, projectId), { recursive: true, mode: 0o700 });
  const path = proofPath(dataDir, projectId);
  // Removed first: a write over an existing file keeps its mode.
  rmSync(path, { force: true });
  writeFileSync(path, png, { mode: 0o600 });
}

/** The kept picture and when it was taken; null when there is none. */
export function readProofShot(
  dataDir: string,
  projectId: ProjectId,
): { readonly png: Buffer; readonly at: string } | null {
  const path = proofPath(dataDir, projectId);
  try {
    return { png: readFileSync(path), at: statSync(path).mtime.toISOString() };
  } catch {
    return null;
  }
}
