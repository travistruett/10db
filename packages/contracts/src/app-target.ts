import { z } from 'zod';
import { ProjectId, TaskId, PassId } from './ids';

// What an app is run for: the runtime keys one running app by its copy, whoever asks. A target names the work
// that wants an app, not the copy, which the runtime finds or cuts.

type ValueOf<T> = T[keyof T];

export const AppTargetKind = {
  Pass: 'pass',
  Task: 'task',
  Scratch: 'scratch',
  Onboarding: 'onboarding',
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
  }),
]);
export type AppTarget = z.infer<typeof AppTarget>;

/** Where the builder looks at a running app. */
export const AppOpenHow = { Preview: 'preview', Browser: 'browser' } as const;
export type AppOpenHow = ValueOf<typeof AppOpenHow>;

/** Where a Mark Up note on an opened app goes. */
export const NotesTo = { Page: 'page', Task: 'task' } as const;
export type NotesTo = ValueOf<typeof NotesTo>;
