import {
  NEW_TASK_NO_AREAS,
  NEW_TASK_NO_CRITERIA,
  type Effort,
  type ModelSetting,
  type Rigor,
  type TaskDto,
  type TaskKind,
} from '@10db/contracts';
import type { usePatchTask } from '../../daemon/queries';
import { sameSetting } from '../settings/model-setting-options';
import { criteriaLines } from './areas-text';
import { draftOf, landingChanged, landingFromDraft, type LandingDraft } from './landing-draft';

type TaskPatch = Parameters<ReturnType<typeof usePatchTask>['mutate']>[0]['patch'];

/** A task as its form holds it while the builder edits it. */
export interface TaskDraft {
  readonly title: string;
  readonly why: string;
  readonly description: string;
  /** One criterion a line. */
  readonly criteria: string;
  readonly areas: readonly string[];
  /**
   * Rigor and kinds follow the live task until the builder edits them, so a judge's answer that lands while the
   * form is open is neither hidden nor sent back as the builder's change: undefined until then.
   */
  readonly rigor: Rigor | null | undefined;
  readonly kinds: readonly TaskKind[] | undefined;
  readonly effortPin: Effort | null;
  readonly modelSetting: ModelSetting | null;
  readonly landing: LandingDraft;
}

/** What of the task may be changed now. */
export interface TaskEditScope {
  /** The project's areas are known and no run holds the task's claims. */
  readonly areas: boolean;
  /** The project delivers by pull request and the task has not run. */
  readonly landing: boolean;
}

export function taskDraftOf(task: TaskDto): TaskDraft {
  return {
    title: task.title,
    why: task.why,
    description: task.description,
    criteria: task.acceptanceCriteria.join('\n'),
    areas: [...task.areas],
    rigor: undefined,
    kinds: undefined,
    effortPin: task.effortPin,
    modelSetting: task.modelSetting,
    landing: draftOf(task.landing),
  };
}

const kindsChanged = (task: TaskDto, kinds: readonly TaskKind[] | undefined): boolean =>
  kinds !== undefined &&
  (kinds.length !== task.kinds.length ||
    kinds.some((k) => !task.kinds.some((t) => t.key === k.key && t.source === k.source)));

const areasChanged = (task: TaskDto, areas: readonly string[]): boolean =>
  areas.length !== task.areas.length || areas.some((a) => !task.areas.includes(a));

/** Whether the form holds anything the task doesn't. */
export function draftChanged(task: TaskDto, draft: TaskDraft, scope: TaskEditScope): boolean {
  return (
    draft.title !== task.title ||
    draft.why !== task.why ||
    draft.description !== task.description ||
    draft.criteria !== task.acceptanceCriteria.join('\n') ||
    (draft.rigor !== undefined && draft.rigor !== task.rigor) ||
    kindsChanged(task, draft.kinds) ||
    draft.effortPin !== task.effortPin ||
    !sameSetting(draft.modelSetting, task.modelSetting) ||
    (scope.areas && areasChanged(task, draft.areas)) ||
    (scope.landing && landingChanged(task.landing, draft.landing))
  );
}

export type DraftPatch =
  | { readonly ok: true; readonly patch: TaskPatch }
  | { readonly ok: false; readonly error: string; readonly field: 'landing' | null };

/** The patch a save sends, or what the builder has to put right first. */
export function taskPatchOf(task: TaskDto, draft: TaskDraft, scope: TaskEditScope): DraftPatch {
  const refuse = (error: string, field: 'landing' | null = null): DraftPatch => ({
    ok: false,
    error,
    field,
  });
  const lines = criteriaLines(draft.criteria);
  if (draft.title.trim() === '') return refuse('Give the task a title');
  // A task still waiting for its criteria is saved without them; one that has some never loses them all.
  if (lines.length === 0 && task.acceptanceCriteria.length > 0) return refuse(NEW_TASK_NO_CRITERIA);
  if (scope.areas && draft.areas.length === 0) return refuse(NEW_TASK_NO_AREAS);
  const movesLanding = scope.landing && landingChanged(task.landing, draft.landing);
  const landing = landingFromDraft(draft.landing);
  if (movesLanding && !landing.ok) return refuse(landing.error, 'landing');
  const { rigor, kinds } = draft;
  return {
    ok: true,
    patch: {
      title: draft.title.trim(),
      description: draft.description.trim(),
      ...(lines.length > 0 ? { acceptanceCriteria: lines } : {}),
      ...(rigor !== undefined && rigor !== task.rigor ? { rigor } : {}),
      ...(kinds !== undefined && kindsChanged(task, kinds) ? { kinds: [...kinds] } : {}),
      ...(draft.effortPin !== task.effortPin ? { effortPin: draft.effortPin } : {}),
      ...(draft.why.trim() !== task.why ? { why: draft.why.trim() } : {}),
      ...(scope.areas && areasChanged(task, draft.areas) ? { areas: [...draft.areas] } : {}),
      ...(sameSetting(draft.modelSetting, task.modelSetting)
        ? {}
        : { modelSetting: draft.modelSetting }),
      ...(movesLanding && landing.ok ? { landing: landing.landing } : {}),
    },
  };
}
