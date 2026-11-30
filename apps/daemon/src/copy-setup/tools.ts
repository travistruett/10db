import {
  CANNOT_SET_UP_COPY_DESCRIPTION,
  CANNOT_SET_UP_COPY_TOOL,
  CannotSetUpCopyInput,
  SAVE_COPY_SETUP_DESCRIPTION,
  SAVE_COPY_SETUP_TOOL,
  SaveCopySetupInput,
  type TaskId,
} from '@10db/contracts';
import { maskedProse, realAccountProblem } from '../pictures';
import { APP_TRY_LIMIT } from './brief';
import type { RanCommand } from './session-calls';

// The two MCP tools of the setup session's lane. 10db, not the model, decides what is saved: a command is
// handed on only when the session itself ran it and it exited 0.

/** The words that replace a line of the model's that reads as a command. */
export const OWN_COMMAND_LINE = '10db tried a command of its own';

/** The index of the latest run of `command` that exited 0, or -1. */
function lastCleanRun(ran: readonly RanCommand[], command: string): number {
  return ran.findLastIndex((r) => r.command.trim() === command.trim() && r.exitCode === 0);
}

/** The commands a session handed over, each named: a blank one is no command. */
export interface HandedSetup {
  readonly appCommand: string;
  readonly teardownCommand: string;
  readonly devLoginCommand: string | null;
}

/**
 * Takes the handed commands, or says why not: each must be a Bash command of the session that ran and
 * exited 0, the app command's latest run after the teardown's latest.
 */
export function takeHandOver(
  ran: readonly RanCommand[],
  input: SaveCopySetupInput,
):
  | { readonly ok: true; readonly handed: HandedSetup }
  | { readonly ok: false; readonly refusal: string } {
  const { appCommand, teardownCommand, devLoginCommand } = input;
  if (appCommand === null || teardownCommand === null)
    return {
      ok: false,
      refusal: `Not saved. ${SAVE_COPY_SETUP_TOOL} needs both an app command and a teardown command, each a command you ran.`,
    };
  // A dev login is held to the same rule `save_dev_login` holds one to: no real person's account.
  const real = devLoginCommand == null ? null : realAccountProblem(devLoginCommand);
  if (real !== null) return { ok: false, refusal: `Not saved, and not run. ${real}` };
  const named: readonly (readonly [string, string])[] = [
    ['appCommand', appCommand],
    ['teardownCommand', teardownCommand],
    ...(devLoginCommand == null ? [] : [['devLoginCommand', devLoginCommand] as const]),
  ];
  const unrun = named.filter(([, command]) => lastCleanRun(ran, command) < 0).map(([name]) => name);
  if (unrun.length > 0)
    return {
      ok: false,
      refusal: `Not saved. ${unrun.join(' and ')} must be exactly a Bash command you ran in this session that exited 0. Run it as you will hand it over, then call ${SAVE_COPY_SETUP_TOOL} again.`,
    };
  if (lastCleanRun(ran, appCommand) < lastCleanRun(ran, teardownCommand))
    return {
      ok: false,
      refusal: `Not saved. The app command's latest run came before the teardown's. Run the app command again after the teardown, then call ${SAVE_COPY_SETUP_TOOL} again.`,
    };
  return {
    ok: true,
    handed: { appCommand, teardownCommand, devLoginCommand: devLoginCommand ?? null },
  };
}

/** The program a command starts with: its first word that is no `NAME=value` assignment, as the name only. */
function programOf(command: string): string | null {
  const word = command
    .trim()
    .split(/\s+/)
    .find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  return word === undefined ? null : (word.split('/').at(-1) ?? null);
}

/** One line of the model's words, masked; replaced when it reads as a command. */
function proseLine(line: string, programs: ReadonlySet<string>): string {
  const first = line.trim().split(/\s+/)[0] ?? '';
  if (line.includes('`') || programs.has(first)) return OWN_COMMAND_LINE;
  return maskedProse(line);
}

/** The words a `cannot` leaves for the builder: masked prose, with no line that reads as a command. */
export function cannotWords(
  input: CannotSetUpCopyInput,
  ran: readonly RanCommand[],
): { readonly problem: string; readonly tried: string[] } {
  const programs = new Set(ran.flatMap((r) => programOf(r.command) ?? []));
  const lines = (text: string): string[] =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map((line) => proseLine(line, programs));
  return {
    problem: lines(input.why).join(' '),
    tried: input.tried.flatMap((line) => lines(line)),
  };
}

/** Whether a command is a run of the app command's shape: it names the port or the app address it was given. */
export function ranTheApp(command: string): boolean {
  return /\$\{?PORT\b|\bPORT=|\bTENDB_APP_URL\b/.test(command);
}

/** How many of the session's runs were tries of the app command. */
export function appTries(ran: readonly RanCommand[]): number {
  return ran.filter((r) => ranTheApp(r.command)).length;
}

/** Whether the session has used up its tries of the app command. */
export function outOfTries(ran: readonly RanCommand[]): boolean {
  return appTries(ran) > APP_TRY_LIMIT;
}

/** What the tools hand to the setup that runs the session. */
export interface SetupHandOver {
  /** The session's recorded Bash calls. */
  commands(taskId: TaskId): readonly RanCommand[];
  /** Ends the session with commands to check; false when no session of that task is running. */
  save(taskId: TaskId, handed: HandedSetup): boolean;
  /** Ends the session with its words. */
  cannot(taskId: TaskId, input: CannotSetUpCopyInput): boolean;
}

/** A tool as the lane endpoint registers it. */
export interface SetupTool<T> {
  readonly name: string;
  readonly description: string;
  readonly schema: { parse(input: unknown): T };
  run(input: T): string;
}

/** `save_copy_setup` for one setup task's lane. */
export function saveCopySetupTool(
  handOver: SetupHandOver,
  taskId: TaskId,
): SetupTool<SaveCopySetupInput> {
  return {
    name: SAVE_COPY_SETUP_TOOL,
    description: SAVE_COPY_SETUP_DESCRIPTION,
    schema: SaveCopySetupInput,
    run(input) {
      const taken = takeHandOver(handOver.commands(taskId), input);
      if (!taken.ok) return taken.refusal;
      if (!handOver.save(taskId, taken.handed))
        return 'The setup this session was part of has ended, so nothing was taken.';
      return '10db has your commands. It resets the copy and runs the app command once itself in a fresh copy; nothing more is needed from you, and your session ends now.';
    },
  };
}

/** `cannot_set_up_copy` for one setup task's lane. */
export function cannotSetUpCopyTool(
  handOver: SetupHandOver,
  taskId: TaskId,
): SetupTool<CannotSetUpCopyInput> {
  return {
    name: CANNOT_SET_UP_COPY_TOOL,
    description: CANNOT_SET_UP_COPY_DESCRIPTION,
    schema: CannotSetUpCopyInput,
    run(input) {
      if (!handOver.cannot(taskId, input))
        return 'The setup this session was part of has ended, so nothing was taken.';
      return 'Recorded. The builder is told what you tried and why it did not work. Your session ends now.';
    },
  };
}
