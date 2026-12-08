import {
  CANNOT_SET_UP_COPY_DESCRIPTION,
  CANNOT_SET_UP_COPY_TOOL,
  CannotSetUpCopyInput,
  PROJECT_COMMAND_MAX_CHARS,
  SAVE_COPY_SETUP_DESCRIPTION,
  SAVE_COPY_SETUP_TOOL,
  SaveCopySetupInput,
  withCopyBranch,
  type TaskId,
} from '@10db/contracts';
import { maskedProse, realAccountProblem } from '../pictures';
import type { RanCommand } from './session-calls';

// The two MCP tools of the setup session's lane. 10db, not the model, decides what is saved: a command is
// handed on only when the session itself ran it and it exited 0.

/** The words that replace a line of the model's that reads as a command. */
export const OWN_COMMAND_LINE = '10db tried a command of its own';

/** The index of the latest run of `command` that exited 0, or -1. */
function lastCleanRun(ran: readonly RanCommand[], command: string): number {
  return ran.findLastIndex((r) => r.command.trim() === command.trim() && r.exitCode === 0);
}

/** The index of the latest finished run of `command`, whatever its exit code, or -1. */
function lastRun(ran: readonly RanCommand[], command: string): number {
  return ran.findLastIndex((r) => r.command.trim() === command.trim() && r.exitCode !== null);
}

/** The commands a session handed over, each named: a blank one is no command. */
export interface HandedSetup {
  readonly appCommand: string;
  readonly teardownCommand: string;
  /** The dev login a copy signs in with in place of the project's; null when the project's does. */
  readonly copyDevLoginCommand: string | null;
}

/** The app and teardown commands the project already saved for its copies. */
export interface SavedCommands {
  readonly appCommand: string;
  readonly teardownCommand: string;
}

/**
 * Whether the handed app and teardown are, both unchanged, the pair the project saved, in a setup that is
 * only about the sign-in: they need no run of the session's own, because 10db's check starts the app itself
 * before it saves anything. One of them changed, and each is held to the session having run it.
 */
function handsSavedPair(
  input: { readonly appCommand: string; readonly teardownCommand: string },
  saved: SavedCommands | null,
): boolean {
  return (
    saved !== null &&
    input.appCommand.trim() === saved.appCommand.trim() &&
    input.teardownCommand.trim() === saved.teardownCommand.trim()
  );
}

/** The project's commands as they stand, which a copy's are folded into. */
export interface CurrentCommands {
  readonly appStartCommand: string | null;
  readonly devLoginCommand: string | null;
}

/** The handed commands that would not fit a settings field once folded into the project's own. */
function tooLongOnceSaved(
  current: CurrentCommands,
  appCommand: string,
  copyDevLoginCommand: string | null,
): string[] {
  const folds = [
    ['appCommand', current.appStartCommand, appCommand],
    ['copyDevLoginCommand', current.devLoginCommand, copyDevLoginCommand],
  ] as const;
  return folds
    .filter(
      ([, own, copy]) =>
        copy !== null && withCopyBranch(own, copy).length > PROJECT_COMMAND_MAX_CHARS,
    )
    .map(([name]) => name);
}

/**
 * Takes the handed commands, or says why not: each must be a Bash command of the session that ran and
 * exited 0, the app command's latest run after the teardown's latest run of any outcome. A handed copy dev
 * login that names an account off the reserved test domains is refused, as `save_dev_login` refuses one.
 */
export function takeHandOver(
  ran: readonly RanCommand[],
  input: SaveCopySetupInput,
  current: CurrentCommands,
  saved: SavedCommands | null = null,
):
  | { readonly ok: true; readonly handed: HandedSetup }
  | { readonly ok: false; readonly refusal: string } {
  const { appCommand, teardownCommand } = input;
  const copyDevLoginCommand = input.copyDevLoginCommand ?? null;
  if (appCommand === null || teardownCommand === null)
    return {
      ok: false,
      refusal: `Not saved. ${SAVE_COPY_SETUP_TOOL} needs both an app command and a teardown command, each a command you ran.`,
    };
  if (copyDevLoginCommand !== null) {
    const real = realAccountProblem(copyDevLoginCommand);
    if (real !== null) return { ok: false, refusal: `Not saved. ${real}` };
  }
  const savedPair = handsSavedPair({ appCommand, teardownCommand }, saved);
  const unrun = (
    [
      ['appCommand', appCommand],
      ['teardownCommand', teardownCommand],
      ...(copyDevLoginCommand === null
        ? []
        : [['copyDevLoginCommand', copyDevLoginCommand] as const]),
    ] as const
  )
    .filter(
      ([name, command]) =>
        !(savedPair && name !== 'copyDevLoginCommand') && lastCleanRun(ran, command) < 0,
    )
    .map(([name]) => name);
  if (unrun.length > 0)
    return {
      ok: false,
      refusal: `Not saved. ${unrun.join(' and ')} must be exactly a Bash command you ran in this session that exited 0. Run it as you will hand it over, then call ${SAVE_COPY_SETUP_TOOL} again.`,
    };
  if (!savedPair && lastCleanRun(ran, appCommand) < lastRun(ran, teardownCommand))
    return {
      ok: false,
      refusal: `Not saved. The teardown ran after the app command's latest clean run. Run the app command again after the teardown, then call ${SAVE_COPY_SETUP_TOOL} again.`,
    };
  const long = tooLongOnceSaved(current, appCommand, copyDevLoginCommand);
  if (long.length > 0)
    return {
      ok: false,
      refusal: `Not saved. Saved beside the project's own command, ${long.join(' and ')} would be longer than ${String(PROJECT_COMMAND_MAX_CHARS)} characters. Hand over a shorter command, such as one that calls a script or target already in the repository, or call ${CANNOT_SET_UP_COPY_TOOL} and say the project needs a script in its repository for this.`,
    };
  return { ok: true, handed: { appCommand, teardownCommand, copyDevLoginCommand } };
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

/** What the tools hand to the setup that runs the session. */
export interface SetupHandOver {
  /** The session's recorded Bash calls. */
  commands(taskId: TaskId): readonly RanCommand[];
  /** The project's saved app and teardown, when this setup is only for the copy's sign-in; else null. */
  signInOnly(taskId: TaskId): SavedCommands | null;
  /** The commands of the setup task's project. */
  current(taskId: TaskId): CurrentCommands;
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
      const taken = takeHandOver(
        handOver.commands(taskId),
        input,
        handOver.current(taskId),
        handOver.signInOnly(taskId),
      );
      if (!taken.ok) return taken.refusal;
      if (!handOver.save(taskId, taken.handed))
        return 'The setup this session was part of has ended, so nothing was taken.';
      return '10db has your commands. It resets the copy, runs the app command once itself in a fresh copy and signs in there; nothing more is needed from you, and your session ends now.';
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
