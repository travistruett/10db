import { JUDGE_TIMEOUT_MS, JudgeDecision, type AreaDef, type ProjectId } from '@10db/contracts';
import type { Judge, JudgeAnswer, JudgeRequest } from '../judge';
import type { Logger } from '../log';
import { sizingState, type SizingText } from './judge-sizing';

type AreaRef = Pick<AreaDef, 'name' | 'globs' | 'catchAll' | 'label'>;

const AREA_QUESTION = 'Which area of the project does this task mostly work in?';
/** The most globs shown for one area: enough to tell the words from the code, short enough for 60 areas. */
const GLOBS_SHOWN = 6;

const holdsEverything = (area: AreaRef): boolean =>
  area.catchAll === true || (area.globs.length === 1 && area.globs[0] === '**');

/**
 * The areas a task gets: the one the judge chose when it is one of the project's, else the project's
 * catch-all, else every area, since a broad claim serializes lanes where a narrow wrong one lets them collide.
 */
export function areasForTask(areas: readonly AreaRef[], judged: string | null): string[] {
  const chosen = areas.find((a) => a.name === judged);
  if (chosen !== undefined) return [chosen.name];
  const catchAll = areas.find(holdsEverything);
  return catchAll === undefined ? areas.map((a) => a.name) : [catchAll.name];
}

/** The judge's question: the areas as options, each with its label and a few globs so words can map to code. */
export function areaRequest(
  areas: readonly AreaRef[],
  text: SizingText,
  projectId: ProjectId,
): JudgeRequest | null {
  const [first, ...rest] = areas.map((a) => a.name);
  if (first === undefined) return null;
  return {
    decision: JudgeDecision.TaskArea,
    state: sizingState(text, null),
    question: AREA_QUESTION,
    options: [first, ...rest],
    criteria: Object.fromEntries(
      areas.map((a) => {
        const shown = a.globs.slice(0, GLOBS_SHOWN).join(', ');
        const more = a.globs.length > GLOBS_SHOWN ? ', …' : '';
        return [a.name, `${a.label ?? a.name}: ${shown}${more}`];
      }),
    ),
    projectId,
    // A direct call's try is already this long; a plan login's session judge waits longer, so cut it here.
    signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
  };
}

export interface TaskAreaDeps {
  readonly judge: Pick<Judge, 'off' | 'ready' | 'choose'>;
  /** The decision's confidence floor, read when the answer comes. */
  readonly floor: () => number;
  readonly log: Logger;
}

/**
 * The areas for a task made with none: the judge asks which one it works in, once, before the task is
 * written. Never throws; every way the judge can't answer falls back to `areasForTask`'s rule.
 */
export async function chooseTaskAreas(
  deps: TaskAreaDeps,
  project: { readonly id: ProjectId; readonly areas: readonly AreaRef[] },
  text: Omit<SizingText, 'areas'>,
): Promise<string[]> {
  const only = project.areas.length === 1 ? project.areas[0] : undefined;
  if (only !== undefined) return [only.name];
  let answer: JudgeAnswer | null = null;
  try {
    const request = areaRequest(project.areas, { ...text, areas: [] }, project.id);
    if (
      request !== null &&
      !deps.judge.off &&
      (await deps.judge.ready(request.decision, { projectId: project.id }))
    )
      answer = await deps.judge.choose(request);
  } catch (error) {
    deps.log.warn({ err: error }, 'the judge could not pick a new task’s areas');
  }
  const judged =
    answer?.kind === 'answered' && answer.confidence >= deps.floor() ? answer.choice : null;
  const areas = areasForTask(project.areas, judged);
  deps.log.info(
    { projectId: project.id, areas, judged: judged !== null },
    'a new task with no areas was given some',
  );
  return areas;
}
