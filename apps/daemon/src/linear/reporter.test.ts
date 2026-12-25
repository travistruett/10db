import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import {
  AcceptanceVerdict,
  AccountKind,
  ConversationOwnerKind,
  CriterionStanding,
  EventType,
  EvidenceKind,
  ExternalKind,
  LinearEventKind,
  LinearPostState,
  linearLoopKey,
  LinearVia,
  OutlookCause,
  Provider,
  ScreenKind,
  TaskStatus,
  WorkstreamState,
  type AcceptanceDetail,
  type AccountId,
  type LinearPostId,
  type LinearSignInRowDto,
  type ProjectDto,
  type ProjectId,
  type TaskDto,
} from '@10db/contracts';
import {
  attachLinearCommentId,
  attachLinearStatusSet,
  createTestStore,
  enqueueLinearPost,
  findOpenByFoldKey,
  getSession,
  getTask,
  insertEvidence,
  insertTask,
  insertTaskScreen,
  insertWorkstream,
  lastItems,
  listLinearPosts,
  recordLinearPosts,
  seedAccount,
  seedProject,
  setAppSetting,
  setTaskStatus,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offJudge } from '../../test/engine';
import { tempDir } from '../../test/fixtures';
import { captureLogs, type LogCapture } from '../../test/log-capture';
import { ManualClock } from '../clock';
import { createExploreEngine, type ExploreEngine } from '../conversation';
import {
  createEventBus,
  createLiveFrames,
  createStateStore,
  type EventBus,
  type StateStore,
} from '../events';
import { createGit } from '../git';
import {
  createInboxService,
  createStatusSweep,
  STATUS_ESCALATES_AFTER_MS,
  type InboxService,
} from '../inbox';
import { silentLogger } from '../log';
import type { PicturesOutlook } from '../pictures';
import { handOverEdits } from '../runner';
import { createMcpHandler, mintSessionToken } from '../mcp';
import { FakeAdapter, type FakeScriptBook } from '../sessions';
import {
  createLinearReporter,
  HOLD_RETRY_MS,
  PICTURES_POLL_MS,
  PICTURES_WAIT_MS,
  REPORTER_STARTER,
  type LinearReporter,
  type ReconciledCheck,
} from './reporter';
import { reporterConversations } from './reporter-conversation';
import { REPORT_DELAY_MS, subscribeLinearEvents } from './reporter-events';
import { answerReporterCard, linearReporterFoldKey, ReporterChoice } from './reporter-inbox';
import { LinearKeyUnusableError } from './read-service';
import { reporterHooks } from './reporter-owner';
import type { LinearSignInRow } from './reporter-reach';
import { LinearWriteError } from './reporter-writer';
import { MATCH_FIRST_LINE, MATCH_STARTER } from './issue-match';
import { SNAPSHOT_FIRST_LINE, SNAPSHOT_STARTER } from './snapshot';

// The reporter on the real pipeline: the store, the explore engine with the fake adapter, the daemon's own
// MCP endpoint and a manual clock. Only the agent is scripted.

type FakeStep = FakeScriptBook[string][number][number];

const ISSUE = 'issue-uuid-1';
const PREFIX = 'mcp__linear__';
const KEY = `Chat: ${REPORTER_STARTER}`;

let store: Store;
let closeStore: () => void;
let state: StateStore;
let project: ProjectDto;
let task: TaskDto;
let clock: ManualClock;
let engine: ExploreEngine;
let adapter: FakeAdapter;
let book: FakeScriptBook;
let mcpUrl: string;
let server: ReturnType<typeof serve>;
let reporter: LinearReporter;
let repo: { path: string; cleanup(): void };
/** Makes the next launch throw, as an account with no model to run would. */
let launchError: Error | null = null;
/** The headers of the account's Linear entry: an Authorization one lets 10db write the comments itself. */
let linearHeaders: Record<string, string> | null = null;
/** The comments 10db wrote through its own writer, and the refusal its next write gets. */
let written: { issueId: string; body: string }[] = [];
let writeError: { message: string; refused: boolean; signedOut?: boolean } | null = null;
/** The pictures 10db asked Linear to prepare, and the files it sent to the signed address. */
let prepared: { filename: string; size: number }[] = [];
let sent: { url: string; method: string | undefined }[] = [];
/** What the pictures service says of the task's after picture; a test may change it as the capture goes on. */
let outlook: () => PicturesOutlook = () => ({ kind: 'none', cause: OutlookCause.AfterRecorded });
let outlookCalls = 0;
/** How each account reaches Linear, as the sign-in check reads it; the project's own account alone by default. */
let signInRows: (projectId?: ProjectId) => LinearSignInRow[];
/** The account each run's session was launched on. */
let launchedOn: AccountId[] = [];
/** When a session's credentials end, as `prepare` reports it. */
let credentialsExpireAt: string | null = null;
/** What the reporter told of each daily check that left the queue. */
let reconciled: ReconciledCheck[] = [];
/** The project whose next session cannot be prepared because its Linear key is refused, and a key that went stale. */
let refusedKeyOf: ProjectId | null = null;
let keyCurrent: (() => boolean) | null = null;
let logs: LogCapture;
let bus: EventBus;
/** The world's Inbox, wired as `daemon/start.ts` wires it: a Retry on the reporter's card wakes the reporter. */
let inbox: InboxService;

const BODY = 'The run started on this task.';

/**
 * A team's statuses as Linear's MCP server lists them: with ids, no positions, a review status before the one
 * a run starts in, and a type 10db never moves to or from.
 */
const TEAM_STATUSES = [
  { id: 'st-1', type: 'started', name: 'In Review' },
  { id: 'st-2', type: 'started', name: 'In Progress' },
  { id: 'st-3', type: 'backlog', name: 'Backlog' },
  { id: 'st-4', type: 'duplicate', name: 'Duplicate' },
  { id: 'st-5', type: 'unstarted', name: 'Todo' },
  { id: 'st-6', type: 'canceled', name: 'Canceled' },
  { id: 'st-7', type: 'completed', name: 'Done' },
];
/** What the agent read of the issue's statuses, for an update that moves one. */
const STATUS = { current: 'Backlog', statuses: TEAM_STATUSES };

const SIGNED_UPLOAD =
  'https://storage.googleapis.com/linear-uploads-c4/a/b?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=linear-server%40linear-1.iam.gserviceaccount.com%2F20261125%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Signature=ab';

/** Hands 10db the body, writes the comment 10db built, and names its id in the closing message. */
function recordingScript(postId: LinearPostId, closing = `${postId}: comment-1`): FakeStep[] {
  return [
    { do: 'mcp', tool: 'report_linear_post', args: { postId, body: BODY, status: STATUS } },
    // The team key repeats across workspaces, so Linear's own id is the only one accepted.
    { do: 'tool', toolName: `${PREFIX}save_comment`, input: { issueId: 'AMP-1', body: 'x' } },
    {
      do: 'tool',
      toolName: `${PREFIX}save_comment`,
      input: { issueId: ISSUE, body: '$comment.body' },
      result: JSON.stringify({ id: 'comment-1' }),
    },
    { do: 'say', text: closing },
    { do: 'turn_complete' },
  ];
}

/** A read the guard allows: the run reached Linear. */
const READ_ISSUE: FakeStep = {
  do: 'tool',
  toolName: `${PREFIX}get_issue`,
  input: { id: ISSUE },
  result: '{}',
};

/** The session takes 10db's second ask, after a turn that left updates open. */
const ASKED_AGAIN: FakeStep[] = [
  { do: 'await_message', contains: 'still owed' },
  { do: 'consume' },
];

/** A reporter over the world's store and engine, registered as the Reporter conversation's owner. */
function makeReporter(): LinearReporter {
  const made = createLinearReporter({
    state,
    clock,
    log: logs.logger,
    engine,
    conversations: reporterConversations(state),
    signIns: { list: (projectId) => Promise.resolve({ rows: signInRows(projectId) }) },
    inbox,
    picturesOutlook: () => {
      outlookCalls += 1;
      return outlook();
    },
    onReconciled: (check) => {
      reconciled.push(check);
    },
    send: (url, init) => {
      sent.push({
        url: typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
        method: init?.method,
      });
      return Promise.resolve(new Response(null, { status: 200 }));
    },
  });
  engine.register(
    ConversationOwnerKind.Reporter,
    reporterHooks({
      state,
      log: logs.logger,
      mcp: { url: mcpUrl },
      runs: made,
      signIns: { list: (projectId) => Promise.resolve({ rows: signInRows(projectId) }) },
      commentWriter: () => ({
        preparePicture: ({ filename, size }) => {
          prepared.push({ filename, size });
          return Promise.resolve({
            url: SIGNED_UPLOAD,
            headers: { 'Content-Type': 'image/png' },
            markdown: `![${filename}](https://uploads.linear.app/${filename})`,
            assetUrl: `https://uploads.linear.app/${filename}`,
          });
        },
        postComment: (comment) => {
          written.push(comment);
          return writeError === null
            ? Promise.resolve('direct-1')
            : Promise.reject(
                new LinearWriteError(writeError.message, writeError.refused, writeError.signedOut),
              );
        },
      }),
      launch: (_projectId, accountId) => {
        if (launchError !== null) throw launchError;
        launchedOn.push(accountId);
        return {
          cwd: repo.path,
          model: 'claude-sonnet-5-5',
          modelId: 'claude-sonnet-5-5',
          effort: 'low',
          env: {},
          account: {
            accountId,
            label: 'Claude plan',
            kind: AccountKind.ClaudeSubscription,
            harness: Provider.Claude,
            identity: null,
          },
        };
      },
      prepare: ({ projectId }) =>
        projectId === refusedKeyOf
          ? Promise.reject(new LinearKeyUnusableError('was refused by Linear'))
          : Promise.resolve({
              keyCurrent,
              sandbox: null,
              yourMcpServers: {
                linear: {
                  connect: {
                    type: 'http',
                    url: 'https://mcp.linear.app/mcp',
                    headers: linearHeaders,
                  },
                  claudeName: null,
                  claudeOAuth: null,
                  codex: {
                    enabledTools: null,
                    disabledTools: [],
                    startupTimeoutSec: null,
                    toolTimeoutSec: null,
                    oauth: null,
                    scopes: null,
                    oauthResource: null,
                    unused: [],
                  },
                },
              },
              claudeConnectorsOff: [],
              credentialsExpireAt,
              track: () => undefined,
              release: () => Promise.resolve(),
            }),
    }),
  );
  return made;
}

beforeEach(async () => {
  logs = captureLogs();
  refusedKeyOf = null;
  keyCurrent = null;
  launchError = null;
  launchedOn = [];
  credentialsExpireAt = null;
  reconciled = [];
  signInRows = () => [
    {
      accountId: project.accountId,
      accountLabel: 'Claude plan',
      via: LinearVia.Server,
      signedIn: null,
      note: null,
      unchecked: false,
      serverKey: null,
    },
  ];
  linearHeaders = null;
  written = [];
  writeError = null;
  prepared = [];
  sent = [];
  outlook = () => ({ kind: 'none', cause: OutlookCause.AfterRecorded });
  outlookCalls = 0;
  clock = new ManualClock();
  // The store writes on the world's clock, as the daemon's does.
  ({ store, close: closeStore } = createTestStore(() => clock.now()));
  repo = tempDir('reporter');
  bus = createEventBus();
  state = createStateStore(store, bus);
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onFlagAnswerInWrite: (ctx, item, answer) => {
      const retried = answerReporterCard(ctx, item, answer);
      return retried === null
        ? undefined
        : () => {
            reporter.wake(retried);
          };
    },
  });
  book = {};
  adapter = new FakeAdapter(book);
  project = seedProject(store, { name: 'alpha', repoPath: repo.path });
  task = store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Add search',
      acceptanceCriteria: ['search works'],
      areas: ['api'],
      external: {
        kind: ExternalKind.Linear,
        id: 'AMP-1',
        issueId: ISSUE,
        url: 'https://linear.app/ampsio/issue/AMP-1',
      },
    }),
  ).value;
  store.write((ctx) => {
    setAppSetting(ctx, `linear-reporter.${project.id}`, { on: true, note: '' });
  });
  engine = createExploreEngine({
    state,
    adapter,
    clock,
    log: silentLogger,
    dataDir: repo.path,
    frames: createLiveFrames(),
    bus,
    mintToken: mintSessionToken,
    accountBlocked: () => null,
    defaultPauseMs: 30 * 60_000,
    withdrawCard: () => undefined,
  });
  server = serve({
    fetch: createMcpHandler({
      protectedPaths: [],
      state,
      inbox: createInboxService({ state, onParkedAnswer: () => undefined }),
      git: createGit(),
      log: silentLogger,
      judge: offJudge,
      waitObserverFor: () => undefined,
      sessionSignal: () => undefined,
      askedToHandOff: () => undefined,
      handOverClaim: (handover) => handOverEdits({ state, git: createGit() }, handover),
      ownsFolderWork: () => Promise.resolve(false),
      // Reads the reporter at call time: a test swaps it for a new one over the same store.
      reporter: {
        reportPost: (id, input) => reporter.reportPost(id, input),
        uploadPicture: (id, input) => reporter.uploadPicture(id, input),
      },
    }),
    hostname: '127.0.0.1',
    port: 0,
  });
  await new Promise((resolve) => server.once('listening', resolve));
  // serve() on a TCP port reports an AddressInfo once listening.
  mcpUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`;
  reporter = makeReporter();
});

afterEach(async () => {
  await reporter.stop();
  await engine.close();
  server.close();
  repo.cleanup();
  closeStore();
});

const oweOne = (
  dedupeKey = 'run_started:1:0',
  event: LinearEventKind = LinearEventKind.RunStarted,
  {
    detail = {},
    dueInMs = 30_000,
    of = task,
  }: { detail?: Record<string, string | boolean | null>; dueInMs?: number; of?: TaskDto } = {},
): LinearPostId => {
  const row = store.write((ctx) =>
    enqueueLinearPost(ctx, {
      taskId: of.id,
      projectId: of.projectId,
      event,
      dedupeKey,
      attempt: 1,
      detail,
      dueAt: new Date(clock.now().getTime() + dueInMs).toISOString(),
    }),
  ).value;
  if (row === null) throw new Error('the row was not made');
  reporter.poke(of.id);
  return row.id;
};

const rows = () => listLinearPosts(store.db, task.id);

describe('the Linear reporter', () => {
  it('runs a pending row on a linked task after 30 s and records what the session wrote', async () => {
    const id = oweOne();
    book[KEY] = [recordingScript(id)];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(rows()[0]?.commentIds).toEqual(['comment-1']);
    expect(rows()[0]?.sessionId).not.toBeNull();
    // The write by the team key was refused by the guard; the one by Linear's own id went through.
    const guarded = adapter.observations.filter((o) => o.kind === 'denied_by_guard');
    expect(guarded).toHaveLength(1);
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(1);
    // A reporter's run never holds an update drain.
    expect(engine.busy()).toEqual([]);
  });

  it('moves a local landing to the review status and label the convention names, and records it', async () => {
    const convention = { landed: { state: 'In Review', label: 'Ready for Release' } };
    reporter.setSettings(project.id, { on: true, note: '', convention });
    const id = oweOne('landed:bat-1', LinearEventKind.Landed, {
      detail: { baseBranch: 'build', commit: 'a'.repeat(40), localCopy: true },
    });
    // The convention names no waiting step, so this update moves nothing.
    const waiting = oweOne('waiting:1:0', LinearEventKind.Waiting);
    book[KEY] = [
      [
        { do: 'tool', toolName: `${PREFIX}get_issue`, input: { id: ISSUE }, result: '{}' },
        // An update that can move nothing is taken with its body alone: it has no use for the statuses.
        { do: 'mcp', tool: 'report_linear_post', args: { postId: waiting, body: BODY } },
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: '$comment.body' },
          result: JSON.stringify({ id: 'comment-0' }),
        },
        // The body alone, as an agent that skips the status reads hands it over: refused, so the move can't be skipped.
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY } },
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        // The agent's own choice, not the pick: refused.
        {
          do: 'tool',
          toolName: `${PREFIX}save_issue`,
          input: { id: ISSUE, state: 'In Progress' },
        },
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: '$comment.body' },
          result: JSON.stringify({ id: 'comment-1' }),
        },
        {
          do: 'tool',
          toolName: `${PREFIX}save_issue`,
          input: { id: ISSUE, state: 'In Review', addLabels: ['Ready for Release'] },
          result: '{}',
        },
        // A label the convention doesn't name for this move: refused.
        {
          do: 'tool',
          toolName: `${PREFIX}save_issue`,
          input: { id: ISSUE, addLabels: ['Live'] },
        },
        { do: 'say', text: `${waiting}: comment-0\n${id}: comment-1` },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    const row = (postId: LinearPostId) => rows().find((r) => r.id === postId);
    await expect
      .poll(() => rows().map((r) => r.state), { timeout: 10_000 })
      .toEqual([LinearPostState.Recorded, LinearPostState.Recorded]);
    expect(row(id)?.statusSet).toBe('In Review');
    expect(row(id)?.commentIds).toEqual(['comment-1']);
    expect(row(waiting)?.statusSet).toBeNull();
    expect(row(waiting)?.commentIds).toEqual(['comment-0']);
    const results = adapter.observations.filter((o) => o.kind === 'mcp_result');
    expect(results.map((o) => o.detail['isError'])).toEqual([false, true, false]);
    expect(String(results[1]?.detail['text'])).toContain('list_issue_statuses');
    // 10db's answer names the comment, then the status and label it picked.
    expect(String(results[2]?.detail['text'])).toMatch(
      /save_comment[\s\S]*save_issue[\s\S]*In Review[\s\S]*addLabels[\s\S]*Ready for Release/,
    );
    expect(adapter.observations.filter((o) => o.kind === 'denied_by_guard')).toHaveLength(2);
    // The Settings switch and note save no convention: the stored one stays.
    reporter.setSettings(project.id, { on: true, note: '' });
    expect(reporter.settings(project.id).convention).toEqual(convention);
  });

  it('moves a loop issue to Done on a verified landing and to review otherwise', async () => {
    store.write((ctx) => {
      setAppSetting(ctx, linearLoopKey(project.id), { linearProjectId: 'lp-1', name: 'Loop' });
    });
    // The run finished in place with its one criterion read as met; the task is done.
    const run = store.write((ctx) =>
      insertWorkstream(ctx, task.id, {
        batchId: null,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }),
    ).value;
    const acceptance = (standing?: CriterionStanding) => {
      const detail: AcceptanceDetail = {
        criteria: [
          standing === undefined
            ? { criterion: 'search works', verdict: AcceptanceVerdict.Met, note: 'read as met' }
            : {
                criterion: 'search works',
                verdict: AcceptanceVerdict.Unclear,
                note: 'unclear',
                standing,
              },
        ],
        unasked: null,
        sentBack: false,
        reviewFollows: true,
        tryIt: false,
      };
      store.write((ctx) =>
        insertEvidence(ctx, {
          workstreamId: run.id,
          kind: EvidenceKind.Acceptance,
          command: null,
          exitCode: null,
          summary: 'Acceptance',
          logPath: null,
          commitShas: [],
          detail,
        }),
      );
    };
    acceptance();
    state.write((ctx) => {
      for (const to of [
        WorkstreamState.Starting,
        WorkstreamState.Verifying,
        WorkstreamState.Done,
      ] as const)
        transitionWorkstream(ctx, run.id, { to, fence: null });
      setTaskStatus(ctx, task.id, TaskStatus.Done);
    });
    const landed = (key: string) =>
      oweOne(key, LinearEventKind.Landed, {
        detail: { baseBranch: 'build', commit: 'a'.repeat(40), localCopy: true },
      });
    // One script per reporter run, in the order the runs start.
    const scripts: FakeStep[][] = [];
    book[KEY] = scripts;
    const settle = async (id: LinearPostId, set: string, read = STATUS) => {
      scripts.push([
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: read } },
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: '$comment.body' },
          result: JSON.stringify({ id: 'comment-1' }),
        },
        {
          do: 'tool',
          toolName: `${PREFIX}save_issue`,
          input: { id: ISSUE, state: set },
          result: '{}',
        },
        { do: 'say', text: `${id}: comment-1` },
        { do: 'turn_complete' },
      ]);
      // The reporter may still be winding down the run before; its next wake takes this row once it is due.
      await expect
        .poll(
          () => {
            clock.advance(30_000);
            return rows().find((r) => r.id === id)?.state;
          },
          { timeout: 10_000 },
        )
        .toBe(LinearPostState.Recorded);
    };
    // Verified, with a note that would steer status in another project: Done, from a status the builder chose.
    reporter.setSettings(project.id, { on: true, note: 'Use Ready for Release.' });
    const first = landed('landed:bat-1');
    await settle(first, 'Done', { current: 'In Progress', statuses: TEAM_STATUSES });
    expect(rows().find((r) => r.id === first)?.statusSet).toBe('Done');
    // A product call still open on the same chain keeps the issue at review.
    acceptance(CriterionStanding.ProductCall);
    const second = landed('landed:bat-2');
    await settle(second, 'In Review', { current: 'In Progress', statuses: TEAM_STATUSES });
    expect(rows().find((r) => r.id === second)?.statusSet).toBe('In Review');
  });

  it("brings a drifted issue to its task's step on a daily check, with no comment, and tells what it changed", async () => {
    const convention = { landed: { state: 'In Review', label: 'Ready for Release' } };
    reporter.setSettings(project.id, { on: true, note: '', convention });
    // The start reached Linear and left the issue In Progress; the landing's own update never did.
    const started = oweOne();
    store.write((ctx) => {
      recordLinearPosts(ctx, [started], {
        state: 'recorded',
        attachmentUrl: null,
      });
      attachLinearCommentId(ctx, started, 'comment-0');
      attachLinearStatusSet(ctx, started, 'In Progress');
    });
    clock.advance(60_000);
    const check = oweOne('reconcile:task:2026-11-30', LinearEventKind.Reconcile, {
      detail: { transition: 'landed' },
    });
    const read = { current: 'In Progress', statuses: TEAM_STATUSES };
    book[KEY] = [
      [
        // A check writes no comment, and adds a label only once it knows the ones the issue has.
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: check, body: BODY, status: read },
        },
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: check, nothingToReport: true, status: read },
        },
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: check, nothingToReport: true, status: { ...read, labels: ['Bug'] } },
        },
        {
          do: 'tool',
          toolName: `${PREFIX}save_issue`,
          input: { id: ISSUE, state: 'In Review', addLabels: ['Ready for Release'] },
          result: '{}',
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect
      .poll(() => reconciled, { timeout: 10_000 })
      .toEqual([
        {
          projectId: project.id,
          taskId: task.id,
          set: { state: 'In Review', label: 'Ready for Release' },
        },
      ]);
    const row = rows().find((r) => r.id === check);
    expect(row?.state).toBe(LinearPostState.Recorded);
    expect(row?.statusSet).toBe('In Review');
    expect(row?.commentIds).toEqual([]);
    const results = adapter.observations.filter((o) => o.kind === 'mcp_result');
    expect(results.map((o) => o.detail['isError'])).toEqual([true, true, false]);
  });

  it('ends a run that owes a start and a landing at the review status, from the one status read both carry', async () => {
    const started = oweOne();
    const landed = oweOne('landed:bat-1', LinearEventKind.Landed, {
      detail: { baseBranch: 'build', commit: 'a'.repeat(40), localCopy: true },
    });
    const write = (state: string): FakeStep[] => [
      {
        do: 'tool',
        toolName: `${PREFIX}save_comment`,
        input: { issueId: ISSUE, body: '$comment.body' },
        result: JSON.stringify({ id: 'comment-1' }),
      },
      {
        do: 'tool',
        toolName: `${PREFIX}save_issue`,
        input: { id: ISSUE, state },
        result: '{}',
      },
    ];
    book[KEY] = [
      [
        // The agent read the issue once, before either write: both updates say Backlog.
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: started, body: BODY, status: STATUS },
        },
        ...write('In Progress'),
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: landed, body: BODY, status: STATUS },
        },
        ...write('In Review'),
        // The run's earlier pick is behind the issue now: setting it again would move the issue backwards.
        { do: 'tool', toolName: `${PREFIX}save_issue`, input: { id: ISSUE, state: 'In Progress' } },
        { do: 'say', text: `${started}: comment-1\n${landed}: comment-1` },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    const set = () => Object.fromEntries(rows().map((r) => [r.event, r.statusSet]));
    await expect
      .poll(set, { timeout: 10_000 })
      .toEqual({ run_started: 'In Progress', landed: 'In Review' });
    expect(rows().map((r) => r.state)).toEqual([
      LinearPostState.Recorded,
      LinearPostState.Recorded,
    ]);
    const denied = adapter.observations.filter((o) => o.kind === 'denied_by_guard');
    expect(denied).toHaveLength(1);
    expect(String(denied[0]?.detail['reason'])).toContain('not a status 10db picked');
  });

  it('keeps a row whose session ended without recording pending, says why, and runs it again at its backoff', async () => {
    const id = oweOne();
    book[KEY] = [
      [
        // The session reached Linear, so its failure to record spends a try, but only once it was asked again.
        READ_ISSUE,
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        { do: 'turn_complete' },
        ...ASKED_AGAIN,
        { do: 'turn_complete' },
      ],
      [READ_ISSUE, { do: 'crash', message: 'the model stream disconnected' }],
      recordingScript(id),
    ];
    const first = clock.now().getTime() + 30_000;
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.tries;
        },
        { timeout: 10_000 },
      )
      .toBe(1);
    expect(rows()[0]).toMatchObject({
      state: LinearPostState.Pending,
      lastError: '10db wrote the comment, but the agent stopped before sending it to Linear',
      dueAt: new Date(first + 5 * 60_000).toISOString(),
    });
    // A new daemon: its reporter arms the pending row from the store. A session that dies says what it said.
    await reporter.stop();
    reporter = makeReporter();
    reporter.start();
    clock.advance(5 * 60_000);
    await expect.poll(() => rows()[0]?.tries, { timeout: 10_000 }).toBe(2);
    expect(rows()[0]?.lastError).toBe('the session ended in error: the model stream disconnected');
    await expect
      .poll(
        () => {
          clock.advance(60_000);
          return rows()[0]?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
  });

  it('asks a session that stopped short of the comment once more, and records it with no try spent', async () => {
    const id = oweOne();
    const report: FakeStep = {
      do: 'mcp',
      tool: 'report_linear_post',
      args: { postId: id, body: BODY, status: STATUS },
    };
    // One session: it stops after 10db handed it the comment, and sends it when asked.
    book[KEY] = [
      [
        READ_ISSUE,
        report,
        { do: 'turn_complete' },
        ...ASKED_AGAIN,
        report,
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: '$comment.body' },
          result: JSON.stringify({ id: 'comment-1' }),
        },
        { do: 'say', text: `${id}: comment-1` },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.commentIds;
        },
        { timeout: 10_000 },
      )
      .toEqual(['comment-1']);
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Recorded, tries: 0 });
    expect(adapter.shapeSessions).toHaveLength(1);
  });

  it('keeps the run when the second ask needs a fresh session, its credentials being about to expire', async () => {
    const id = oweOne();
    credentialsExpireAt = new Date(clock.now().getTime() + 60_000).toISOString();
    // The finished turn's session stays up until the engine closes it for the next message.
    book[KEY] = [[READ_ISSUE, { do: 'turn_complete' }, { do: 'hang' }]];
    // The fresh session is scripted by its own first message, the second ask.
    book['Chat: These updates are still owed:'] = [recordingScript(id)];
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.commentIds;
        },
        { timeout: 10_000 },
      )
      .toEqual(['comment-1']);
    expect(rows()[0]?.tries).toBe(0);
    expect(adapter.shapeSessions).toHaveLength(2);
  });

  it('holds the rows of a run that reached no Linear, names the account on the card, and posts them once woken', async () => {
    const id = oweOne();
    book[KEY] = [[{ do: 'turn_complete' }], recordingScript(id)];
    const first = clock.now().getTime() + 30_000;
    clock.advance(30_000);
    await expect
      .poll(() => rows()[0]?.lastError ?? null, { timeout: 10_000 })
      .toContain("Claude plan isn't signed in to Linear");
    // A hold spends no try and is due again at the hold's retry.
    expect(rows()[0]).toMatchObject({
      state: LinearPostState.Pending,
      tries: 0,
      dueAt: new Date(first + HOLD_RETRY_MS).toISOString(),
    });
    const card = () => findOpenByFoldKey(store.db, project.id, linearReporterFoldKey(project.id));
    expect(card()?.body).toContain("Claude plan isn't signed in to Linear");
    expect(card()?.body).toContain('Settings › MCP Servers');
    // A sign-in, a move or Linear switched on wakes the project: the held row goes out without waiting the
    // hold out. Only zero-delay timers fire here (the settle's retire, the woken arm), never the hold's retry.
    reporter.wake(project.id);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
    expect(card()).toBeUndefined();
  });

  it('reports a keyed project through its key, with no sign-in of its account and no key in any log or row', async () => {
    const other = seedAccount(store, { kind: 'claude_subscription', label: 'Second plan' });
    const secret = 'lin_api_SECRETKEY';
    linearHeaders = { Authorization: `Bearer ${secret}` };
    // Whatever the account's own check says, and though another account could stand in, the project's key is its
    // whole Linear connection.
    signInRows = () => [
      {
        accountId: project.accountId,
        accountLabel: 'Claude plan',
        via: LinearVia.None,
        signedIn: false,
        note: null,
        unchecked: false,
        serverKey: null,
        keyed: true,
      },
      {
        accountId: other.id,
        accountLabel: 'Second plan',
        via: LinearVia.Connector,
        signedIn: true,
        note: null,
        unchecked: false,
        serverKey: null,
      },
    ];
    const id = oweOne();
    book[KEY] = [
      [
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(written).toHaveLength(1);
    expect(new Set(launchedOn)).toEqual(new Set([project.accountId]));
    expect(reporter.settings(project.id).through).toBeNull();
    const everything = JSON.stringify([
      logs.lines(),
      listLinearPosts(store.db, task.id),
      lastItems(store.db, reporterConversations(state).reporterOf(task.id, project.id), 200),
    ]);
    expect(everything).not.toContain(secret);
  });

  it('holds only a keyed project’s updates when its key is refused, names the key, and leaves its account alone', async () => {
    const beta = seedProject(store, { name: 'beta' });
    const betaTask = store.write((ctx) =>
      insertTask(ctx, beta.id, {
        title: 'Add filters',
        acceptanceCriteria: ['filters work'],
        areas: ['api'],
        external: {
          kind: ExternalKind.Linear,
          id: 'AMP-2',
          issueId: 'issue-uuid-2',
          url: 'https://linear.app/ampsio/issue/AMP-2',
        },
      }),
    ).value;
    store.write((ctx) => {
      setAppSetting(ctx, `linear-reporter.${beta.id}`, { on: true, note: '' });
    });
    const row = {
      accountId: project.accountId,
      accountLabel: 'Claude plan',
      via: LinearVia.Server,
      signedIn: null,
      note: null,
      unchecked: false,
      serverKey: null,
    } satisfies LinearSignInRow;
    signInRows = (projectId) => [projectId === project.id ? { ...row, keyed: true } : row];
    refusedKeyOf = project.id;
    const mine = oweOne();
    const theirs = oweOne('run_started:2:0', LinearEventKind.RunStarted, { of: betaTask });
    const betaRows = () => listLinearPosts(store.db, betaTask.id);
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: theirs, body: BODY, status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect
      .poll(() => rows()[0]?.lastError ?? null, { timeout: 10_000 })
      .toContain("This project's Linear key was refused by Linear");
    expect(rows()[0]).toMatchObject({ id: mine, state: LinearPostState.Pending, tries: 0 });
    expect(rows()[0]?.lastError).toContain('Settings › This Project › Linear');
    expect(rows()[0]?.lastError).not.toContain("isn't signed in");
    // The other project on the same account is not held, and the account is not taken as signed out.
    await expect
      .poll(() => betaRows()[0]?.state, { timeout: 10_000 })
      .toBe(LinearPostState.Recorded);
  });

  it('never sends a key the project replaced while its session was starting', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    signInRows = () => [
      {
        accountId: project.accountId,
        accountLabel: 'Claude plan',
        via: LinearVia.Server,
        signedIn: true,
        note: null,
        unchecked: false,
        serverKey: null,
        keyed: true,
      },
    ];
    keyCurrent = () => false;
    oweOne();
    clock.advance(30_000);
    await expect
      .poll(() => rows()[0]?.lastError ?? null, { timeout: 10_000 })
      .toContain('Linear key changed while the session started');
    expect(written).toEqual([]);
    expect(adapter.shapeSessions).toHaveLength(0);
  });

  it('reports through another account signed in to Linear when the project’s own has none, and says which', async () => {
    const other = seedAccount(store, { kind: 'claude_subscription', label: 'Second plan' });
    const own = signInRows();
    const otherRow: LinearSignInRowDto = {
      accountId: other.id,
      accountLabel: 'Second plan',
      via: LinearVia.Connector,
      signedIn: true,
      note: null,
      unchecked: false,
      serverKey: null,
    };
    signInRows = () => [...own.map((row) => ({ ...row, via: LinearVia.None })), otherRow];
    const id = oweOne();
    book[KEY] = [recordingScript(id)];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    // The launch is read for the model's name and again for the session: every read is the stand-in's.
    expect(new Set(launchedOn)).toEqual(new Set([other.id]));
    // Its session is the stand-in's own: that account's usage, and its Linear answers, not the project's.
    const ran = rows()[0]?.sessionId ?? null;
    expect(ran === null ? null : getSession(store.db, ran).accountId).toBe(other.id);
    expect(rows()[0]?.tries).toBe(0);
    expect(reporter.settings(project.id).through).toBe(
      "Updates go out through Second plan: Claude plan isn't signed in to Linear.",
    );
    // The own account's check now shows a server whose sign-in was not read, so the next run goes out on it and
    // finds no sign-in itself. Its row goes out through the stand-in at once: only zero-delay timers fire here,
    // never the hold's retry.
    signInRows = () => [...own, otherRow];
    launchedOn = [];
    const second = oweOne('run_started:2:0');
    book[KEY].push([{ do: 'turn_complete' }], recordingScript(second));
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows().find((r) => r.id === second)?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
    expect(launchedOn[0]).toBe(project.accountId);
    expect(launchedOn.at(-1)).toBe(other.id);
    expect(rows().find((r) => r.id === second)?.tries).toBe(0);
  });

  it('holds a project whose Linear connector is off, and still reports another on the same account', async () => {
    const own = signInRows();
    signInRows = (projectId) =>
      own.map((row) =>
        projectId === project.id
          ? { ...row, via: LinearVia.None, connectorOff: true }
          : { ...row, via: LinearVia.Connector },
      );
    oweOne();
    clock.advance(30_000);
    await expect
      .poll(() => rows()[0]?.lastError ?? null, { timeout: 10_000 })
      .toContain('connector is off for this project');
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Pending, tries: 0 });
    expect(adapter.shapeSessions).toHaveLength(0);

    const beta = seedProject(store, { name: 'beta', repoPath: join(repo.path, 'beta') });
    const betaTask = store.write((ctx) =>
      insertTask(ctx, beta.id, {
        title: 'Add filters',
        acceptanceCriteria: ['filters work'],
        areas: ['api'],
        external: {
          kind: ExternalKind.Linear,
          id: 'AMP-1',
          issueId: ISSUE,
          url: 'https://linear.app/ampsio/issue/AMP-1',
        },
      }),
    ).value;
    const second = oweOne('run_started:1:0', LinearEventKind.RunStarted, { of: betaTask });
    book[KEY] = [recordingScript(second)];
    clock.advance(30_000);
    await expect
      .poll(() => listLinearPosts(store.db, betaTask.id)[0]?.state, { timeout: 10_000 })
      .toBe(LinearPostState.Recorded);
  });

  it('withholds an update with nothing to report without a session, a hold or a card', async () => {
    oweOne('pr_opened:1', LinearEventKind.PrOpened, { detail: { prUrl: null } });
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Withheld);
    expect(rows()[0]).toMatchObject({
      withheldPattern: 'nothing to report',
      tries: 0,
      lastError: null,
    });
    expect(rows()[0]?.dismissedAt).not.toBeNull();
    expect(adapter.shapeSessions).toHaveLength(0);
    expect(
      findOpenByFoldKey(store.db, project.id, linearReporterFoldKey(project.id)),
    ).toBeUndefined();
  });

  it('spends a try on a run that made no Linear call after Linear answered in the conversation, and posts next time', async () => {
    book[`Chat: ${SNAPSHOT_STARTER}`] = [
      [
        { do: 'tool', toolName: `${PREFIX}get_issue`, input: { id: ISSUE }, result: '{}' },
        { do: 'say', text: `${SNAPSHOT_FIRST_LINE}\nAMP-1: Add search.` },
        { do: 'turn_complete' },
      ],
    ];
    await expect(reporter.snapshot(task.id)).resolves.toMatchObject({ kind: 'read' });
    const id = oweOne();
    // The posting turn right after the snapshot ends without a call, as the one on 2026-11-25 did.
    book[KEY] = [
      [{ do: 'turn_complete' }, ...ASKED_AGAIN, { do: 'turn_complete' }],
      recordingScript(id),
    ];
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.tries;
        },
        { timeout: 10_000 },
      )
      .toBe(1);
    expect(rows()[0]?.state).toBe(LinearPostState.Pending);
    expect(rows()[0]?.lastError).toContain('without calling Linear');
    expect(rows()[0]?.lastError).not.toContain("isn't signed in");
    // The account is not taken as signed out: the retry gets a session, and its write and report tools.
    clock.advance(5 * 60_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows()[0]?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
  });

  it('does not take the account as signed out when a run that made no Linear call left nothing to hold', async () => {
    const first = oweOne();
    // The run records its row without a call the guard counts as Linear's, so nothing is left to hold.
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: first, nothingToReport: true, status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    // A later update still gets a session of its own, instead of being held for a sign-in nobody lacks.
    const second = oweOne('run_started:2:0');
    book[KEY].push(recordingScript(second));
    clock.advance(30_000);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return rows().find((r) => r.id === second)?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
  });

  it('fails the rows of a run whose session cannot be made, and does not run again before the backoff', async () => {
    oweOne();
    launchError = new Error('no model to run');
    const first = clock.now().getTime() + 30_000;
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.tries, { timeout: 10_000 }).toBe(1);
    expect(rows()[0]).toMatchObject({
      state: LinearPostState.Pending,
      lastError: 'no model to run',
      dueAt: new Date(first + 5 * 60_000).toISOString(),
    });
    // The settle's retire and re-arm run on the clock; the row is not due, so nothing starts again.
    clock.advance(0);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(rows()[0]?.tries).toBe(1);
  });

  it('records a comment before Linear gets it, so a run that dies after the write never posts it twice', async () => {
    const id = oweOne();
    // The write goes out and the run ends without naming the comment's id.
    book[KEY] = [recordingScript(id, 'Done.')];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(rows()[0]?.commentIds).toEqual([]);
    // Nothing is owed any more: a new daemon arms no run for it.
    await reporter.stop();
    reporter = makeReporter();
    reporter.start();
    clock.advance(60 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(1);
  });

  it('keeps the reason an agent gives for a failed write, and never writes that comment again', async () => {
    const id = oweOne();
    // The agent can't tell a refusal from a write Linear took but did not answer, so its word reopens nothing.
    book[KEY] = [recordingScript(id, `${id}: failed: Issue not found`), recordingScript(id)];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.lastError, { timeout: 10_000 }).toBe('Issue not found');
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Recorded, tries: 0, commentIds: [] });
    clock.advance(60 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(1);
  });

  it('withholds a body that carries a key, and refuses one that says nothing, with no write', async () => {
    const id = oweOne();
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'placeholder', status: STATUS },
        },
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The key is sk-ant-abcdefghijklmnopqrstuvwx', status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Withheld);
    // 10db named the pattern itself, and the too-short body was refused with its reason.
    expect(rows()[0]?.withheldPattern).toBe('anthropic_key');
    const answers = adapter.observations.filter((o) => o.kind === 'mcp_result');
    expect(answers[0]?.detail).toMatchObject({ isError: true });
    expect(JSON.stringify(answers[0]?.detail)).toContain('write what the update says');
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(0);
  });

  it('writes the comment itself when the account has a Linear sign-in 10db can use, and the agent writes nothing', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    const id = oweOne();
    book[KEY] = [
      [
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        // The agent's own write is refused: 10db has made it.
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: BODY },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    await expect.poll(() => rows()[0]?.commentIds, { timeout: 10_000 }).toEqual(['direct-1']);
    expect(written).toHaveLength(1);
    expect(written[0]?.issueId).toBe(ISSUE);
    expect(written[0]?.body).toContain(BODY);
    expect(written[0]?.body).toContain('10db · run_started · attempt 1');
    expect(written[0]?.body).not.toContain(id);
    expect(adapter.observations.filter((o) => o.kind === 'denied_by_guard')).toHaveLength(1);
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(0);
  });

  /** A kept picture of the task's home page, its file written as the pictures service writes one. */
  const keepPicture = (kind: ScreenKind, content: string): void => {
    const storedPath = join(repo.path, `${kind}.png`);
    writeFileSync(storedPath, content);
    store.write((ctx) =>
      insertTaskScreen(ctx, {
        taskId: task.id,
        turnId: null,
        kind,
        route: '/',
        viewport: { width: 1440, height: 900 },
        theme: 'default',
        sha256: createHash('sha256').update(content).digest('hex'),
        size: content.length,
        width: 1440,
        height: 900,
        storedPath,
        keptSha: null,
      }),
    );
  };

  /** Hands 10db a body for the one owed row and lets its own write finish. */
  const endedComment = async (id: LinearPostId): Promise<string> => {
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The run ended and its change landed.', status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    return written[0]?.body ?? '';
  };

  /** What Linear answers an upload request with, as its `prepare_file_upload` does. */
  const signedFor = (filename: string): string =>
    JSON.stringify({
      uploadRequest: { url: SIGNED_UPLOAD, headers: { 'Content-Type': 'image/png' } },
      assetUrl: `https://uploads.linear.app/${filename}`,
    });

  /**
   * The run of an account whose Linear sign-in only its agent holds: for each picture 10db names, the agent asks
   * Linear for the upload address and goes back to 10db, which sends the file; then it writes the comment 10db
   * built. Answers that comment's body.
   */
  const endedCommentThroughAgent = async (id: LinearPostId): Promise<string> => {
    const ask = (filename: string, size: number): FakeStep[] => [
      {
        do: 'tool',
        toolName: `${PREFIX}prepare_file_upload`,
        input: { filename, contentType: 'image/png', size },
        result: signedFor(filename),
      },
      { do: 'mcp', tool: 'report_linear_post', args: { postId: id } },
    ];
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The run ended and its change landed.', status: STATUS },
        },
        // A file 10db did not name is never signed for.
        {
          do: 'tool',
          toolName: `${PREFIX}prepare_file_upload`,
          input: { filename: 'notes.txt', contentType: 'text/plain', size: 9 },
        },
        ...ask('1-home-before.png', 'before-bytes'.length),
        ...ask('1-home-after.png', 'after-bytes'.length),
        {
          do: 'tool',
          toolName: `${PREFIX}save_comment`,
          input: { issueId: ISSUE, body: '$comment.body' },
          result: JSON.stringify({ id: 'comment-1' }),
        },
        { do: 'say', text: `${id}: comment-1` },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(adapter.observations.filter((o) => o.kind === 'denied_by_guard')).toHaveLength(1);
    const answers = adapter.observations.filter((o) => o.kind === 'mcp_result');
    // 10db names one file at a time: the next only once the last was sent.
    expect(String(answers[0]?.detail['text'])).toContain('1-home-before.png');
    expect(String(answers[0]?.detail['text'])).not.toContain('1-home-after.png');
    // The agent has no file: it is told 10db sends the bytes, or it gives up on the upload.
    expect(String(answers[0]?.detail['text'])).toContain('You have no file to provide');
    return String(answers.at(-1)?.detail['text']);
  };

  it.each([
    ['through a sign-in 10db holds', true],
    ['through a sign-in only its agent holds, which asks Linear for each address', false],
  ])(
    'puts a finished task’s before and after pictures in its ended comment, sent by 10db %s, and names no pull request',
    async (_how, held) => {
      if (held) linearHeaders = { Authorization: 'Bearer lin_api_x' };
      keepPicture(ScreenKind.Before, 'before-bytes');
      keepPicture(ScreenKind.After, 'after-bytes');
      const id = oweOne('ended:1:0', LinearEventKind.Ended);
      const body = held ? await endedComment(id) : await endedCommentThroughAgent(id);
      if (held) {
        expect(prepared.map((p) => p.filename)).toEqual(['1-home-before.png', '1-home-after.png']);
        expect(prepared.map((p) => p.size)).toEqual(['before-bytes'.length, 'after-bytes'.length]);
      }
      expect(sent).toEqual([
        { url: SIGNED_UPLOAD, method: 'PUT' },
        { url: SIGNED_UPLOAD, method: 'PUT' },
      ]);
      expect(body).toContain('![1-home-before.png](https://uploads.linear.app/1-home-before.png)');
      expect(body).toContain('![1-home-after.png](https://uploads.linear.app/1-home-after.png)');
      expect(body).not.toMatch(/pull request/i);
      expect(rows()[0]?.attachmentUrl).toBe('https://uploads.linear.app/1-home-before.png');
    },
  );

  /** Hands 10db a body for a landing's row and lets its own write finish; answers the comment written for it. */
  const landingComment = async (id: LinearPostId): Promise<string> => {
    const before = written.length;
    // A script per session, in order: the earlier ones stay where the adapter counted them.
    book[KEY] = [
      ...(book[KEY] ?? []),
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The change landed on build.', status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    // The settle of the run before re-arms the task on the clock, so the clock is nudged while it is awaited.
    await expect
      .poll(
        () => {
          clock.advance(0);
          return written.length;
        },
        { timeout: 10_000 },
      )
      .toBe(before + 1);
    return written[before]?.body ?? '';
  };

  const landed = (key = 'landed:bat-1'): LinearPostId =>
    oweOne(key, LinearEventKind.Landed, {
      detail: { baseBranch: 'build', commit: 'a'.repeat(40), localCopy: true },
    });

  it('carries the after picture of a local copy in its landing comment, though its ended comment showed the before', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    keepPicture(ScreenKind.Before, 'before-bytes');
    await endedComment(oweOne('ended:1:0', LinearEventKind.Ended));
    expect(written[0]?.body).toContain('![1-home-before.png]');
    // The change lands, and its after is taken once it has.
    keepPicture(ScreenKind.After, 'after-bytes');
    const body = await landingComment(landed());
    expect(body).toContain('![1-home-after.png](https://uploads.linear.app/1-home-after.png)');
    expect(body).not.toMatch(/pull request/i);
  });

  it('says why a landing comment has no after picture, with or without a before to show', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    outlook = () => ({
      kind: 'none',
      cause: OutlookCause.NamesNoPage,
      why: 'The task names no page to take a picture of',
    });
    const bare = await landingComment(landed());
    expect(bare).toContain(
      'No before and after pictures were taken. The task names no page to take a picture of.',
    );
    keepPicture(ScreenKind.Before, 'before-bytes');
    outlook = () => ({
      kind: 'skipped',
      cause: OutlookCause.CaptureFailed,
      reason: 'The dev login command failed (exit 1)',
    });
    const half = await landingComment(landed('landed:bat-2'));
    expect(half).toContain('![1-home-before.png]');
    expect(half).toContain('No after picture was taken. The dev login command failed (exit 1).');
  });

  it('says once, with the reason, that a finished task has no pictures, and never names a pull request', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    outlook = () => ({
      kind: 'skipped',
      cause: OutlookCause.CaptureFailed,
      reason: 'The dev login command failed (exit 1)',
    });
    const body = await endedComment(oweOne('ended:1:0', LinearEventKind.Ended));
    expect(body).toContain(
      'No before and after pictures were taken. The dev login command failed (exit 1).',
    );
    expect(body.match(/dev login command failed/g)).toHaveLength(1);
    expect(body).not.toMatch(/pull request/i);
    expect(prepared).toEqual([]);
  });

  it('waits for a capture still running when the update comes due, and the comment carries the picture it kept', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    // The capture ends after the row first came due: its answer is "wait" once, and its after is kept as it ends.
    // It has its before: a lone after with no replayed story is not posted.
    keepPicture(ScreenKind.Before, 'before-bytes');
    outlook = () => {
      if (outlookCalls > 1) return { kind: 'none', cause: OutlookCause.AfterRecorded };
      keepPicture(ScreenKind.After, 'after-bytes');
      return { kind: 'wait', cause: OutlookCause.CaptureQueued };
    };
    const id = oweOne('ended:1:0', LinearEventKind.Ended);
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The run ended and its change landed.', status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => outlookCalls, { timeout: 10_000 }).toBeGreaterThan(0);
    // Nothing was written, and no try was spent.
    expect(written).toEqual([]);
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Pending, tries: 0 });
    clock.advance(PICTURES_POLL_MS);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(written[0]?.body).toContain('![1-home-after.png]');
    expect(written[0]?.body).not.toContain('still being taken');
  });

  it('stops waiting for the pictures after a bound and says they were still being taken', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    outlook = () => ({ kind: 'wait', cause: OutlookCause.CaptureQueued });
    const id = oweOne('ended:1:0', LinearEventKind.Ended);
    book[KEY] = [
      [
        {
          do: 'mcp',
          tool: 'report_linear_post',
          args: { postId: id, body: 'The run ended and its change landed.', status: STATUS },
        },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => outlookCalls, { timeout: 10_000 }).toBeGreaterThan(0);
    clock.advance(PICTURES_WAIT_MS);
    await expect.poll(() => rows()[0]?.state, { timeout: 10_000 }).toBe(LinearPostState.Recorded);
    expect(written[0]?.body).toContain('still being taken');
  });

  it('owes an update again when its own write is refused, and does not hold it for a sign-in', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    writeError = { message: 'Issue not found', refused: true };
    const id = oweOne();
    book[KEY] = [
      [
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.tries, { timeout: 10_000 }).toBe(1);
    expect(rows()[0]).toMatchObject({
      state: LinearPostState.Pending,
      lastError: 'Issue not found',
    });
  });

  it.each([
    ['10db’s own write is turned away for its sign-in', 'direct'],
    ['the agent says Linear answered that it is not signed in', 'agent'],
  ] as const)('holds an update without spending a try when %s', async (_name, how) => {
    const id = oweOne();
    if (how === 'direct') {
      linearHeaders = { Authorization: 'Bearer lin_api_x' };
      writeError = { message: 'HTTP 401', refused: true, signedOut: true };
      book[KEY] = [
        [
          {
            do: 'mcp',
            tool: 'report_linear_post',
            args: { postId: id, body: BODY, status: STATUS },
          },
          { do: 'turn_complete' },
        ],
      ];
    } else {
      book[KEY] = [
        [
          // The call reaches Linear, which answers that the session must sign in.
          { do: 'tool', toolName: `${PREFIX}get_issue`, input: { id: ISSUE }, result: '{}' },
          { do: 'say', text: 'Linear asked me to sign in.\n\nLinear: not signed in' },
          { do: 'turn_complete' },
        ],
      ];
    }
    clock.advance(30_000);
    await expect
      .poll(() => rows()[0]?.lastError ?? null, { timeout: 10_000 })
      .toContain("isn't signed in to Linear");
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Pending, tries: 0 });
  });

  it('retries a failed update from the card, and keeps a run’s verdict owed until it is dismissed', async () => {
    const started = oweOne();
    const verdict = oweOne('verdict:1:0', LinearEventKind.Verdict);
    const row = (id: LinearPostId) => rows().find((r) => r.id === id);
    // Every run fails to start; each settle backs both rows off, and an hour covers every backoff before the cap.
    launchError = new Error('no model to run');
    await expect
      .poll(
        () => {
          clock.advance(60 * 60_000);
          return row(started)?.state;
        },
        { timeout: 20_000 },
      )
      .toBe(LinearPostState.Failed);
    expect(row(verdict)).toMatchObject({ state: LinearPostState.Pending, tries: 5 });
    const card = () => findOpenByFoldKey(store.db, project.id, linearReporterFoldKey(project.id));
    const answer = (choice: ReporterChoice): void => {
      const open = card();
      if (open === undefined) throw new Error('the card is not open');
      inbox.answer(open.id, { choice });
    };
    // Updates that are not going through are 10db's to retry, so the card is a status, and it offers its
    // answers once it has stood for its deadline.
    expect(card()?.options).toEqual([]);
    const statuses = createStatusSweep({ state, clock, logger: silentLogger });
    statuses.start();
    clock.advance(STATUS_ESCALATES_AFTER_MS + 60_000);
    statuses.stop();
    expect(card()?.options.map((o) => o.label)).toEqual([
      ReporterChoice.Retry,
      ReporterChoice.Dismiss,
    ]);
    // Retry: the failed row is owed again with no try spent, and both rows are due now.
    launchError = null;
    book[KEY] = [recordingScript(started)];
    answer(ReporterChoice.Retry);
    const now = clock.now().toISOString();
    expect(row(started)).toMatchObject({ state: LinearPostState.Pending, tries: 0, dueAt: now });
    expect(row(verdict)?.dueAt).toBe(now);
    await expect
      .poll(
        () => {
          clock.advance(0);
          return row(started)?.state;
        },
        { timeout: 10_000 },
      )
      .toBe(LinearPostState.Recorded);
    // The run wrote no verdict: it fails again and is still owed.
    await expect.poll(() => row(verdict)?.tries, { timeout: 10_000 }).toBe(6);
    expect(row(verdict)?.state).toBe(LinearPostState.Pending);
    // Dismiss is the only end of a run's last update short of posting it.
    await expect.poll(() => card()?.id, { timeout: 10_000 }).toBeDefined();
    answer(ReporterChoice.Dismiss);
    expect(row(verdict)?.state).toBe(LinearPostState.Failed);
    expect(row(verdict)?.dismissedAt).not.toBeNull();
  });

  it('gives a new update the report delay even when an older row of the task is on a long backoff', () => {
    // AMP-134 got four comments in one second, 47 minutes late: new rows waited behind an older one's backoff.
    oweOne('run_started:old:0', LinearEventKind.RunStarted, { dueInMs: 2 * 60 * 60_000 });
    const ws = store.write((ctx) =>
      insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    ).value;
    const unsubscribe = subscribeLinearEvents(bus, {
      state,
      clock,
      reporter: {
        poke: (id) => {
          reporter.poke(id);
        },
        wake: (id) => {
          reporter.wake(id);
        },
      },
      log: silentLogger,
    });
    bus.publish([
      {
        seq: 1,
        type: EventType.WorkstreamChanged,
        entityType: 'workstream',
        entityId: ws.id,
        data: { from: 'QUEUED', to: 'STARTING', reason: null },
        at: clock.now().toISOString(),
      },
    ]);
    unsubscribe();
    const made = rows().find((r) => r.detail['workstreamId'] === ws.id);
    expect(made?.dueAt).toBe(new Date(clock.now().getTime() + REPORT_DELAY_MS).toISOString());
  });

  it('never writes a comment again when Linear may have taken it but did not answer', async () => {
    linearHeaders = { Authorization: 'Bearer lin_api_x' };
    writeError = { message: 'Request timed out', refused: false };
    const id = oweOne();
    book[KEY] = [
      [
        { do: 'mcp', tool: 'report_linear_post', args: { postId: id, body: BODY, status: STATUS } },
        { do: 'turn_complete' },
      ],
    ];
    clock.advance(30_000);
    await expect.poll(() => rows()[0]?.lastError, { timeout: 10_000 }).toContain('timed out');
    expect(rows()[0]).toMatchObject({ state: LinearPostState.Recorded, tries: 0, commentIds: [] });
    clock.advance(60 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(written).toHaveLength(1);
    expect(rows()[0]?.state).toBe(LinearPostState.Recorded);
  });

  it('reads the linked issue for a lane without writing, and says why when it cannot', async () => {
    book[`Chat: ${SNAPSHOT_STARTER}`] = [
      [
        { do: 'tool', toolName: `${PREFIX}get_issue`, input: { id: ISSUE }, result: '{}' },
        // A write is refused by the read-only guard.
        { do: 'tool', toolName: `${PREFIX}save_comment`, input: { issueId: ISSUE, body: 'x' } },
        {
          do: 'say',
          text: `${SNAPSHOT_FIRST_LINE}\nAMP-1: Add search. Blocked by AMP-2 (Backlog).`,
        },
        { do: 'turn_complete' },
      ],
      [{ do: 'turn_complete' }],
    ];
    await expect(reporter.snapshot(task.id)).resolves.toEqual({
      kind: 'read',
      text: 'AMP-1: Add search. Blocked by AMP-2 (Backlog).',
    });
    expect(adapter.observations.filter((o) => o.kind === 'tool_allowed')).toHaveLength(1);
    expect(adapter.observations.filter((o) => o.kind === 'denied_by_guard')).toHaveLength(1);
    // A run that answers nothing is a missing snapshot, never a lane that waits.
    // The first run's conversation retires on the clock; the second snapshot waits for it.
    const second = reporter.snapshot(task.id);
    clock.advance(0);
    await expect(second).resolves.toEqual({
      kind: 'missing',
      reason: 'the session answered with nothing',
    });
  });

  it('links a new task to the issue its match run finds, and never to one another live task holds', async () => {
    const answer = (key: string, issueId: string) =>
      `${MATCH_FIRST_LINE}\n${JSON.stringify({ id: key, issueId, url: `https://linear.app/ampsio/issue/${key}`, confident: true })}`;
    const run = (key: string, issueId: string): FakeStep[] => [
      {
        do: 'tool',
        toolName: `${PREFIX}list_issues`,
        input: { query: 'search' },
        result: JSON.stringify({ issues: [{ id: issueId, identifier: key, title: 'Search' }] }),
      },
      { do: 'say', text: answer(key, issueId) },
      { do: 'turn_complete' },
    ];
    book[`Chat: ${MATCH_STARTER}`] = [run('AMP-56', 'iss-56'), run('AMP-1', ISSUE)];
    const fresh = () =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title: 'Search the docs',
          acceptanceCriteria: ['docs are searchable'],
          areas: ['api'],
        }),
      ).value;
    const first = fresh();
    await expect(reporter.match(first.id, null)).resolves.toMatchObject({
      kind: 'linked',
      link: { id: 'AMP-56', issueId: 'iss-56' },
    });
    expect(getTask(store.db, first.id).external).toMatchObject({ id: 'AMP-56' });
    // The beforeEach task holds AMP-1: the same confident answer for it links nothing.
    const second = fresh();
    const held = reporter.match(second.id, null);
    clock.advance(0);
    const refused = await held;
    expect(refused.kind === 'none' ? refused.reason : refused.link.id).toContain(
      'AMP-1 is already the task "Add search"',
    );
    expect(getTask(store.db, second.id).external ?? null).toBeNull();
  });

  it('records every update a run owes, however many come due together, from a script that names none', async () => {
    // A task's run raises a row per event; a script that wrote for a fixed count left the rest owed.
    book[KEY] = [
      [
        {
          do: 'each_owed',
          steps: [
            {
              do: 'mcp',
              tool: 'report_linear_post',
              args: { postId: '$post', body: BODY, status: STATUS },
            },
            {
              do: 'tool',
              // Whichever Linear server the account's agent has: the brief names its tools by full name.
              toolName: '$linear:save_comment',
              input: { issueId: ISSUE, body: '$comment.body' },
              result: JSON.stringify({ id: 'comment-1' }),
            },
            { do: 'say', text: '$post: comment-1' },
          ],
        },
        { do: 'turn_complete' },
      ],
    ];
    const kinds = [
      LinearEventKind.RunStarted,
      LinearEventKind.Waiting,
      LinearEventKind.Verdict,
      LinearEventKind.Verdict,
      LinearEventKind.Ended,
    ];
    kinds.forEach((kind, i) => oweOne(`${kind}:1:${String(i)}`, kind));
    clock.advance(30_000);
    await expect
      .poll(() => rows().map((r) => r.state), { timeout: 10_000 })
      .toEqual(kinds.map(() => LinearPostState.Recorded));
    expect(rows().map((r) => r.commentIds)).toEqual(kinds.map(() => ['comment-1']));
  });
});
