import { z } from 'zod';
import { AppPreviewHealthState } from './app-commands';
import { AppBudgetAsk } from './app-resources';
import { AppTarget } from './app-target';
import { CopyProfile } from './copy-profile';
import { ProjectId, TaskId } from './ids';
import { ProjectFileActions } from './project-file';

// What 10db works out when a project is added: the run that reads the repository, proves the app in a throwaway
// copy and, when a step fails, repairs it. One run per project; the window and the Inbox read it as `OnboardingRunDto`.

export const OnboardingState = {
  Noticing: 'noticing',
  Proving: 'proving',
  Repairing: 'repairing',
  Proved: 'proved',
  Failed: 'failed',
  Committed: 'committed',
  /** Nothing in the repository serves pages, so there is nothing to prove. */
  NoApp: 'no_app',
} as const;
export type OnboardingState = (typeof OnboardingState)[keyof typeof OnboardingState];

export const OnboardingWhy = {
  AddProject: 'add_project',
  WorkItOut: 'work_it_out',
  Pass: 'pass',
  FileChanged: 'file_changed',
  BaseMoved: 'base_moved',
} as const;
export type OnboardingWhy = (typeof OnboardingWhy)[keyof typeof OnboardingWhy];

export const OnboardingStep = {
  Read: 'read',
  Copy: 'copy',
  Setup: 'setup',
  Start: 'start',
  SignIn: 'sign_in',
  Page: 'page',
  CleanUp: 'clean_up',
} as const;
export type OnboardingStep = (typeof OnboardingStep)[keyof typeof OnboardingStep];

export const OnboardingRowState = {
  Waiting: 'waiting',
  Running: 'running',
  Passed: 'passed',
  Failed: 'failed',
  Fixing: 'fixing',
  Skipped: 'skipped',
} as const;
export type OnboardingRowState = (typeof OnboardingRowState)[keyof typeof OnboardingRowState];

export const OnboardingCommitKind = { PullRequest: 'pull_request', Folder: 'folder' } as const;
export type OnboardingCommitKind = (typeof OnboardingCommitKind)[keyof typeof OnboardingCommitKind];

export const OnboardingFact = z.strictObject({
  line: z.string().max(300),
  paths: z.array(z.string()),
});
export type OnboardingFact = z.infer<typeof OnboardingFact>;

/** A start command with more of the stack: Ampsio's `make up EXTRAS=1` adds the worker and Mailpit. */
export const StartVariant = z.strictObject({
  command: z.string(),
  variable: z.string(),
  adds: z.array(z.string()),
});
export type StartVariant = z.infer<typeof StartVariant>;

export const OnboardingRow = z.strictObject({
  step: z.enum(OnboardingStep),
  state: z.enum(OnboardingRowState),
  label: z.string(),
  lastLine: z.string(),
  startedAt: z.iso.datetime().nullable(),
  elapsedMs: z.int().nonnegative().nullable(),
  repairSteps: z.array(z.string()),
});
export type OnboardingRow = z.infer<typeof OnboardingRow>;

export const OnboardingProof = z.strictObject({
  at: z.iso.datetime(),
  sha: z.string(),
  copyName: z.string(),
  route: z.string().nullable(),
  elapsedMs: z.int().nonnegative(),
  worked: z.strictObject({
    app: z.string(),
    signIn: z.string(),
    copies: z.string(),
    pages: z.string(),
    cleanUp: z.string(),
  }),
});
export type OnboardingProof = z.infer<typeof OnboardingProof>;

/** Who ended a run before its steps did. */
export const OnboardingStopReason = { ByYou: 'by_you' } as const;
export type OnboardingStopReason = (typeof OnboardingStopReason)[keyof typeof OnboardingStopReason];

export const OnboardingFailure = z.strictObject({
  step: z.enum(OnboardingStep),
  sentence: z.string(),
  tail: z.string(),
  /** Why Repair can't run here (paused account, no harness); null when it can. */
  repairBlocked: z.string().nullable(),
  /** Hosts the sandbox refused on the failed step that no automatic round allowed; the checklist offers them. */
  blockedHosts: z.array(z.string()).default([]),
  /** A repair's few words on what stopped it; null for 10db's own failures, whose sentence is short. */
  headline: z.string().nullable().default(null),
  /** The one thing a repair needs the builder to decide; null when nothing. */
  decide: z.string().nullable().default(null),
  /** Set on a run that was stopped; absent when a step failed. */
  stopReason: z.enum(OnboardingStopReason).optional(),
});
export type OnboardingFailure = z.infer<typeof OnboardingFailure>;

export const OnboardingCommit = z.strictObject({
  kind: z.enum(OnboardingCommitKind),
  url: z.string().nullable(),
  sha: z.string(),
  at: z.iso.datetime(),
  merged: z.boolean(),
});
export type OnboardingCommit = z.infer<typeof OnboardingCommit>;

/** Why a setup run let a host through without the builder: a public download family, or the judge. */
export const RunHostReason = {
  PublicDownload: 'public_download',
  Judge: 'judge',
  Builder: 'builder',
} as const;
export type RunHostReason = (typeof RunHostReason)[keyof typeof RunHostReason];

/** A host a setup run allowed for itself, and why; Commit can keep it for the project. */
export const RunHost = z.strictObject({
  host: z.string(),
  reason: z.enum(RunHostReason),
  /** The family's name for a public download ("Docker Hub"), else null. */
  family: z.string().nullable(),
});
export type RunHost = z.infer<typeof RunHost>;

export const OnboardingRunDto = z.strictObject({
  projectId: ProjectId,
  state: z.enum(OnboardingState),
  why: z.enum(OnboardingWhy),
  attempt: z.int().positive(),
  background: z.boolean(),
  repairAllowed: z.boolean(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  baseSha: z.string().nullable(),
  sha: z.string().nullable(),
  facts: z.array(OnboardingFact),
  rows: z.array(OnboardingRow),
  draft: ProjectFileActions,
  /** The base file's compose profile the draft keeps; null when it names none. */
  profile: CopyProfile.nullable().default(null),
  branchChanges: z.array(z.string()),
  variant: StartVariant.nullable(),
  proof: OnboardingProof.nullable(),
  failure: OnboardingFailure.nullable(),
  repair: z.strictObject({ taskId: TaskId, wait: z.string().nullable() }).nullable(),
  commit: OnboardingCommit.nullable(),
  wait: z.strictObject({ sentence: z.string(), ask: AppBudgetAsk.nullable() }).nullable(),
  /** Hosts this run allowed for itself, in the order it allowed them. */
  runHosts: z.array(RunHost).default([]),
  /** Whether this run turned the project's Docker on because origin's base has a compose file. */
  dockerTurnedOn: z.boolean().default(false),
});
export type OnboardingRunDto = z.infer<typeof OnboardingRunDto>;

export const OnboardingStartBody = z.strictObject({ repair: z.boolean() });

/** Stops another copy's app so the proof's wait for room can go on. */
export const OnboardingSpeedUpBody = z.strictObject({ stops: AppTarget });
export type OnboardingSpeedUpBody = z.infer<typeof OnboardingSpeedUpBody>;

/** The draft as the file it would make, and what it changes of the base's. */
export const OnboardingFileDto = z.strictObject({ text: z.string(), diff: z.string() });
export type OnboardingFileDto = z.infer<typeof OnboardingFileDto>;

/** The masked last lines of the log of what runs now. */
export const OnboardingLogDto = z.strictObject({ text: z.string() });
export type OnboardingLogDto = z.infer<typeof OnboardingLogDto>;
export type OnboardingStartBody = z.infer<typeof OnboardingStartBody>;

/** The builder allows hosts a failed run was refused, for the project, and sets up again. */
export const OnboardingAllowHostsBody = z.strictObject({ hosts: z.array(z.string()).min(1) });
export type OnboardingAllowHostsBody = z.infer<typeof OnboardingAllowHostsBody>;

/** Commit's choices: whether the hosts the run allowed for itself are kept for the project's tasks and checks. */
export const OnboardingCommitBody = z.strictObject({ keepHosts: z.boolean().default(true) });
export type OnboardingCommitBody = z.infer<typeof OnboardingCommitBody>;

export const ProjectAppStatusDto = z.strictObject({
  projectId: ProjectId,
  running: z.boolean(),
  state: z.enum(OnboardingState).nullable(),
  health: z.enum(AppPreviewHealthState),
  /** The app has been set up at least once, whatever the latest run does. */
  setUpBefore: z.boolean(),
  /** Effective copy start, including a proved file-only draft, for the setup screen. */
  copyStartAvailable: z.boolean().optional(),
});
export type ProjectAppStatusDto = z.infer<typeof ProjectAppStatusDto>;
