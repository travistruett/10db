import type { ProjectDto, ProjectId } from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getProject,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { signInFingerprint } from './sign-in-repair-rule';

// A picture sign-in that fails leaves a record the Linear and Slack updates read to say the pictures were
// skipped and why; a sign-in that next succeeds clears it. The builder's card is `inbox/sign-in-card.ts`.

const SignInRecord = z.object({
  problem: z.string(),
  command: z.string().nullable(),
  exitCode: z.number().nullable(),
  tail: z.string(),
  at: z.string(),
  /** Which failure this is: equal for the same fault, whatever its timestamps and ids. */
  fingerprint: z.string().default(''),
  /** Checks in a row that failed with this fingerprint; only a check's end counts one. */
  repeats: z.number().int().default(1),
  /** When this fingerprint's run of failures began. */
  firstAt: z.string().nullable().default(null),
  /** What the failure was about: `signInBasis` at the time. Absent in a record kept before it was. */
  basis: z.string().optional(),
});

/** The latest failed picture sign-in of a project. */
export type SignInRecord = z.infer<typeof SignInRecord>;

/** The address and commands a failed sign-in speaks for: once any changes, the failure no longer does. */
export function signInBasis(
  project: Pick<ProjectDto, 'appUrl' | 'devLoginCommand' | 'appStartCommand'>,
): string {
  return JSON.stringify([project.appUrl, project.devLoginCommand, project.appStartCommand]);
}

/** What a failure that happened in a pass's copy leads with, so it is told from the folder's own. */
export const IN_A_COPY = 'In a copy: ';

/** Where a sign-in succeeded: the project's own folder, a pass's copy, or `any` when the project's address or login changed. */
export const SignInWhere = { Folder: 'folder', Copy: 'copy', Any: 'any' } as const;
export type SignInWhere = (typeof SignInWhere)[keyof typeof SignInWhere];

/** Whether the record is a copy's failure, which a passing check of the folder does not clear. */
export const isCopyRecord = (record: SignInRecord): boolean => record.problem.startsWith(IN_A_COPY);

const recordKey = (projectId: ProjectId): string => `pictures-sign-in.${projectId}`;

/** The project's failed sign-in, or null when its last one succeeded or none failed. */
export function signInRecordOf(db: DbReader, projectId: ProjectId): SignInRecord | null {
  const parsed = SignInRecord.safeParse(getAppSetting(db, recordKey(projectId)));
  return parsed.success ? parsed.data : null;
}

export interface SignInReporter {
  /**
   * A sign-in failed: keeps the record's words and never counts, so one check that fails in its sign-in and
   * again at its end is one failure. `command` is null when the command never ran.
   */
  failed(
    projectId: ProjectId,
    command: string | null,
    failure: {
      readonly problem: string;
      readonly exitCode: number | null;
      readonly output: string;
    },
    at: string,
  ): void;
  /**
   * A check ended failed: counts it once and answers the record as it now stands. The same fingerprint
   * as the last check's adds one; any other starts again at one.
   */
  checkFailed(
    ctx: WriteContext,
    projectId: ProjectId,
    command: string | null,
    failure: {
      readonly problem: string;
      readonly exitCode: number | null;
      readonly output: string;
    },
  ): SignInRecord;
  /**
   * A sign-in succeeded: clears the record. A copy's failure is cleared only by a sign-in that succeeded in a
   * copy, and the folder's only by one that succeeded in the folder.
   */
  succeeded(projectId: ProjectId, where?: SignInWhere): void;
}

export function createSignInReporter(deps: {
  readonly state: StateStore;
  readonly now?: () => Date;
  /** Called after a record is kept or cleared, once its write has committed. */
  readonly changed?: (projectId: ProjectId) => void;
}): SignInReporter {
  const now = deps.now ?? ((): Date => new Date());
  return {
    failed(projectId, command, failure, at) {
      deps.state.write((ctx) => {
        const kept = signInRecordOf(ctx.tx, projectId);
        const record: SignInRecord & { readonly basis: string } = {
          problem: failure.problem,
          command,
          exitCode: failure.exitCode,
          tail: failure.output,
          at,
          fingerprint: kept?.fingerprint ?? '',
          repeats: kept?.repeats ?? 1,
          firstAt: kept?.firstAt ?? null,
          basis: signInBasis(getProject(ctx.tx, projectId)),
        };
        setAppSetting(ctx, recordKey(projectId), record);
      });
      deps.changed?.(projectId);
    },

    checkFailed(ctx, projectId, command, failure) {
      const at = now().toISOString();
      const fingerprint = signInFingerprint({
        problem: failure.problem,
        exitCode: failure.exitCode,
        tail: failure.output,
      });
      const kept = signInRecordOf(ctx.tx, projectId);
      // A project's command changing clears the record, so equal fingerprints are the same run.
      const again = kept !== null && kept.fingerprint === fingerprint;
      const record: SignInRecord & { readonly basis: string } = {
        problem: failure.problem,
        command,
        exitCode: failure.exitCode,
        tail: failure.output,
        at,
        fingerprint,
        repeats: again ? kept.repeats + 1 : 1,
        firstAt: again ? (kept.firstAt ?? kept.at) : at,
        basis: signInBasis(getProject(ctx.tx, projectId)),
      };
      setAppSetting(ctx, recordKey(projectId), record);
      // The caller's write is synchronous, so this runs once it has committed, outside its transaction.
      queueMicrotask(() => deps.changed?.(projectId));
      return record;
    },

    succeeded(projectId, where = SignInWhere.Folder) {
      const kept = signInRecordOf(deps.state.db, projectId);
      if (kept === null) return;
      if (where !== SignInWhere.Any && isCopyRecord(kept) !== (where === SignInWhere.Copy)) return;
      deps.state.write((ctx) => {
        deleteAppSetting(ctx, recordKey(projectId));
      });
      deps.changed?.(projectId);
    },
  };
}
