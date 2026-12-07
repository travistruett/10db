import { BuilderOwns, Urgency, type ProjectDto, type ProjectId } from '@10db/contracts';
import {
  hasCardByFoldKey,
  listOpenByFoldKeyPrefix,
  markActivityAttention,
  type Json,
} from '@10db/db';
import type { StateStore } from '../events';
import { CardTier, decidedByBuilder } from './card-tier';
import { postNotice } from './notice';
import { flagCard, type InboxService } from './service';

const FOLD_PREFIX = 'auto-start-limit:';

const projectPrefix = (projectId: ProjectId): string => `${FOLD_PREFIX}${projectId}:`;

/** One card for each project, day and limit: reaching a raised limit the same day is a new card. */
const foldKeyOf = (project: Pick<ProjectDto, 'id' | 'autoStartPerDay'>, day: string): string =>
  `${projectPrefix(project.id)}${day}:${String(project.autoStartPerDay)}`;

type CardProject = Pick<ProjectDto, 'id' | 'name' | 'autoStartPerDay'>;

export interface AutoStartCards {
  /** Whether the card for the project's limit on this day was ever raised, answered or not. */
  raised(project: CardProject, day: string): boolean;
  /** Says once that Auto-start reached the day's limit, with the task it holds back. */
  raise(project: CardProject, day: string, waiting: string): void;
  /** Closes the project's open cards, but for the one of the limit still reached on `keepDay`. */
  close(project: CardProject, keepDay: string | null): void;
}

export function createAutoStartCards(deps: {
  readonly state: StateStore;
  readonly inbox: Pick<InboxService, 'withdraw'>;
}): AutoStartCards {
  const db = deps.state.db;
  return {
    raised: (project, day) => hasCardByFoldKey(db, project.id, foldKeyOf(project, day)),
    raise(project, day, waiting) {
      const foldKey = foldKeyOf(project, day);
      if (hasCardByFoldKey(db, project.id, foldKey)) return;
      const limit = project.autoStartPerDay;
      const tasks = `${String(limit)} ${limit === 1 ? 'task' : 'tasks'}`;
      const happened = `Auto-start started ${tasks} in ${project.name} today, its daily limit.`;
      const title = `Auto-start reached today's limit in ${project.name}`;
      const body = [
        happened,
        `Next in line: ${waiting}. It starts tomorrow.`,
        'To start more today, raise Tasks a Day in the project’s settings, or press Start on a task.',
      ].join(' ');
      const detail: Record<string, Json> = {};
      deps.state.write((ctx) => {
        flagCard(ctx, {
          projectId: project.id,
          tier: CardTier.Ask,
          urgency: Urgency.Normal,
          closesWhen: {
            by: 'withdrawn',
            when: 'the lane pull closes it once the project is under its limit (scheduler/lane-pull)',
          },
          decision: decidedByBuilder(BuilderOwns.OutOfMoves),
          brief: {
            happened: happened.slice(0, 200),
            yours: 'The daily limit is yours: only you can say whether more starts today.',
            did: ['Stopped starting tasks by itself in this project.'],
            ifLeft: 'Closes itself tomorrow, when Auto-start starts tasks again.',
          },
          workstreamId: null,
          title,
          body,
          options: [],
          detail,
          foldKey,
        });
        markActivityAttention(ctx);
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: project.id,
          taskId: null,
          key: foldKey,
          tone: 'warning',
          line: title,
          body,
        });
      });
    },
    close(project, keepDay) {
      const keep = keepDay === null ? null : foldKeyOf(project, keepDay);
      for (const open of listOpenByFoldKeyPrefix(db, projectPrefix(project.id)))
        if (open.foldKey !== keep) deps.inbox.withdraw(open.id);
    },
  };
}
