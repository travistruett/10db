import {
  ResearchRunState,
  ResearchTrigger,
  TellMe,
  UpdateKind,
  type CardReplyUpdate,
  type InboxItemDto,
  type RadarUpdate,
  type ResearchRunDto,
  type UpdateDto,
  type UpdateFixDto,
  type UpdateFixInput,
  type UpdatesDto,
  type UpdatesReadInput,
  type WentAheadUpdate,
} from '@10db/contracts';
import {
  cardRepliesAfterClose,
  getRadarSettings,
  getResearchTopic,
  getWorkstreamRow,
  insertWatchpointFollowUp,
  listActiveProjects,
  listResearchRuns,
  openAssumedQuestions,
  readUpdateMarks,
  readWatchedRuns,
  writeUpdateMarks,
  type CardReply,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import { reportName } from '../radar';
import { watchpointRows, type WatchpointRow } from './watched-rows';

const DAY_MS = 86_400_000;
/** How far back a watchpoint's matches reach. */
const WATCHED_DAYS = 14;
/** How far back a Radar report with something left in it stays an update; Radar itself keeps it. */
const RADAR_DAYS = 30;
/** How far back a reply to a card that had closed stays an update; its chat is kept. */
const REPLY_DAYS = 14;
/** How long a read mark is kept for a row that is not listed: longer than any row that ages out reaches back. */
const MARK_DAYS = 45;

type Unmarked<T> = Omit<T, 'unread'>;
type UpdateRow =
  | WatchpointRow
  | Unmarked<RadarUpdate>
  | Unmarked<WentAheadUpdate>
  | Unmarked<CardReplyUpdate>;

export interface UpdatesService {
  updates(): UpdatesDto;
  /** Marks rows read up to the news the builder was shown, or unread. */
  markRead(input: UpdatesReadInput): UpdatesDto;
  /** Files a task to fix what a run changed under a watchpoint. */
  fix(input: UpdateFixInput): UpdateFixDto;
}

export interface UpdatesDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly clock: Clock;
  /** The Slack workspaces connected now: a question out with someone in one of them is Waiting's. */
  readonly connectedTeams: () => readonly string[];
}

/** Whether a report is news: it holds something to act on or try, or the builder asked to be told of every one. */
function isTold(db: DbReader, run: ResearchRunDto): boolean {
  if (run.openActTry > 0) return true;
  if (run.trigger !== ResearchTrigger.Scheduled) return false;
  const topic = run.topicId === null ? null : getResearchTopic(db, run.topicId);
  return (topic?.tellMe ?? getRadarSettings(db).tellMe) === TellMe.Every && run.tally.open > 0;
}

function radarRows(db: DbReader, since: string): Unmarked<RadarUpdate>[] {
  const active = new Set(listActiveProjects(db).map((p) => p.id));
  return listResearchRuns(db).flatMap((run) => {
    const at = run.endedAt;
    if (at === null || at < since || run.state === ResearchRunState.Failed) return [];
    const only = run.projectIds.length === 1 ? run.projectIds[0] : undefined;
    if ((only !== undefined && !active.has(only)) || !isTold(db, run)) return [];
    const topic = run.topicId === null ? null : getResearchTopic(db, run.topicId);
    return [
      {
        kind: UpdateKind.Radar,
        key: `${UpdateKind.Radar}:${run.id}`,
        at,
        runId: run.id,
        name: reportName(run, run.name ?? topic?.name ?? null),
        projectId: only ?? null,
        act: run.openAct,
        try: run.openTry,
        watch: Math.max(0, run.tally.open - run.openActTry),
      },
    ];
  });
}

/** One row per project of the questions 10db went ahead on, which come newest first. */
function wentAheadRows(questions: readonly InboxItemDto[]): Unmarked<WentAheadUpdate>[] {
  const byProject = new Map<InboxItemDto['projectId'], [InboxItemDto, ...InboxItemDto[]]>();
  for (const card of questions) {
    const held = byProject.get(card.projectId);
    if (held === undefined) byProject.set(card.projectId, [card]);
    else held.push(card);
  }
  return [...byProject].map(([projectId, cards]) => ({
    kind: UpdateKind.WentAhead,
    key: `${UpdateKind.WentAhead}:${projectId}`,
    at: cards[0].createdAt,
    projectId,
    questions: cards,
  }));
}

const replyRow = ({ card, at, text }: CardReply): Unmarked<CardReplyUpdate> => ({
  kind: UpdateKind.CardReply,
  key: `${UpdateKind.CardReply}:${card.id}`,
  at,
  projectId: card.projectId,
  card,
  reply: text,
});

export function createUpdatesService(deps: UpdatesDeps): UpdatesService {
  const { state, clock } = deps;

  const rows = (db: DbReader): UpdateRow[] => {
    const now = clock.now().getTime();
    const daysAgo = (days: number): string => new Date(now - days * DAY_MS).toISOString();
    const watched = daysAgo(WATCHED_DAYS);
    return [
      ...watchpointRows(readWatchedRuns(db, watched), watched),
      ...radarRows(db, daysAgo(RADAR_DAYS)),
      ...wentAheadRows(openAssumedQuestions(db, { connectedTeams: deps.connectedTeams() })),
      ...cardRepliesAfterClose(db, daysAgo(REPLY_DAYS)).map(replyRow),
    ].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  };

  const updates = (): UpdatesDto => {
    const marks = readUpdateMarks(state.db);
    return {
      updates: rows(state.db).map((row): UpdateDto => {
        const mark = marks.get(row.key);
        const isUnread = (at: string): boolean => mark === undefined || at > mark;
        const unread = isUnread(row.at);
        return row.kind === UpdateKind.Watchpoint
          ? { ...row, unread, tasks: row.tasks.map((t) => ({ ...t, unread: isUnread(t.at) })) }
          : { ...row, unread };
      }),
    };
  };

  return {
    updates,
    markRead(input) {
      const now = clock.now();
      state.write((ctx) => {
        const listed = new Set(rows(ctx.tx).map((row) => row.key));
        const oldest = new Date(now.getTime() - MARK_DAYS * DAY_MS).toISOString();
        const marks = new Map(
          [...readUpdateMarks(ctx.tx)].filter(([key, at]) => listed.has(key) || at >= oldest),
        );
        for (const { key, at } of input.rows) {
          if (!input.read) {
            marks.delete(key);
            continue;
          }
          // Never past now, so news to come stays unread, and never back before an earlier read.
          const shown = at < now.toISOString() ? at : now.toISOString();
          const before = marks.get(key);
          marks.set(key, before !== undefined && before > shown ? before : shown);
        }
        writeUpdateMarks(ctx, marks);
      });
      return updates();
    },
    fix(input) {
      return state.write((ctx) => {
        const { taskId } = getWorkstreamRow(ctx.tx, input.workstreamId);
        const filed = insertWatchpointFollowUp(ctx, taskId, {
          watchpoints: [input.watchpoint],
          note: input.note,
        });
        return { taskId: filed.id };
      });
    },
  };
}
