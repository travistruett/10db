import { JudgeDecision, type AreaDef, type ProjectId } from '@10db/contracts';
import type { Judge, JudgeRequest } from '../judge';
import type { Logger } from '../log';
import { sizingState, type SizingText } from './judge-sizing';

type AreaRef = Pick<AreaDef, 'name' | 'globs' | 'label'>;

const AREA_QUESTION = 'Which area of the project does this task mostly work in?';
/** The most globs shown for one area: enough to tell the words from the code, short enough for 60 areas. */
const GLOBS_SHOWN = 6;

/**
 * The areas the judge may pick and the fallback claims: every area but the isolate-listed ones, which send a
 * task to a separate copy. A project with only isolate areas offers all of them.
 */
function pickable<T extends AreaRef>(areas: readonly T[], isolate: readonly string[]): T[] {
  const open = areas.filter((a) => !isolate.includes(a.name));
  return open.length > 0 ? open : [...areas];
}

/**
 * The areas a task gets: the one the judge chose when it is one of the pickable areas, else every pickable
 * area, since a broad claim serializes lanes where a narrow wrong one lets them collide.
 */
function areasForTask(pick: readonly AreaRef[], judged: string | null): string[] {
  const chosen = pick.find((a) => a.name === judged);
  return chosen === undefined ? pick.map((a) => a.name) : [chosen.name];
}

/** The judge's question: the areas as options, each with its label and a few globs so words can map to code. */
function areaRequest(
  pick: readonly AreaRef[],
  text: SizingText,
  projectId: ProjectId,
): JudgeRequest | null {
  const [first, ...rest] = pick.map((a) => a.name);
  if (first === undefined) return null;
  return {
    decision: JudgeDecision.TaskArea,
    state: sizingState(text, null),
    question: AREA_QUESTION,
    options: [first, ...rest],
    criteria: Object.fromEntries(
      pick.map((a) => {
        const shown = a.globs.slice(0, GLOBS_SHOWN).join(', ');
        const more = a.globs.length > GLOBS_SHOWN ? ', …' : '';
        return [a.name, `${a.label ?? a.name}: ${shown}${more}`];
      }),
    ),
    projectId,
  };
}

export interface TaskAreaDeps {
  /** Asks the judge; null when no Decisions account answers directly, so every task takes the fallback. */
  readonly judge: Pick<Judge, 'off' | 'ready' | 'choose'> | null;
  /** The decision's confidence floor, read when the answer comes. */
  readonly floor: () => number;
  readonly log: Logger;
}

/**
 * The areas for a task made with none: the judge asks which one it works in, once, before the task is
 * written. Never throws; every way the judge can't answer falls back to every pickable area.
 */
export async function chooseTaskAreas(
  deps: TaskAreaDeps,
  project: {
    readonly id: ProjectId;
    readonly areas: readonly AreaRef[];
    readonly isolate: readonly string[];
  },
  text: Omit<SizingText, 'areas'>,
): Promise<string[]> {
  const pick = pickable(project.areas, project.isolate);
  const [only, ...others] = pick;
  if (only !== undefined && others.length === 0) return [only.name];
  let judged: string | null = null;
  try {
    const request = areaRequest(pick, { ...text, areas: [] }, project.id);
    const judge = deps.judge;
    if (
      judge !== null &&
      request !== null &&
      !judge.off &&
      (await judge.ready(request.decision, { projectId: project.id }))
    ) {
      const answer = await judge.choose(request);
      if (answer.kind === 'answered' && answer.confidence >= deps.floor()) judged = answer.choice;
    }
  } catch (error) {
    deps.log.warn({ err: error }, 'the judge could not pick a new task’s areas');
  }
  const areas = areasForTask(pick, judged);
  deps.log.info(
    { projectId: project.id, areas, judged: judged !== null },
    'a new task with no areas was given some',
  );
  return areas;
}
