import { z } from 'zod';
import { CopyProfile } from './copy-profile';
import { ProjectId, TaskId, PassId, ReviewLinkId } from './ids';
import { ProjectFileActions } from './project-file';

// What an app is run for: the runtime keys one running app by its copy, whoever asks. A target names the work
// that wants an app, not the copy, which the runtime finds or cuts.

type ValueOf<T> = T[keyof T];

export const AppTargetKind = {
  Pass: 'pass',
  Task: 'task',
  Scratch: 'scratch',
  Onboarding: 'onboarding',
  Share: 'share',
} as const;
export type AppTargetKind = ValueOf<typeof AppTargetKind>;

export const AppTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal(AppTargetKind.Pass), passId: PassId }),
  z.object({ kind: z.literal(AppTargetKind.Task), taskId: TaskId }),
  z.object({ kind: z.literal(AppTargetKind.Scratch), projectId: ProjectId }),
  z.object({
    kind: z.literal(AppTargetKind.Onboarding),
    projectId: ProjectId,
    sha: z.string().optional(),
    /** Draft commands tried in place of the project's saved ones. */
    commands: z
      .object({ start: z.string(), signIn: z.string(), teardown: z.string() })
      .partial()
      .optional(),
    /** A draft 10db.json laid over the project's for this copy: its setup, app (url too), sign-in, teardown. */
    file: ProjectFileActions.optional(),
    /** The draft's compose profile, laid over the project's for this copy. */
    profile: CopyProfile.optional(),
  }),
  /** The app a review link shows, in a copy of its own cut at the link's review commit. */
  z.object({
    kind: z.literal(AppTargetKind.Share),
    projectId: ProjectId,
    linkId: ReviewLinkId,
    generation: z.int().positive(),
    sha: z.string(),
  }),
]);
export type AppTarget = z.infer<typeof AppTarget>;

/** Whether the holder of an app is the builder looking at it, or work the daemon does on its own. */
export const HoldFor = { Builder: 'builder', Work: 'work' } as const;
export type HoldFor = ValueOf<typeof HoldFor>;

/** Where a hold of an app is, for a caller that shows progress. */
export const AppPhase = {
  Cut: 'cut',
  Setup: 'setup',
  Start: 'start',
  SignIn: 'sign_in',
  Wait: 'wait',
} as const;
export type AppPhase = ValueOf<typeof AppPhase>;

/** Where the builder looks at a running app. */
export const AppOpenHow = { Preview: 'preview', Browser: 'browser' } as const;
export type AppOpenHow = ValueOf<typeof AppOpenHow>;

/** Where a Mark Up note on an opened app goes. */
export const NotesTo = { Page: 'page', Task: 'task' } as const;
export type NotesTo = ValueOf<typeof NotesTo>;
