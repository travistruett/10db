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
  type ProjectId,
  type ResearchProjects,
  type ResearchTopicPatch,
  type StartTopicDraftBody,
  type TopicRecommendationsDto,
  type TopicRelease,
  type TopicRhythm,
} from '@10db/contracts';
import {
  advanceResearchTopic,
  deleteResearchTopic,
  recordReleaseCheck,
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
import { ReleaseAction, releaseAction } from './release-check';
import { ReleaseFeedError, type ReleaseFeed } from './release-feed';
import { recommendedWatch, STARTERS } from './starters';
import { recommendationsFor } from './recommendations';
import { checkProjects, topicDraftFirstMessage } from './topic-draft';

// Topics: a draft is written in New Topic, saved to run on its rhythm, paused, run by hand and deleted. Every
// scheduled run starts here, through the one place that holds it for the day's ceiling and for a run still going.

export interface RadarTopics {
  list(): ResearchTopicListDto;
  detail(id: ResearchTopicId): ResearchTopicDetailDto;
  /** The release watches New Topic recommends for a project, from its own manifests. */
  recommendations(project: ProjectId): Promise<TopicRecommendationsDto>;
  /** A draft over the chosen projects, filled from a starter or a prefilled objective; it starts no conversation. */
  draft(body: StartTopicDraftBody): ResearchTopicDto;
  /**
   * Starts the draft's conversation, once: a Plan chat in its first project, linked and titled, then the first
   * message. A draft that has one returns it unchanged; a topic that is not a draft is a conflict.
   */
  conversation(id: ResearchTopicId): ResearchTopicDto;
  patch(id: ResearchTopicId, patch: ResearchTopicPatch): ResearchTopicDto;
  save(id: ResearchTopicId): ResearchTopicDto;
  pause(id: ResearchTopicId): ResearchTopicDto;
  resume(id: ResearchTopicId): ResearchTopicDto;
  /** Removes a topic and archives a draft's conversation; the runs it made stay. */
  remove(id: ResearchTopicId): Promise<void>;
  /** Run Now: the builder's own run, never held. On a draft it is Run Once Now. */
  run(id: ResearchTopicId): ResearchRunDto;
  /**
   * A topic whose time has come: runs it unless something holds it, and moves its next time on either way. An
   * on-release topic reads its feed instead, in the background, and runs only when a new release is out.
   */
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
  readonly chat: Pick<ChatService, 'create' | 'send' | 'open' | 'archive' | 'get'>;
  readonly ceiling: Pick<AutoCeiling, 'reached'>;
  readonly inbox: Pick<InboxService, 'notice'>;
  /** The latest version of what an on-release topic watches. */
  readonly releaseFeed: ReleaseFeed;
}

/** The longest a topic's objective is; a prefilled one is cut to it. */
const OBJECTIVE_MAX = 2000;

export function createRadarTopics(deps: RadarTopicsDeps): RadarTopics {
  const { state, clock, log, timeZone } = deps;

  const dtoOf = (id: ResearchTopicId): ResearchTopicDto => researchTopicDetail(state.db, id).topic;
  /**
   * Where a topic runs from: its next time, except an on-release topic that has seen nothing yet (new, or
   * pointed at something else), whose first check is at once so it records the current release without waiting.
   */
  const after = (rhythm: TopicRhythm, seen: string | null = null): string =>
    rhythm.every === TopicEvery.OnRelease && seen === null
      ? clock.now().toISOString()
      : nextDue(rhythm, clock.now(), timeZone).toISOString();
  // On-release topics whose feed is being read, so one topic is never checked twice at once.
  const checking = new Set<ResearchTopicId>();

  const projectIdsOf = (row: { readonly projects: ResearchProjects }) =>
    'all' in row.projects
      ? listActiveProjects(state.db).map((p) => p.id)
      : [...new Set(row.projects.ids)];

  /** Whether two rhythms watch the same thing: its count, check and time are settings, not another watch. */
  const sameWatch = (next: TopicRhythm, before: TopicRhythm | null): boolean =>
    next.every === TopicEvery.OnRelease &&
    before?.every === TopicEvery.OnRelease &&
    next.release.source === before.release.source &&
    next.release.name === before.release.name;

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

  /**
   * Reads an on-release topic's feed and acts on it. The first check records the version without running. A
   * release that counts starts one run over everything since the last version seen, and the version is recorded
   * once the run has started, so a run that was held, was already going or failed to start is tried again at the
   * next check.
   */
  const checkRelease = async (id: ResearchTopicId, release: TopicRelease): Promise<void> => {
    if (checking.has(id)) return;
    checking.add(id);
    try {
      const latest = await deps.releaseFeed(release);
      const row = getResearchTopic(state.db, id);
      const rhythm = row?.rhythm;
      // Paused, deleted or pointed elsewhere while the feed was read.
      if (
        row?.state !== TopicState.Active ||
        rhythm?.every !== TopicEvery.OnRelease ||
        rhythm.release.source !== release.source ||
        rhythm.release.name !== release.name
      )
        return;
      const checked = (seen?: string, from?: string): void => {
        state.write((ctx) => {
          recordReleaseCheck(ctx, id, {
            ...(seen === undefined ? {} : { seen }),
            ...(from === undefined ? {} : { from }),
          });
        });
      };
      const action = releaseAction(row.releaseSeen, latest.version, rhythm.release.level);
      if (action === ReleaseAction.Seed) {
        checked(latest.version);
        return;
      }
      // A release that does not count, or one that is held, leaves the seen version alone so the next one that
      // counts is compared with the last version a run covered.
      if (
        action === ReleaseAction.None ||
        row.releaseSeen === null ||
        topicHasUnsettledRun(state.db, id)
      ) {
        checked();
        return;
      }
      const first = projectIdsOf(row)[0];
      if (first !== undefined && deps.ceiling.reached(first) !== null) {
        hold(
          row,
          'The project’s daily ceiling for 10db’s own work is reached. It checks again at its next check.',
        );
        checked();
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
        log.error({ err: error, topicId: id }, 'a release radar run did not start');
        checked();
        return;
      }
      // Written in the turn the run started in, before its session reads the range it was told of.
      checked(latest.version, row.releaseSeen);
    } catch (error) {
      log.warn({ err: error, topicId: id }, 'a release feed could not be checked');
      // The failure is kept on the topic, so a feed that never works is seen on the topic's page. The check runs
      // detached, so this write must not throw: an unhandled rejection stops the daemon.
      const reason = (
        error instanceof ReleaseFeedError ? error.message : 'The feed could not be checked.'
      ).slice(0, 300);
      try {
        const rhythm = getResearchTopic(state.db, id)?.rhythm;
        // A topic pointed elsewhere while the feed was read keeps no error from its old watch.
        if (
          rhythm?.every === TopicEvery.OnRelease &&
          rhythm.release.source === release.source &&
          rhythm.release.name === release.name
        )
          state.write((ctx) => {
            recordReleaseCheck(ctx, id, { error: reason });
          });
      } catch (again) {
        log.error({ err: again, topicId: id }, 'a failed release check could not be recorded');
      }
    } finally {
      checking.delete(id);
    }
  };

  return {
    list: () => ({ topics: listResearchTopics(state.db) }),

    detail: (id) => researchTopicDetail(state.db, id),

    recommendations: (project) => recommendationsFor(state.db, project),

    draft(body) {
      const projectIds = projectIdsOf(body);
      if (projectIds.length === 0)
        throw new InvalidError('Add a project before setting up a topic.');
      const names = projectIds.map((id) => getProject(state.db, id).name);
      const row = state.write((ctx) =>
        insertTopicDraft(ctx, { projects: body.projects, chatId: null }),
      );
      const starter =
        body.recommendation !== undefined
          ? recommendedWatch(body.recommendation, names.join(', '))
          : body.starter === undefined
            ? null
            : STARTERS[body.starter];
      if (starter !== null)
        state.write((ctx) => patchResearchTopic(ctx, row.id, starter, undefined));
      // Track This: the one-off run's input is the objective to start from, cut to the field's length.
      const objective = body.seedText?.trim().slice(0, OBJECTIVE_MAX).trim() ?? '';
      if (starter === null && objective !== '')
        state.write((ctx) => patchResearchTopic(ctx, row.id, { objective }, undefined));
      return dtoOf(row.id);
    },

    conversation(id) {
      const row = requireResearchTopic(state.db, id);
      if (row.state !== TopicState.Draft)
        throw new ConflictError('Only a draft has a conversation to start.');
      let chat = row.chatId === null ? null : deps.chat.get(row.chatId);
      if (chat === null) {
        const first = projectIdsOf(row)[0];
        if (first === undefined) throw new InvalidError('Add a project before setting up a topic.');
        const created = deps.chat.create({
          projectId: first,
          model: null,
          tabPosition: deps.chat.open().length,
          plan: true,
        });
        state.write((ctx) => {
          setTopicChat(ctx, row.id, created.id);
          setChatTitle(
            ctx,
            created.id,
            row.name === '' ? 'New Topic' : `New Topic: ${row.name}`,
            ChatTitleSource.Builder,
          );
        });
        chat = created;
      }
      // A chat that has never had a message (the first send threw) gets its setup message on the retry.
      if (chat.lastActivityAt === null)
        deps.chat.send(chat.conversationId, {
          text: topicDraftFirstMessage(row.id),
          mentions: [],
          pictures: [],
        });
      return dtoOf(id);
    },

    patch(id, patch) {
      const row = requireResearchTopic(state.db, id);
      checkProjects(state.db, patch);
      // A new rhythm moves an active topic's next time; nothing else a patch changes touches the schedule.
      const nextDueAt =
        patch.rhythm !== undefined && row.state === TopicState.Active
          ? after(patch.rhythm, sameWatch(patch.rhythm, row.rhythm) ? row.releaseSeen : null)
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
      const row = requireResearchTopic(state.db, id);
      const { rhythm } = row;
      if (rhythm === null) throw new InvalidError('This topic has no rhythm to resume on.');
      state.write((ctx) => setResearchTopicPaused(ctx, id, false, after(rhythm, row.releaseSeen)));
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
      if (rhythm.every === TopicEvery.OnRelease) {
        void checkRelease(id, rhythm.release);
        return;
      }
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
