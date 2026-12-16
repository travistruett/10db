import {
  OnboardingState,
  type OnboardingRunDto,
  type OnboardingWhy,
  type CopyProfile,
  type ProjectFileActions,
  type ProjectId,
} from '@10db/contracts';

/** What a pass reads of the project's onboarding run: the part of `Onboarding` a copy needs. */
export interface PassOnboarding {
  get(projectId: ProjectId): Pick<OnboardingRunDto, 'state' | 'profile'> | null;
  start(
    projectId: ProjectId,
    why: OnboardingWhy,
    options: { readonly repair: boolean },
  ): OnboardingRunDto;
  retry(projectId: ProjectId): OnboardingRunDto;
  isWorkedOut(projectId: ProjectId): boolean;
  passDraft(projectId: ProjectId): ProjectFileActions | null;
}

/** What a pass's copy does about its app, from what 10db has worked out of the project's. */
export type WorkItOutGate =
  /** The project's app is worked out (or served as before): the copy starts it as usual. */
  | { readonly kind: 'start' }
  /** A proved draft that changes only 10db.json: the copy runs it in place of the file until the pass ends. */
  | {
      readonly kind: 'draft';
      readonly file: ProjectFileActions;
      readonly profile: CopyProfile | null;
    }
  /** The run found nothing to serve, and the builder has named no start command since: the pass opens with no app. */
  | { readonly kind: 'no_app' }
  /**
   * Nothing starts. `run` says whether 10db's own run is wanted (a repair is started for the pass); a proof
   * waiting on the builder's commit or its merge needs none.
   */
  | { readonly kind: 'wait'; readonly run: boolean };

/**
 * Decides, in this order, what a pass does about its app: a run that found no app skips the start, unless the
 * builder has named a start command since, which starts as before; a proved
 * draft is used at once; a proved or committed run with no usable file (the agent edited beyond it, or its
 * pull request is not merged) waits on the commit; a project that isn't worked out waits on a run.
 */
export function workItOutGate(
  onboarding: Pick<PassOnboarding, 'isWorkedOut' | 'passDraft'> & {
    get(projectId: ProjectId): Pick<OnboardingRunDto, 'state' | 'profile'> | null;
  },
  project: {
    readonly id: ProjectId;
    readonly repoFile?:
      | { readonly problem: string | null; readonly copy: CopyProfile | null }
      | null
      | undefined;
    readonly previewCommand: string | null;
    readonly appStartCommand: string | null;
  },
): WorkItOutGate {
  const run = onboarding.get(project.id);
  if (run?.state === OnboardingState.NoApp)
    return project.previewCommand !== null ||
      project.appStartCommand !== null ||
      (project.repoFile?.problem === null && project.repoFile.copy !== null)
      ? { kind: 'start' }
      : { kind: 'no_app' };
  const draft = onboarding.passDraft(project.id);
  if (draft !== null) return { kind: 'draft', file: draft, profile: run?.profile ?? null };
  const hasFile = project.repoFile != null && project.repoFile.problem === null;
  if (
    !hasFile &&
    (run?.state === OnboardingState.Proved || run?.state === OnboardingState.Committed)
  )
    return { kind: 'wait', run: false };
  if (!onboarding.isWorkedOut(project.id)) return { kind: 'wait', run: true };
  return { kind: 'start' };
}
