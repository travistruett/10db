import type { ProjectDto } from '@10db/contracts';
import { hasNoticeKey } from '@10db/db';
import type { StateStore } from '../events';
import { CardTier } from './card-tier';
import { postNotice } from './notice';

const FOLD_PREFIX = 'auto-start-limit:';

/** One notice for each project, day and limit: reaching a raised limit the same day is a new one. */
const keyOf = (project: Pick<ProjectDto, 'id' | 'autoStartPerDay'>, day: string): string =>
  `${FOLD_PREFIX}${project.id}:${day}:${String(project.autoStartPerDay)}`;

type NoticeProject = Pick<ProjectDto, 'id' | 'name' | 'autoStartPerDay'>;

export interface AutoStartNotices {
  /** Whether the notice for the project's limit on this day was ever posted. */
  raised(project: NoticeProject, day: string): boolean;
  /** Says once that Auto-start reached the day's limit, with the task it holds back. */
  raise(project: NoticeProject, day: string, waiting: string): void;
}

/**
 * Auto-start reaching its daily limit asks nothing: the limit lifts tomorrow, and the project's
 * settings or Start on a task go ahead sooner. It is a notice in Activity, not a card.
 */
export function createAutoStartNotices(deps: { readonly state: StateStore }): AutoStartNotices {
  const db = deps.state.db;
  return {
    raised: (project, day) => hasNoticeKey(db, project.id, keyOf(project, day)),
    raise(project, day, waiting) {
      const key = keyOf(project, day);
      if (hasNoticeKey(db, project.id, key)) return;
      const limit = project.autoStartPerDay;
      const tasks = `${String(limit)} ${limit === 1 ? 'task' : 'tasks'}`;
      deps.state.write((ctx) => {
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: project.id,
          taskId: null,
          key,
          tone: 'warning',
          line: `Auto-start reached today's limit in ${project.name}`,
          body: [
            `Auto-start started ${tasks} in ${project.name} today, its daily limit.`,
            `Next in line: ${waiting}. It starts tomorrow.`,
            'To start more today, raise Tasks a Day in the project’s settings, or press Start on a task.',
          ].join(' '),
        });
      });
    },
  };
}
