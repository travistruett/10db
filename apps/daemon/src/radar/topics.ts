import {
  ChatTitleSource,
  ConflictError,
  InvalidError,
  ResearchTrigger,
  TopicEvery,
  TopicState,
  type ResearchRunDto,
  type ResearchTopicDetailDto,
  type ResearchTopicDto,
  type ResearchTopicId,
  type ResearchTopicListDto,
  type ResearchTopicPatch,
  type StartTopicDraftBody,
  type TopicRhythm,
} from '@10db/contracts';
import {
  advanceResearchTopic,
  deleteResearchTopic,
  getResearchTopic,
  insertTopicDraft,
  listActiveProjects,
  getProject,
  listResearchTopics,
  patchResearchTopic,
  requireResearchTopic,
  researchTopicDetail,
  saveResearchTopic,
  setChatTitle,
  setResearchTopicPaused,
  setTopicChat,
  topicHasUnsettledRun,
  topicMissing,
  type ResearchTopicRow,
} from '@10db/db';
import type { AutoCeiling } from '../accounts';
import type { ChatService } from '../chat';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import { CardTier } from '../inbox';
import type { Logger } from '../log';
import { checkReads } from './read-paths';
import { nextDue, nextDueAfterRun } from './rhythm';
import type { RadarRuns } from './runs';
import { checkProjects, topicDraftFirstMessage } from './topic-draft';

// Topics: a draft is written in New Topic, saved to run on its rhythm, paused, run by hand and deleted. Every
// scheduled run starts here, through the one place that holds it for the day's ceiling and for a run still going.

export interface RadarTopics {
  list(): ResearchTopicListDto;
  detail(id: ResearchTopicId): ResearchTopicDetailDto;
  /** A draft over the chosen projects and the conversation that fills it. */
  draft(body: StartTopicDraftBody): ResearchTopicDto;
  patch(id: ResearchTopicId, patch: ResearchTopicPatch): ResearchTopicDto;
  save(id: ResearchTopicId): ResearchTopicDto;
  pause(id: ResearchTopicId): ResearchTopicDto;
  resume(id: ResearchTopicId): ResearchTopicDto;
  /** Removes a topic and archives a draft's conversation; the runs it made stay. */
  remove(id: ResearchTopicId): Promise<void>;
  /** Run Now: the builder's own run, never held. On a draft it is Run Once Now. */
  run(id: ResearchTopicId): ResearchRunDto;
  /** A topic whose time has come: runs it unless something holds it, and moves its next time on either way. */
  runScheduled(id: ResearchTopicId): void;
  /** After a scheduled run threw: moves the topic's next time on so it cannot fire again at once. */
  skipDue(id: ResearchTopicId): void;
}

export interface RadarTopicsDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly timeZone: string;
  readonly runs: Pick<RadarRuns, 'begin'>;
  readonly chat: Pick<ChatService, 'create' | 'send' | 'open' | 'archive'>;
  readonly ceiling: Pick<AutoCeiling, 'reached'>;
  readonly inbox: Pick<InboxService, 'notice'>;
}

export function createRadarTopics(deps: RadarTopicsDeps): RadarTopics {
  const { state, clock, log, timeZone } = deps;

  const dtoOf = (id: ResearchTopicId): ResearchTopicDto => researchTopicDetail(state.db, id).topic;
  const after = (rhythm: TopicRhythm): string =>
    nextDue(rhythm, clock.now(), timeZone).toISOString();

  const projectIdsOf = (row: ResearchTopicRow) =>
    'all' in row.projects ? listActiveProjects(state.db).map((p) => p.id) : row.projects.ids;

  /** The same time of day on the next day: where a held topic tries again. */
  const tomorrow = (rhythm: TopicRhythm): string =>
    nextDue({ every: TopicEvery.Daily, time: rhythm.time }, clock.now(), timeZone).toISOString();

  /** The local calendar day, so a hold's notice repeats at most once a local day. */
  const localDay = (): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(clock.now());

  const hold = (row: ResearchTopicRow, why: string): void => {
    const projectId = projectIdsOf(row)[0];
    if (projectId === undefined) return;
    try {
      deps.inbox.notice({
        tier: CardTier.Notice,
        projectId,
        taskId: null,
        key: `radar-held:${row.id}:${localDay()}`,
        tone: 'info',
        line: `Radar held "${row.name}" for today`,
        body: why,
      });
    } catch (error) {
      log.warn({ err: error, topicId: row.id }, 'a radar hold notice was not posted');
    }
  };

  return {
    list: () => ({ topics: listResearchTopics(state.db) }),

    detail: (id) => researchTopicDetail(state.db, id),

    draft(body) {
      const projectIds =
        'all' in body.projects
          ? listActiveProjects(state.db).map((p) => p.id)
          : [...new Set(body.projects.ids)];
      const first = projectIds[0];
      if (first === undefined) throw new InvalidError('Add a project before setting up a topic.');
      for (const id of projectIds) getProject(state.db, id);
      const row = state.write((ctx) =>
        insertTopicDraft(ctx, { projects: body.projects, chatId: null }),
      );
      const chat = deps.chat.create({
        projectId: first,
        model: null,
        tabPosition: deps.chat.open().length,
        plan: true,
      });
      state.write((ctx) => {
        setTopicChat(ctx, row.id, chat.id);
        setChatTitle(ctx, chat.id, 'New Topic', ChatTitleSource.Builder);
      });
      deps.chat.send(chat.conversationId, {
        text: topicDraftFirstMessage(row.id, body.seedText),
        mentions: [],
        pictures: [],
      });
      return dtoOf(row.id);
    },

    patch(id, patch) {
      const row = requireResearchTopic(state.db, id);
      checkProjects(state.db, patch);
      // A new rhythm moves an active topic's next time; nothing else a patch changes touches the schedule.
      const nextDueAt =
        patch.rhythm !== undefined && row.state === TopicState.Active
          ? after(patch.rhythm)
          : undefined;
      state.write((ctx) => patchResearchTopic(ctx, id, patch, nextDueAt));
      return dtoOf(id);
    },

    save(id) {
      const row = requireResearchTopic(state.db, id);
      if (row.state !== TopicState.Draft) throw new ConflictError('This topic is already saved.');
      checkReads(row.reads);
      const rhythm = row.rhythm;
      // Names what is missing before anything is written.
      if (rhythm === null || topicMissing(row).length > 0)
        throw new InvalidError(
          `A topic needs its ${topicMissing(row).join(', ')} before it can be saved.`,
        );
      state.write((ctx) => saveResearchTopic(ctx, id, after(rhythm)));
      return dtoOf(id);
    },

    pause(id) {
      state.write((ctx) => setResearchTopicPaused(ctx, id, true, null));
      return dtoOf(id);
    },

    resume(id) {
      const rhythm = requireResearchTopic(state.db, id).rhythm;
      if (rhythm === null) throw new InvalidError('This topic has no rhythm to resume on.');
      state.write((ctx) => setResearchTopicPaused(ctx, id, false, after(rhythm)));
      return dtoOf(id);
    },

    async remove(id) {
      const row = requireResearchTopic(state.db, id);
      state.write((ctx) => deleteResearchTopic(ctx, id));
      if (row.state === TopicState.Draft && row.chatId !== null) {
        await deps.chat.archive(row.chatId).catch((error: unknown) => {
          log.warn({ err: error, topicId: id }, 'a deleted draft’s conversation was not archived');
        });
      }
    },

    run(id) {
      const row = requireResearchTopic(state.db, id);
      checkReads(row.reads);
      const missing = topicMissing(row).filter((field) => field !== 'rhythm');
      if (missing.length > 0)
        throw new InvalidError(`A topic needs its ${missing.join(', ')} before it can run.`);
      if (topicHasUnsettledRun(state.db, id))
        throw new ConflictError('This topic already has a run going.');
      return deps.runs.begin({
        trigger: ResearchTrigger.RunNow,
        input: row.objective,
        projects: row.projects,
        topicId: id,
      });
    },

    skipDue(id) {
      const row = getResearchTopic(state.db, id);
      if (row?.state !== TopicState.Active) return;
      const { rhythm } = row;
      const next = (
        rhythm
          ? nextDueAfterRun(rhythm, clock.now(), timeZone)
          : new Date(clock.now().getTime() + 86_400_000)
      ).toISOString();
      state.write((ctx) => {
        advanceResearchTopic(ctx, id, next);
      });
    },

    runScheduled(id) {
      const row = getResearchTopic(state.db, id);
      const rhythm = row?.rhythm;
      if (
        row === null ||
        rhythm == null ||
        row.state !== TopicState.Active ||
        row.nextDueAt === null ||
        row.nextDueAt > clock.now().toISOString()
      )
        return;
      const advance = (nextDueAt: string): void => {
        state.write((ctx) => {
          advanceResearchTopic(ctx, id, nextDueAt);
        });
      };
      // Moved on before anything that can throw, so a failure below can never leave the topic due and re-fire.
      advance(nextDueAfterRun(rhythm, clock.now(), timeZone).toISOString());
      if (topicHasUnsettledRun(state.db, id)) return;
      const first = projectIdsOf(row)[0];
      const reached = first === undefined ? null : deps.ceiling.reached(first);
      if (reached !== null) {
        advance(tomorrow(rhythm));
        hold(
          row,
          'The project’s daily ceiling for 10db’s own work is reached. It tries again tomorrow.',
        );
        return;
      }
      try {
        deps.runs.begin({
          trigger: ResearchTrigger.Scheduled,
          input: row.objective,
          projects: row.projects,
          topicId: id,
        });
      } catch (error) {
        log.error({ err: error, topicId: id }, 'a scheduled radar run did not start');
      }
    },
  };
}
