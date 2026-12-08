import {
  allowedCommandProblem,
  APP_URL_IS_DAEMON,
  isDaemonAddress,
  AllowedCommands,
  AppUrl,
  BranchName,
  claudeHarnessNotes,
  GENERATED_PATHS_NEED_COMMAND,
  GuestBrowserHost,
  Delivery,
  NAME_LANDING_BRANCH,
  PRECHECK_NEEDS_GATE,
  PrTitlePrefix,
  ProjectLanding,
  ProjectPatch,
  REGENERATE_NEEDS_PATHS,
  ScreensMatrix,
  WorkspaceMode,
  type AppCommandSettings,
  type ScreenTheme,
  type ProjectDto,
} from '@10db/contracts';

/**
 * The seed names trimmed and without blanks, or the contract's message for the first rule they
 * break (a name that is not one directory, or more names than a project may seed).
 */
export function checkSeedNames(names: readonly string[]): {
  readonly names: string[];
  readonly error: string | null;
} {
  const trimmed = names.map((name) => name.trim()).filter((name) => name !== '');
  const checked = ProjectPatch.safeParse({ worktreeSeed: trimmed });
  return {
    names: trimmed,
    error: checked.success ? null : (checked.error.issues[0]?.message ?? 'Check the seed names'),
  };
}

/**
 * The isolate names trimmed and without blanks, or the contract's message for the first rule they
 * break (a name that is not an area or hazard name, or more names than a project may list).
 */
export function checkIsolateNames(names: readonly string[]): {
  readonly names: string[];
  readonly error: string | null;
} {
  const trimmed = names.map((name) => name.trim()).filter((name) => name !== '');
  const checked = ProjectPatch.safeParse({ isolate: trimmed });
  return {
    names: trimmed,
    error: checked.success ? null : (checked.error.issues[0]?.message ?? 'Check the area names'),
  };
}

/**
 * The generated paths trimmed and without blanks, or the contract's message for the first rule they
 * break (a path that is not relative or names a pattern, or more paths than a project may list).
 */
export function checkGeneratedPaths(names: readonly string[]): {
  readonly names: string[];
  readonly error: string | null;
} {
  const trimmed = names.map((name) => name.trim()).filter((name) => name !== '');
  const checked = ProjectPatch.safeParse({ generatedPaths: trimmed });
  return {
    names: trimmed,
    error: checked.success ? null : (checked.error.issues[0]?.message ?? 'Check the paths'),
  };
}

/** The General form's fields; an emptied number field is ''. */
export interface GeneralValues {
  readonly name: string;
  readonly gateCommand: string;
  /** '' means none: every step is checked by the gate command. */
  readonly changedCheckCommand: string;
  /** '' means none: the gate runs on the Mac. */
  readonly precheckCommand: string;
  /** Files and folders (ending in /) a base merge takes from the base; blanks are dropped on save. */
  readonly generatedPaths: readonly string[];
  /** Rebuilds the generated paths after a merge; '' means none, which paths can't be saved without. */
  readonly regenerateCommand: string;
  readonly maxLanes: number | '';
  /** Whether a free lane starts the top Ready task by itself. */
  readonly autoStart: boolean;
  /** Tasks a day Auto-start may start. */
  readonly autoStartPerDay: number | '';
  /** Whether a run's repeat question gets the builder's earlier answer. */
  readonly answerFromRecords: boolean;
  readonly handoffPct: number | '';
  readonly nudgePct: number | '';
  readonly humanWaitMinutes: number | '';
  /** '' means no ceiling. */
  readonly budgetCeiling: number | '';
  /** Dollars a day of 10db's own work on a metered account. */
  readonly autoCeilingUsd: number | '';
  /** Percent of a plan's limit a day of 10db's own work may use; the project holds it as a share from 0 to 1. */
  readonly autoCeilingShare: number | '';
  /** Sessions a day that could not be measured. */
  readonly autoCeilingSessions: number | '';
  readonly delivery: Delivery;
  readonly baseBranch: string;
  /** What a finished task's pull request does unless the task says otherwise. */
  readonly landing: ProjectLanding;
  /** The branch new tasks land in when `landing` is `branch`; kept while another landing is chosen. */
  readonly landingBranch: string;
  /** '' means none. */
  readonly prTitlePrefix: string;
  /** One command prefix per line; blank lines are ignored. */
  readonly allowedCommands: string;
  readonly sandboxLoopback: boolean;
  readonly prPictures: boolean;
  readonly sandboxDocker: boolean;
  readonly workspaceMode: WorkspaceMode;
  /** Directory names; blanks are dropped on save. */
  readonly worktreeSeed: readonly string[];
  /** Area and hazard names whose new tasks are proposed a separate copy; blanks are dropped on save. */
  readonly isolate: readonly string[];
  /** Whether a task of a Commit Directly project may run in a separate copy. */
  readonly localCopies: boolean;
  /** Run when a copy is retired; '' means none. */
  readonly copyTeardownCommand: string;
  /** Whether a copy runs the app start command for its own app; off, its pictures wait for the landing. */
  readonly copiesRunApp: boolean;
  /** Where the dev server answers; '' means none. */
  readonly appUrl: string;
  /** Prints the address that signs the browser for pictures in; '' means none. */
  readonly devLoginCommand: string;
  /** A CSS selector that shows once a page has loaded; '' means none. */
  readonly readySelector: string;
  /** Serves the app while a pass is open; '' means none. */
  readonly previewCommand: string;
  /** Brings the dev stack up when a picture or the dev login finds the app address down; '' means none. */
  readonly appStartCommand: string;
  /** Applies pending migrations to the dev database after a landing brings them; '' means none. */
  readonly migrateCommand: string;
  /** Builds a review link's copy; '' means none, and a project without it shares no link. */
  readonly guestBuildCommand: string;
  /** Serves a review link's build; '' means none. */
  readonly guestStartCommand: string;
  /** Prints a URL or path that signs the reviewer in; '' means none. */
  readonly guestLoginCommand: string;
  /** Cleans up what a link made, when it ends; '' means none. */
  readonly guestTeardownCommand: string;
  /** Lets the review commands use Docker. */
  readonly guestDocker: boolean;
  /** Hosts the reviewer's browser may call from the page. */
  readonly guestBrowserHosts: readonly string[];
  /** The viewports, an emptied number being '', and the themes each page's pictures are taken in. */
  readonly screens: ScreensValues;
  /** The Claude harness settings JSON as typed; '' means none. */
  readonly claudeHarnessSettings: string;
  /** The Codex features switched away from Codex's own state, by name; empty means none. */
  readonly codexFeatures: Readonly<Record<string, boolean>>;
}

/** A viewport as the form holds it; an emptied number field is ''. */
export interface ViewportValues {
  readonly width: number | '';
  readonly height: number | '';
}

export interface ScreensValues {
  readonly viewports: readonly ViewportValues[];
  readonly themes: readonly ScreenTheme[];
}

/**
 * Where Tasks Work as the store will hold it after a save: a project that commits directly keeps copies
 * only with them on and a gate command, and goes back to Your Folder in the same write otherwise.
 */
export function shownWorkspaceMode(
  values: Pick<GeneralValues, 'delivery' | 'workspaceMode' | 'localCopies' | 'gateCommand'>,
): WorkspaceMode {
  const copies =
    values.delivery === Delivery.PullRequest ||
    (values.localCopies && values.gateCommand.trim() !== '');
  return copies ? values.workspaceMode : WorkspaceMode.Shared;
}

export type GeneralErrors = Partial<Record<keyof GeneralValues, string>>;
export type GeneralCheck =
  | { readonly ok: true; readonly patch: ProjectPatch | null }
  | { readonly ok: false; readonly errors: GeneralErrors };

/** A share of a plan's limit from 0 to 1, as the percent the field shows, to one decimal. */
const percentOf = (share: number): number => Math.round(share * 1000) / 10;

/**
 * The app commands Settings itself holds. The project's own fields are what runs, with `10db.json`'s
 * over them, so a form drafted from those would save the file's commands into Settings.
 */
export const settingsCommands = (project: ProjectDto): AppCommandSettings =>
  project.repoFile?.settings ?? project;

export function generalValues(project: ProjectDto): GeneralValues {
  const commands = settingsCommands(project);
  return {
    name: project.name,
    gateCommand: project.gateCommand ?? '',
    changedCheckCommand: project.changedCheckCommand ?? '',
    precheckCommand: project.precheckCommand ?? '',
    generatedPaths: project.generatedPaths,
    regenerateCommand: project.regenerateCommand ?? '',
    maxLanes: project.maxLanes,
    autoStart: project.autoStart,
    autoStartPerDay: project.autoStartPerDay,
    answerFromRecords: project.answerFromRecords,
    handoffPct: project.handoffPct,
    nudgePct: project.nudgePct,
    humanWaitMinutes: project.humanWaitMinutes,
    budgetCeiling: project.budgetCeiling ?? '',
    autoCeilingUsd: project.autoCeilingUsd,
    autoCeilingShare: percentOf(project.autoCeilingShare),
    autoCeilingSessions: project.autoCeilingSessions,
    delivery: project.delivery,
    baseBranch: project.baseBranch,
    landing: project.landing,
    landingBranch: project.landingBranch ?? '',
    prTitlePrefix: project.prTitlePrefix ?? '',
    allowedCommands: project.allowedCommands.join('\n'),
    sandboxLoopback: project.sandboxLoopback,
    prPictures: project.prPictures,
    sandboxDocker: project.sandboxDocker,
    workspaceMode: project.workspaceMode,
    worktreeSeed: project.worktreeSeed,
    isolate: project.isolate,
    localCopies: project.localCopies,
    copyTeardownCommand: commands.copyTeardownCommand ?? '',
    copiesRunApp: commands.copiesRunApp,
    appUrl: project.appUrl ?? '',
    devLoginCommand: commands.devLoginCommand ?? '',
    readySelector: project.readySelector ?? '',
    previewCommand: project.previewCommand ?? '',
    appStartCommand: commands.appStartCommand ?? '',
    migrateCommand: project.migrateCommand ?? '',
    guestBuildCommand: project.guestBuildCommand ?? '',
    guestStartCommand: project.guestStartCommand ?? '',
    guestLoginCommand: project.guestLoginCommand ?? '',
    guestTeardownCommand: project.guestTeardownCommand ?? '',
    guestDocker: project.guestDocker,
    guestBrowserHosts: project.guestBrowserHosts,
    screens: project.screens,
    claudeHarnessSettings: project.claudeHarnessSettings ?? '',
    codexFeatures: project.codexHarnessSettings?.features ?? {},
  };
}

/** The matrix the form holds, or the first rule it breaks, in the contract's words where it has them. */
function checkScreens(values: ScreensValues): { matrix: ScreensMatrix } | { error: string } {
  if (values.viewports.some((v) => v.width === '' || v.height === ''))
    return { error: "Enter each viewport's width and height" };
  if (values.themes.length === 0) return { error: 'Choose at least one theme' };
  const parsed = ScreensMatrix.safeParse(values);
  if (parsed.success) return { matrix: parsed.data };
  const issue = parsed.error.issues[0];
  // A size out of range is a number's message; the matrix's own rules carry words of their own.
  return {
    error:
      issue?.path.includes('width') === true || issue?.path.includes('height') === true
        ? 'A viewport is 320 to 3840 wide and 320 to 2400 high'
        : (issue?.message ?? 'Check the screenshot matrix'),
  };
}

function sameMatrix(a: ScreensMatrix, b: ScreensMatrix): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The commands on the non-blank lines, trimmed, or the error for the first line that can't be one.
 * The error names the line, so the builder can find it in the box.
 */
function parseAllowedCommands(text: string): { commands: string[]; error: string | null } {
  const commands: string[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    const command = line.trim();
    if (command === '') continue;
    const problem = allowedCommandProblem(command);
    if (problem !== null) return { commands, error: `Line ${String(index + 1)}: ${problem}` };
    commands.push(command);
  }
  const listed = AllowedCommands.safeParse(commands);
  return {
    commands,
    error: listed.success
      ? null
      : (listed.error.issues[0]?.message ?? 'Check the allowed commands'),
  };
}

/**
 * Client-side checks with the daemon's rules, and the patch of what differs from the project.
 * `daemonPort` is the port the window talks to the daemon on, which no app address may name.
 */
export function checkGeneral(
  project: ProjectDto,
  values: GeneralValues,
  daemonPort: number | null = null,
): GeneralCheck {
  const errors: GeneralErrors = {};
  const name = values.name.trim();
  const gateCommand = values.gateCommand.trim();
  const allowed = parseAllowedCommands(values.allowedCommands);
  if (allowed.error !== null) errors.allowedCommands = allowed.error;
  if (name === '') errors.name = 'Enter a name';
  const precheckCommand = values.precheckCommand.trim();
  // The daemon refuses a pre-check without a gate command, and a gate command cleared under one.
  if (precheckCommand !== '' && gateCommand === '') errors.precheckCommand = PRECHECK_NEEDS_GATE;
  const regenerateCommand = values.regenerateCommand.trim();
  const checkedGenerated = checkGeneratedPaths(values.generatedPaths);
  if (checkedGenerated.error !== null) errors.generatedPaths = checkedGenerated.error;
  else if (checkedGenerated.names.length > 0 && regenerateCommand === '')
    errors.regenerateCommand = GENERATED_PATHS_NEED_COMMAND;
  else if (checkedGenerated.names.length === 0 && regenerateCommand !== '')
    errors.generatedPaths = REGENERATE_NEEDS_PATHS;
  if (values.maxLanes === '') errors.maxLanes = 'Enter the lane cap';
  if (
    values.autoStartPerDay === '' ||
    !Number.isInteger(values.autoStartPerDay) ||
    values.autoStartPerDay < 1
  )
    errors.autoStartPerDay = 'Enter a whole number of tasks, at least 1';
  if (values.handoffPct === '') errors.handoffPct = 'Enter the handoff percentage';
  if (values.nudgePct === '') errors.nudgePct = 'Enter the nudge percentage';
  else if (values.handoffPct !== '' && values.nudgePct <= values.handoffPct)
    errors.nudgePct = 'The nudge must come after the handoff';
  if (values.humanWaitMinutes === '') errors.humanWaitMinutes = 'Enter the wait in minutes';
  if (values.budgetCeiling !== '' && values.budgetCeiling <= 0)
    errors.budgetCeiling = 'Enter a ceiling above $0, or leave it empty for none';
  if (values.autoCeilingUsd === '' || values.autoCeilingUsd <= 0)
    errors.autoCeilingUsd = 'Enter a daily ceiling above $0';
  if (
    values.autoCeilingShare === '' ||
    values.autoCeilingShare <= 0 ||
    values.autoCeilingShare > 100
  )
    errors.autoCeilingShare = "Enter a share of the plan's limit above 0% and up to 100%";
  if (
    values.autoCeilingSessions === '' ||
    !Number.isInteger(values.autoCeilingSessions) ||
    values.autoCeilingSessions < 1
  )
    errors.autoCeilingSessions = 'Enter a whole number of sessions, at least 1';
  const baseBranch = values.baseBranch.trim();
  const prefix = values.prTitlePrefix.trim();
  const landingBranch = values.landingBranch.trim();
  if (values.landing === ProjectLanding.Branch && !BranchName.safeParse(landingBranch).success)
    errors.landingBranch = NAME_LANDING_BRANCH;
  if (!BranchName.safeParse(baseBranch).success)
    errors.baseBranch = 'Enter the base branch, such as main';
  if (prefix !== '' && !PrTitlePrefix.safeParse(prefix).success)
    errors.prTitlePrefix = 'Enter a PR title prefix such as feat(app)';
  const teardown = values.copyTeardownCommand.trim();
  const checkedSeed = checkSeedNames(values.worktreeSeed);
  if (checkedSeed.error !== null) errors.worktreeSeed = checkedSeed.error;
  const seed = checkedSeed.names;
  const checkedIsolate = checkIsolateNames(values.isolate);
  if (checkedIsolate.error !== null) errors.isolate = checkedIsolate.error;
  const appUrlText = values.appUrl.trim();
  const appUrl = appUrlText === '' ? null : AppUrl.safeParse(appUrlText);
  if (appUrl !== null && !appUrl.success)
    errors.appUrl = appUrl.error.issues[0]?.message ?? 'Enter an address on this Mac';
  else if (
    appUrl?.success === true &&
    daemonPort !== null &&
    isDaemonAddress(appUrl.data, daemonPort)
  )
    errors.appUrl = APP_URL_IS_DAEMON;
  const screens = checkScreens(values.screens);
  if ('error' in screens) errors.screens = screens.error;
  const hosts = values.guestBrowserHosts.map((host) => GuestBrowserHost.safeParse(host));
  const badHost = hosts.findIndex((host) => !host.success);
  if (badHost >= 0)
    errors.guestBrowserHosts = `${values.guestBrowserHosts[badHost] ?? ''} isn't a host: use a name such as api.example.com, with no scheme or path`;
  const harnessText = values.claudeHarnessSettings.trim();
  const harnessProblem = harnessText === '' ? null : claudeHarnessNotes(harnessText).invalid;
  if (harnessProblem !== null) errors.claudeHarnessSettings = harnessProblem;
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const patch: { -readonly [K in keyof ProjectPatch]: ProjectPatch[K] } = {};
  if (name !== project.name) patch.name = name;
  // An empty gate is no gate: finished work then waits for the builder's check.
  const gate = gateCommand === '' ? null : gateCommand;
  if (gate !== project.gateCommand) patch.gateCommand = gate;
  const changedCheck = values.changedCheckCommand.trim();
  const changed = changedCheck === '' ? null : changedCheck;
  if (changed !== project.changedCheckCommand) patch.changedCheckCommand = changed;
  const precheck = precheckCommand === '' ? null : precheckCommand;
  if (precheck !== project.precheckCommand) patch.precheckCommand = precheck;
  const regenerate = regenerateCommand === '' ? null : regenerateCommand;
  // The daemon holds the two together, so a change to either sends both.
  if (
    regenerate !== project.regenerateCommand ||
    !sameCommands(checkedGenerated.names, project.generatedPaths)
  ) {
    patch.generatedPaths = checkedGenerated.names;
    patch.regenerateCommand = regenerate;
  }
  if (values.maxLanes !== '' && values.maxLanes !== project.maxLanes)
    patch.maxLanes = values.maxLanes;
  if (values.autoStart !== project.autoStart) patch.autoStart = values.autoStart;
  if (values.answerFromRecords !== project.answerFromRecords)
    patch.answerFromRecords = values.answerFromRecords;
  if (values.autoStartPerDay !== '' && values.autoStartPerDay !== project.autoStartPerDay)
    patch.autoStartPerDay = values.autoStartPerDay;
  if (values.handoffPct !== '' && values.handoffPct !== project.handoffPct)
    patch.handoffPct = values.handoffPct;
  if (values.nudgePct !== '' && values.nudgePct !== project.nudgePct)
    patch.nudgePct = values.nudgePct;
  if (values.humanWaitMinutes !== '' && values.humanWaitMinutes !== project.humanWaitMinutes)
    patch.humanWaitMinutes = values.humanWaitMinutes;
  const ceiling = values.budgetCeiling === '' ? null : values.budgetCeiling;
  if (ceiling !== project.budgetCeiling) patch.budgetCeiling = ceiling;
  if (values.autoCeilingUsd !== '' && values.autoCeilingUsd !== project.autoCeilingUsd)
    patch.autoCeilingUsd = values.autoCeilingUsd;
  if (
    values.autoCeilingShare !== '' &&
    values.autoCeilingShare !== percentOf(project.autoCeilingShare)
  )
    patch.autoCeilingShare = values.autoCeilingShare / 100;
  if (
    values.autoCeilingSessions !== '' &&
    values.autoCeilingSessions !== project.autoCeilingSessions
  )
    patch.autoCeilingSessions = values.autoCeilingSessions;
  if (values.delivery !== project.delivery) patch.delivery = values.delivery;
  if (baseBranch !== project.baseBranch) patch.baseBranch = baseBranch;
  if (values.landing !== project.landing) patch.landing = values.landing;
  // The branch is sent only while it is the default; choosing another landing makes the daemon forget it.
  if (values.landing === ProjectLanding.Branch && landingBranch !== project.landingBranch)
    patch.landingBranch = landingBranch;
  const prTitlePrefix = prefix === '' ? null : prefix;
  if (prTitlePrefix !== project.prTitlePrefix) patch.prTitlePrefix = prTitlePrefix;
  if (!sameCommands(allowed.commands, project.allowedCommands))
    patch.allowedCommands = allowed.commands;
  if (values.sandboxLoopback !== project.sandboxLoopback)
    patch.sandboxLoopback = values.sandboxLoopback;
  if (values.prPictures !== project.prPictures) patch.prPictures = values.prPictures;
  if (values.sandboxDocker !== project.sandboxDocker) patch.sandboxDocker = values.sandboxDocker;
  const workspaceMode = shownWorkspaceMode(values);
  if (workspaceMode !== project.workspaceMode) patch.workspaceMode = workspaceMode;
  if (!sameCommands(seed, project.worktreeSeed)) patch.worktreeSeed = seed;
  if (!sameCommands(checkedIsolate.names, project.isolate)) patch.isolate = checkedIsolate.names;
  if (values.localCopies !== project.localCopies) patch.localCopies = values.localCopies;
  const commands = settingsCommands(project);
  const copyTeardownCommand = teardown === '' ? null : teardown;
  if (copyTeardownCommand !== commands.copyTeardownCommand)
    patch.copyTeardownCommand = copyTeardownCommand;
  if (values.copiesRunApp !== commands.copiesRunApp) patch.copiesRunApp = values.copiesRunApp;
  const readySelectorText = values.readySelector.trim();
  if (readySelectorText.includes('>>')) errors.readySelector = 'Use plain CSS: no >> chains';
  const address = appUrl?.success ? appUrl.data : null;
  if (address !== project.appUrl) patch.appUrl = address;
  const devLogin = values.devLoginCommand.trim();
  const devLoginCommand = devLogin === '' ? null : devLogin;
  if (devLoginCommand !== commands.devLoginCommand) patch.devLoginCommand = devLoginCommand;
  const readySelector = readySelectorText === '' ? null : readySelectorText;
  if (readySelector !== project.readySelector) patch.readySelector = readySelector;
  const preview = values.previewCommand.trim();
  const previewCommand = preview === '' ? null : preview;
  if (previewCommand !== project.previewCommand) patch.previewCommand = previewCommand;
  const appStart = values.appStartCommand.trim();
  const appStartCommand = appStart === '' ? null : appStart;
  if (appStartCommand !== commands.appStartCommand) patch.appStartCommand = appStartCommand;
  const migrate = values.migrateCommand.trim();
  const migrateCommand = migrate === '' ? null : migrate;
  if (migrateCommand !== project.migrateCommand) patch.migrateCommand = migrateCommand;
  const guestCommands = [
    ['guestBuildCommand', values.guestBuildCommand],
    ['guestStartCommand', values.guestStartCommand],
    ['guestLoginCommand', values.guestLoginCommand],
    ['guestTeardownCommand', values.guestTeardownCommand],
  ] as const;
  for (const [field, text] of guestCommands) {
    const trimmedCommand = text.trim();
    const command = trimmedCommand === '' ? null : trimmedCommand;
    if (command !== project[field]) patch[field] = command;
  }
  if (values.guestDocker !== project.guestDocker) patch.guestDocker = values.guestDocker;
  const guestHosts = hosts.flatMap((host) => (host.success ? [host.data] : []));
  if (!sameCommands(guestHosts, project.guestBrowserHosts)) patch.guestBrowserHosts = guestHosts;
  if ('matrix' in screens && !sameMatrix(screens.matrix, project.screens))
    patch.screens = screens.matrix;
  // Kept as typed, so the editor shows the builder's own layout back.
  const harness = harnessText === '' ? null : harnessText;
  if (harness !== project.claudeHarnessSettings) patch.claudeHarnessSettings = harness;
  if (!sameSwitches(values.codexFeatures, project.codexHarnessSettings?.features ?? {}))
    patch.codexHarnessSettings =
      Object.keys(values.codexFeatures).length === 0 ? null : { features: values.codexFeatures };
  return { ok: true, patch: Object.keys(patch).length > 0 ? patch : null };
}

/** Whether two sets of feature switches name the same features with the same states, in any order. */
export function sameSwitches(
  a: Readonly<Record<string, boolean>>,
  b: Readonly<Record<string, boolean>>,
): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name]);
}

function sameCommands(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((command, i) => command === b[i]);
}
