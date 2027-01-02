import { interviewKeys } from './interview-queries';
import {
  AccountLoginEndedData,
  ConversationDeltaFrame,
  ConversationId,
  ConversationState,
  DaemonEvent,
  EventsHead,
  EventTicketDto,
  EventType,
  TaskId,
  GithubLoginEndedData,
  IN_TURN_STATES,
  ProjectId,
  WorkstreamId,
} from '@10db/contracts';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef } from 'react';
import { z } from 'zod';
import { readJson } from './client';
import type { DaemonConnection } from './connection';
import { useDaemon } from './provider';
import { accountKeys, accountLoginKey } from './account-queries';
import { activityKeys } from './activity-queries';
import { applyInboxEvent } from './inbox-live';
import { createInvalidationBatch } from './invalidation-batch';
import { capacityKey } from './capacity-queries';
import { chatKeys } from './chat-queries';
import { chatWorkKeys } from './chat-work-queries';
import { taskSessionKeys } from './task-session-queries';
import { conversationKeys, liveKeys, writeLiveFrame } from './conversation-queries';
import { githubKeys } from './github-queries';
import { goalKeys } from './goal-queries';
import { metricsKeys } from './metrics-queries';
import { qaChecklistKeys } from './qa-checklist-queries';
import { evalsKeys } from './evals-queries';
import { HAZARD_ASSESSMENT_KEY } from './hazard-queries';
import { KINDS_KEY } from './kind-queries';
import { modelKeys } from './model-queries';
import { NETWORK_HOSTS_KEY } from './network-host-queries';
import { deviceKeys } from './device-queries';
import { sharingKeys } from './sharing-queries';
import { PERSONAS_KEY } from './persona-queries';
import { playbookKeys } from './playbook-queries';
import {
  PEOPLE_KEY,
  QUESTION_ROUTES_KEY,
  ROUTING_RULES_KEY,
  SLACK_KEY,
  TIMERS_KEY,
} from './people';
import { radarKeys } from './radar-queries';
import { reviewLinkKeys } from './review-link-queries';
import { onboardingKeys } from './onboarding-queries';
import { passKeys, writePassActivity } from './pass-queries';
import { folderKeys } from './project-folder-queries';
import { queryKeys, writeWorkstreamContext } from './queries';
import { createRunPatcher, patchRunsFrom, runsOf } from './run-live';
import { shapeKeys } from './shape-queries';
import { linearPostKeys, linearReadKeys } from './linear-queries';
import { designCheckKeys, projectCommandsKeys, screenKeys } from './screen-queries';
import { skipKeys } from './skip-queries';
import { attachmentKeys } from './task-attachment-queries';
import { evalMarkerKeys } from './evals-queries';
import { updatesKeys } from './updates-queries';
import { watchpointKeys } from './watchpoint-queries';
import { statusKeys } from './status-queries';
import {
  FIGMA_SIGN_INS_KEY,
  LINEAR_SIGN_INS_KEY,
  PROJECT_INTEGRATIONS_KEY,
} from './sign-in-queries';
import { trustKeys } from './trust-queries';

export const STREAM_RETRY_BASE_MS = 500;
export const STREAM_RETRY_MAX_MS = 10_000;
/** A page hidden this long gets a new socket when it comes back: the old one may have died unheard. */
const STREAM_STALE_AFTER_MS = 30_000;
/** How long the head fetch may take before the stream retries. */
const HEAD_TIMEOUT_MS = 2_000;

/**
 * A goal's status, progress and rows are read from its tasks' runs and cards, so they follow these. The run
 * lists are not here: an event that changes a run's row names the run, which is read and patched into every
 * list (`run-live.ts`), so no list is read whole.
 */
const WORK: readonly QueryKey[] = [
  // A run's steps, read for its own view; the context updates of `PER_CALL_INVALIDATIONS` leave them be.
  queryKeys.runs,
  ['tasks'],
  goalKeys.all,
  // A run's change landing adds its checklist steps, with no event of their own.
  qaChecklistKeys.all,
];
/** The batch sheet's proposal: its candidates, claims and step plans follow all of these. */
const CANDIDATES: QueryKey = ['candidates'];

/** The Knowledge view's lists, its proposals and the provenance drawer. */
const KNOWLEDGE: readonly QueryKey[] = [['knowledge'], ['proposals'], ['provenance']];

/** What to refetch when an event about an entity type arrives. */
export const INVALIDATIONS: Readonly<Record<string, readonly QueryKey[]>> = {
  // 10db adds to a project's hazards by itself, so the page that lists the additions follows the project.
  // Your folder's holders, a chat's wait among them, change with a hold event, which is the project's.
  // Archive and Restore refresh the lists across projects from their own mutations (`archive-queries.ts`): a
  // project event also fires for every hazard 10db adds, and refetching the Board on each would cut a drag.
  project: [
    queryKeys.projects,
    CANDIDATES,
    HAZARD_ASSESSMENT_KEY,
    // A recorded eval manifest is the project's.
    evalsKeys.all,
    folderKeys.all,
    chatWorkKeys.all,
    // Whether a page can be shared follows the project's commands.
    reviewLinkKeys.shares,
  ],
  // A watchpoint count that was being made landed, so the counts that showed `counting` are asked again.
  watchpoint_coverage: [watchpointKeys.allCoverage],
  // A run's skip is recorded under its task's event; a task becoming done moves
  // Factory's Metrics.
  // Accept and Start's counts follow lanes freeing up.
  task: [
    ['tasks'],
    goalKeys.all,
    CANDIDATES,
    skipKeys.all,
    metricsKeys.all,
    qaChecklistKeys.all,
    shapeKeys.startCountsAll,
    // A follow-up's issue line follows its source, which a cancel releases.
    linearPostKeys.all,
  ],
  // A goal's strip counts its tasks and takes its status from their runs, batches and cards.
  goal: [goalKeys.all],
  // The digest's Decisions and Deviations rows.
  deviation: [goalKeys.all],
  // The Knowledge view. Confirming a principle resolves its proposal and accepting a proposal confirms
  // its principle, and any change to a record changes where it came from (retired, replaced), so the
  // three entities refetch the same lists. A decision is also a digest row. An open Plan view's converted
  // row reads its record's state (withdrawn or replaced, and retired for a principle), so a change made
  // outside the view (an MCP tool, a lane) refetches the conversations too.
  decision: [...KNOWLEDGE, goalKeys.all, shapeKeys.all],
  principle: [...KNOWLEDGE, shapeKeys.all],
  proposal: KNOWLEDGE,
  // Records were tagged in place.
  knowledge: KNOWLEDGE,
  interview: [interviewKeys.all],
  // A conversation's transcript, proposals, round and turn all change under this one event, and a
  // round changes how many rows wait in the sidebar.
  shape: [shapeKeys.all, chatKeys.all],
  // An explore conversation stored or changed an item, or moved state: its items and its state.
  conversation: [conversationKeys.all, chatKeys.all],
  // A chat was created, renamed, moved, archived or touched: the open tabs and Recent.
  chat: [chatKeys.all, chatWorkKeys.all, taskSessionKeys.all],
  // A pass opening, a turn starting or ending, a page Ready or signed off, a close step: each changes
  // the pass and its pages' turns, and can ask its pages' befores (its copy ready, its app back),
  // which their threads hold a place for.
  // A new turn can date a snapshot without changing its link. Leave notes and addresses alone.
  pass: [
    passKeys.all,
    folderKeys.all,
    taskSessionKeys.all,
    screenKeys.all,
    reviewLinkKeys.snapshots,
  ],
  board_column: [['board-columns'], CANDIDATES],
  network_hosts: [NETWORK_HOSTS_KEY],
  // Sharing this Mac changed state; a device paired, was used or was revoked. Share, Stop and Stay Reachable
  // can switch keep-awake on or off.
  sharing: [sharingKeys.all, queryKeys.keepAwake],
  device: [deviceKeys.all],
  // One account's sign-in to one of the builder's MCP servers started, ended or was cancelled; an ended
  // Connect Linear also turns the project's Linear on.
  mcp_sign_in: [
    trustKeys.signIns,
    LINEAR_SIGN_INS_KEY,
    FIGMA_SIGN_INS_KEY,
    PROJECT_INTEGRATIONS_KEY,
  ],
  // gh's login changed under a Sign In; the status and the setup check's gh row read it.
  github: [githubKeys.status, queryKeys.system],
  // A batch's state shows on the board's strip and in its list; cancelling an abandoned batch's work moves tasks.
  batch: [queryKeys.projects, ['batches'], ...WORK, CANDIDATES],
  // Lanes changing can switch keep-awake on or off. A pass page's state is its run's, paused or resumed
  // by a usage limit with no pass event.
  // A review step's result carries its watchpoint notes, so the open For You follows the run too.
  workstream: [
    ...WORK,
    watchpointKeys.hits,
    queryKeys.keepAwake,
    CANDIDATES,
    passKeys.live,
    folderKeys.all,
    taskSessionKeys.all,
    shapeKeys.startCountsAll,
  ],
  session: WORK,
  claim: [...WORK, CANDIDATES],
  handoff: WORK,
  // A run's watchpoint reading is an evidence row, so its For You section follows it.
  // A covered suite's marker is one too.
  evidence: [
    ...WORK,
    watchpointKeys.hits,
    watchpointKeys.cost,
    evalMarkerKeys.all,
    updatesKeys.all,
  ],
  // An account pause moves workstreams, which send their own events.
  account: [accountKeys.all, modelKeys.all, trustKeys.signIns],
  // A card opening or closing names the runs it targets (`workstreamIds`), which are patched in the run lists.
  inbox: [
    queryKeys.inbox,
    queryKeys.runs,
    goalKeys.all,
    metricsKeys.all,
    watchpointKeys.cost,
    updatesKeys.all,
  ],
  app_setting: [
    linearReadKeys.all,
    queryKeys.keepAwake,
    queryKeys.offsiteBackup,
    queryKeys.agentSkill,
    queryKeys.cleanupReport,
    watchpointKeys.all,
    capacityKey,
    updatesKeys.all,
  ],
  // Settings › People lists people and the routes each answers; Question Routing and a task's question routes
  // name them. Step plans, which only the batch sheet shows, are not read from people; they follow personas,
  // and so do the Models page's picks.
  persona: [CANDIDATES, modelKeys.all, PERSONAS_KEY],
  person: [PEOPLE_KEY, ROUTING_RULES_KEY, QUESTION_ROUTES_KEY],
  // A link's row, generation or note changed: the links list, the dialog and its address follow.
  review_link: [reviewLinkKeys.all],
  // A Radar run filed, failed or moved, or a finding was triaged: the lists, the report and a task's why follow.
  research_run: [radarKeys.all, updatesKeys.all],
  research_finding: [radarKeys.all, updatesKeys.all],
  // A topic was saved, edited, paused, run or deleted: its page, the Topics table and the panel's groups follow.
  research_topic: [radarKeys.all],
  // Placement follows the live connection: a sent card is Waiting's while Slack is connected, so every list
  // and every count is read again.
  slack: [SLACK_KEY, queryKeys.inbox, ['inbox-rows'], updatesKeys.all],
  stakeholder_timers: [TIMERS_KEY],
  // A send going out or coming back changes how many questions a project has out, which its Slack Select reads.
  // The runs its card targets show who the question is out with (`waitingOn`): the send names them, and they are
  // patched, not listed.
  stakeholder_send: [queryKeys.inbox, goalKeys.all, PROJECT_INTEGRATIONS_KEY],
  // The Models page lists profiles and what each account offers.
  model_profile: [CANDIDATES, modelKeys.all],
  account_models: [modelKeys.all],
  // Settings › Playbook reads the playbook and the kinds, and the picks follow both; a kind also changes which
  // rigors a task may take and what its card shows.
  playbook: [playbookKeys.all, modelKeys.all],
  kind: [KINDS_KEY, modelKeys.all, ['tasks'], CANDIDATES],
  routing_rules: [CANDIDATES, ROUTING_RULES_KEY, QUESTION_ROUTES_KEY],
  benchmarks: [CANDIDATES],
  // A project's App Preview health line, in Settings and on the Workbench start page.
  app_preview_health: [projectCommandsKeys.all, onboardingKeys.statuses],
  // A project's app was worked out a step further: its checklist and the sidebar's mark read it again.
  onboarding: [onboardingKeys.all],
  // The holds the rail's status line shows: the daemon says when the shown set changes.
  app: [statusKeys.all],
};

/** What to refetch for one event type, on top of its entity type's entries. */
export const EVENT_INVALIDATIONS: Readonly<Partial<Record<EventType, readonly QueryKey[]>>> = {
  // A session's tokens and dollars are recorded when it ends, not on its per-tool-call events.
  'session.ended': [accountKeys.usage],
  // A builder message, an agent's reply or a notice joined a task's thread (its conversation's items
  // follow their own events); a reply ends a turn, so what streams is read again, and a message to a
  // page makes it working before its turn starts.
  'task.message_added': [passKeys.turnsAll, passKeys.live, liveKeys.all],
  // A picture of a task's page was kept: its thread and its drawer show it.
  'task.screen_added': [screenKeys.all],
  // A file or a link joined or left a task: its drawer lists them, and its card counts them.
  'task.attachments_changed': [attachmentKeys.all],
  // The reporter's update on a task's Linear issue was owed, recorded, withheld or failed.
  'linear_post.changed': [linearPostKeys.all],
  // A live eval run started or ended: its suite's runs, and a covered task's "not run", read again.
  'eval.live_run_changed': [evalsKeys.all, evalMarkerKeys.all],
  // A sweep started, moved to its next model or ended: its suite's sweep and runs are read again.
  'eval.sweep_changed': [evalsKeys.all, evalMarkerKeys.all],
  // A notice that asks nothing joined Activity, and its task's drawer lists it.
  'notice.posted': [activityKeys.all],
  // A turn began or ended: what streams is read again, so an item that finished leaves it, and what the turn
  // changed in the session's worktree is read again.
  'conversation.state': [liveKeys.all, chatWorkKeys.all],
};

/**
 * What to refetch for an event a session sends once per tool call, in place of its entity type's entries. Those
 * read every task and goal again, megabytes the daemon builds on its main thread, so a working lane's calls
 * would keep the daemon too busy to answer anything else.
 */
const PER_CALL_INVALIDATIONS: Readonly<Partial<Record<EventType, readonly QueryKey[]>>> = {
  // Written into its pass's cached page (`writePassActivity`); nothing a list shows follows it.
  'session.activity': [],
  // Written into the cached run lists (`writeWorkstreamContext`); nothing is read again.
  'session.context': [],
};

/** What `session.context` carries: the run and the share of its context window used. */
const SessionContextData = z.object({ workstreamId: WorkstreamId, percentage: z.number() });

/**
 * A session's report of its background jobs or its slash commands: it changes the conversation's own state
 * and nothing stored, so no items or streams are read again for it. The chats are read again for background
 * jobs alone, which a session's row shows when a subagent outlives its turn.
 */
function isStateReport(event: DaemonEvent): boolean {
  return (
    event.type === EventType.ConversationState &&
    (event.data['backgroundTasks'] === true ||
      event.data['commands'] === true ||
      event.data['status'] === true ||
      event.data['turnStartedAt'] === true)
  );
}

/** Whether a conversation's turn ended, which is when a reply about a card that has closed joins Updates. */
function endsTurn(event: DaemonEvent): boolean {
  if (event.type !== EventType.ConversationState) return false;
  const state = z.enum(ConversationState).safeParse(event.data['state']);
  return state.success && !IN_TURN_STATES.has(state.data);
}

/** The queries an event makes stale that are read again as themselves, never with what lies under them. */
export function exactInvalidationsFor(event: DaemonEvent): readonly QueryKey[] {
  if (!isStateReport(event)) return [];
  const id = ConversationId.safeParse(event.entityId);
  return id.success ? [conversationKeys.one(id.data)] : [];
}

export function invalidationsFor(event: DaemonEvent): readonly QueryKey[] {
  if (isStateReport(event)) return event.data['backgroundTasks'] === true ? [chatKeys.all] : [];
  // Evaluation progress and icon changes also use project.changed. Neither affects a setup scan.
  const changedProject =
    event.type === 'commit.recorded'
      ? ProjectId.safeParse(event.data['projectId']).data
      : event.type === 'project.changed' && event.data['workbench'] === true
        ? ProjectId.safeParse(event.entityId).data
        : undefined;
  const proved =
    event.entityType === 'onboarding' ? ProjectId.safeParse(event.entityId).data : undefined;
  return [
    ...(PER_CALL_INVALIDATIONS[event.type] ?? INVALIDATIONS[event.entityType] ?? []),
    ...(EVENT_INVALIDATIONS[event.type] ?? []),
    ...(endsTurn(event) ? [updatesKeys.all] : []),
    ...(proved !== undefined ? [passKeys.start(proved)] : []),
    ...(changedProject !== undefined
      ? [
          queryKeys.workbenchSetup(changedProject),
          passKeys.start(changedProject),
          onboardingKeys.statuses,
        ]
      : []),
  ];
}

/** The stream's address: the cursor and a one-use ticket, never the token. */
export function eventStreamUrl(conn: DaemonConnection, after: number, ticket: string): string {
  const url = new URL('/events/stream', conn.url);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('after', String(after));
  url.searchParams.set('ticket', ticket);
  return url.toString();
}

const eventListeners = new Set<(event: DaemonEvent) => void>();

/** Hears every event the window's one stream receives (a dialog waiting on one thing), without a stream of its own. */
export function subscribeToEvents(listener: (event: DaemonEvent) => void): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

/**
 * One live event stream. A fresh UI starts at the daemon's head; afterwards it resumes from the
 * last seq it saw, across drops and across a daemon restart on a new port, so nothing is applied
 * twice. A cursor far behind is started at the head instead (the daemon's `REPLAY_LIMIT`); every query is
 * refetched at each open, so only listeners miss those. The queries an event touches are refetched at the end
 * of a short window shared by every event in it (`invalidation-batch.ts`), so a burst reads each list once.
 */
export function useEventStream(onEvent?: (event: DaemonEvent) => void): void {
  const { client, connection } = useDaemon();
  const queryClient = useQueryClient();
  // Kept across reconnects: a restarted daemon has the same database, so its log continues this seq.
  // A daemon on a wiped data dir starts over at 1; the UI then needs a reload to see its events.
  const lastSeq = useRef<number | null>(null);
  const listener = useEffectEvent((event: DaemonEvent) => {
    onEvent?.(event);
  });

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let waiting = false;
    let hiddenAt: number | null = null;
    const invalidations = createInvalidationBatch(queryClient);
    const runPatches = createRunPatcher(queryClient, client);

    function receive(raw: unknown): void {
      if (typeof raw !== 'string') return;
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return;
      }
      // A live frame is never stored and takes no seq (sessions spec §6.5): the cursor stays.
      const frame = ConversationDeltaFrame.safeParse(json);
      if (frame.success) {
        writeLiveFrame(queryClient, frame.data);
        return;
      }
      const parsed = DaemonEvent.safeParse(json);
      if (!parsed.success) return;
      const event = parsed.data;
      // The daemon sends each seq once; a resend at a reconnect seam is ignored.
      if (lastSeq.current !== null && event.seq <= lastSeq.current) return;
      lastSeq.current = event.seq;
      invalidations.add(invalidationsFor(event));
      invalidations.addExact(exactInvalidationsFor(event));
      applyInboxEvent(queryClient, client, event);
      for (const run of runsOf(event)) runPatches.add(run);
      patchRunsFrom(queryClient, event);
      // A lane's design check, or its verdict, was kept: only that task's drawer asks again.
      if (event.type === EventType.TaskChanged && typeof event.data['designCheckId'] === 'string')
        void queryClient.invalidateQueries({
          queryKey: designCheckKeys.of(TaskId.parse(event.entityId)),
        });
      if (event.type === EventType.AccountLoginEnded) {
        const ended = AccountLoginEndedData.safeParse(event.data);
        if (ended.success)
          queryClient.setQueryData(accountLoginKey(ended.data.accountId), ended.data);
      }
      if (event.type === EventType.GithubLoginEnded) {
        const ended = GithubLoginEndedData.safeParse(event.data);
        if (ended.success) queryClient.setQueryData(githubKeys.loginEnd, ended.data);
      }
      // One arrives per tool call: a pass lane's is written into its page, never refetched.
      if (event.type === EventType.SessionActivity) writePassActivity(queryClient, event);
      if (event.type === EventType.SessionContext) {
        const context = SessionContextData.safeParse(event.data);
        if (context.success)
          writeWorkstreamContext(queryClient, context.data.workstreamId, context.data.percentage);
      }
      listener(event);
      for (const heard of eventListeners) heard(event);
    }

    function retry(): void {
      if (stopped) return;
      const delay = Math.min(STREAM_RETRY_BASE_MS * 2 ** attempt, STREAM_RETRY_MAX_MS);
      attempt += 1;
      waiting = true;
      timer = setTimeout(() => {
        waiting = false;
        void open();
      }, delay);
    }

    // A page coming back opens the stream at once rather than waiting out a retry's backoff, and one away for a while
    // replaces its socket: a socket that went dead while a phone slept says nothing until TCP gives up.
    function onVisibility(event: Event): void {
      // iOS may suspend a page with only `pagehide`, and a page restored from the back-forward cache says `pageshow`.
      if (event.type === 'pagehide' || document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (stopped) return;
      if (waiting) {
        clearTimeout(timer);
        waiting = false;
        attempt = 0;
        void open();
        return;
      }
      const old = socket;
      if (old === null || away < STREAM_STALE_AFTER_MS) return;
      socket = null;
      old.close();
      void open();
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onVisibility);
    window.addEventListener('pageshow', onVisibility);

    async function open(): Promise<void> {
      let after = lastSeq.current;
      if (after === null) {
        try {
          const head = await client.events.head.$get(undefined, {
            init: { signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) },
          });
          const seq = (await readJson(head, EventsHead)).seq;
          // A stale effect (StrictMode, a new connection) must not touch the cursor, and the
          // cursor only moves forward.
          if (stopped) return;
          lastSeq.current = Math.max(lastSeq.current ?? seq, seq);
          after = lastSeq.current;
        } catch {
          retry();
          return;
        }
      }
      let ticket: string;
      try {
        // A ticket opens one socket and lapses in seconds; a failed request is a failed connect.
        const issued = await client.events.ticket.$post(undefined, {
          init: { signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) },
        });
        ticket = (await readJson(issued, EventTicketDto)).ticket;
      } catch {
        retry();
        return;
      }
      if (stopped) return;
      const ws = new WebSocket(eventStreamUrl(connection, after, ticket));
      socket = ws;
      ws.addEventListener('open', () => {
        attempt = 0;
        // Refetch what's on screen once per open. After a drop, anything could have changed. On the first
        // open, an event between a list fetch and the head read would otherwise never be applied.
        void queryClient.invalidateQueries();
      });
      ws.addEventListener('message', (message) => {
        receive(message.data);
      });
      ws.addEventListener('close', () => {
        if (socket !== ws) return;
        socket = null;
        retry();
      });
    }

    void open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      invalidations.cancel();
      runPatches.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onVisibility);
      window.removeEventListener('pageshow', onVisibility);
      const ws = socket;
      socket = null;
      ws?.close();
    };
  }, [client, connection, queryClient]);
}
