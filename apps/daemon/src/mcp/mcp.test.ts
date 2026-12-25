import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  acquireClaims,
  acquireLease,
  activeClaims,
  clearLease,
  createTestStore,
  endSession,
  getInboxItem,
  getPostedNotice,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  insertBatch,
  insertPlanSession,
  insertShapeAttachment,
  insertShapeFile,
  insertTaskAttachment,
  linkShapeAttachments,
  setShapeAttachmentApproved,
  insertInboxItem,
  insertKind,
  insertSession,
  insertTask,
  insertWorkstream,
  keepStoryRehearsal,
  insertBuilderMessage,
  listEventsAfter,
  listInbox,
  listTaskPageReports,
  listTasks,
  listTaskThread,
  moveTask,
  pageActivity,
  patchProject,
  patchTask,
  patchWorkstream,
  releaseClaim,
  recordSkip,
  releaseClaims,
  handoffForSession,
  seedProject,
  setRuleAsking,
  setTaskStatus,
  setWorkstreamNotice,
  transitionBatch,
  transitionWorkstream,
  type Json,
  type Store,
} from '@10db/db';
import {
  Answerer,
  AppUrl,
  AreaRole,
  ConflictError,
  currentStep,
  DecisionRule,
  EventType,
  fromAgent,
  HandoffCause,
  InboxState,
  MAX_FOLLOW_UPS,
  JudgeKind,
  mintId,
  PermissionChoice,
  Provider,
  QuestionCategory,
  RehearsalOutcome,
  SkipKind,
  SkipSource,
  StepRole,
  Urgency,
  TaskFiledBy,
  TaskId,
  TaskStatus,
  ToolAccess,
  WorkstreamState,
  type BatchId,
  type ProjectDto,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { offJudge } from '../../test/engine';
import { applyAssumptionAnswer, fileUnheldAnswers, unassumedQuestionOf } from '../assumptions';
import {
  createTempRepo,
  handoffArgs,
  isolatedGitEnv,
  seedWorkstream,
  waitFor,
} from '../../test/fixtures';
import type { Judge } from '../judge';
import { claimedChanges, handOverEdits, ownsFolderWork } from '../runner';
import type { DependencyChanges, MigrationsBase } from '../delivery';
import type { Pictures } from '../pictures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createGit } from '../git';
import { judgeToolUse, protectedPaths } from '../guard';
import { createActivityActions, createInboxService, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { createSkipRecorder, type AwayLane } from '../trust';
import { buildContextPack, compactionReinjection, LaneBrief } from '../briefing';
import { pathsOf } from './not-now-match';
import { readPair, takenFrom } from './claim-deadlock-pairs';
import { DEADLOCK_DETAIL, DEADLOCK_TITLE } from './claim-deadlock';
import { DEADLOCK_YIELD_AFTER_MS } from './claim-deadlock-rule';
import {
  ClaimWaits,
  createClaimDeadlockAnswers,
  createMcpHandler,
  dropPair,
  forgetEndedPairs,
  forgetEndedParks,
  forgetEndedYields,
  mintSessionToken,
  parkedClaims,
  parkOnClaim,
  queuingPairs,
  recordBreak,
  recordTaken,
  releaseAnsweredHolds,
  withdrawStaleClaimWaits,
} from './index';

const GUARDED = protectedPaths({
  dataDir: join(tmpdir(), 'mcp-test-data'),
  home: homedir(),
  loginConfigDir: null,
});

let repo: { path: string; cleanup(): void };
let close: () => void;
let base: Store;
let state: StateStore;
let inbox: InboxService;
let server: ReturnType<typeof serve>;
let url: string;
const git = createGit();
/** The branch each test's workstream was pinned to at its first session, as the runner records it. */
let workstreamBranch: string | null = 'main';
/** The signal every session's waits listen to; a test aborts it to end the session. */
let sessionAbort = new AbortController();
/** One session's own stop, beside `sessionAbort`; a test aborts it to end only that session. */
const sessionStops = new Map<string, AbortController>();
/** The sessions of lanes nobody watches, with the recorder their questions are kept by. */
const awaySessions = new Map<string, AwayLane>();
/** Why the runner says each live session's handoff was asked for; a session it does not hold has none. */
const handoffCauses = new Map<string, HandoffCause>();
/** How long one request_claim call waits before answering "still waiting"; a test shortens it. */
let claimWaitSliceMs = 60_000;
/** Waits for the story rehearsals of these reports, as pictures does; a test replaces it. */
let awaitRehearsals: Pictures['awaitRehearsals'];
/** The handler's claim waits, which the daemon also hands the scheduler. */
let claimWaits: ClaimWaits;
/** Ends the daemon's subscription that drops a finished task's pending yield. */
let stopForgetting: () => void;
/** What an answer to a flag card does; the daemon wires the same into its inbox. */
let answerDeadlock: ReturnType<typeof createClaimDeadlockAnswers>;
/** The workstreams the builder's answers cancelled, in order. */
let cancelled: WorkstreamId[] = [];
/** What bringing the base in before the migrations hazard answers; a test replaces it. */
let takeMigrationsBase: MigrationsBase['take'];
/** The workstreams the base was brought in for, in order. */
let migrationsBaseTaken: WorkstreamId[] = [];
/** What installing a lane's dependency change answers; a test replaces it. */
let installDependencies: DependencyChanges['install'];
/** The batches a dependency change was installed for, in order. */
let dependencyInstalls: BatchId[] = [];
/** The batches a lane asked to have its base merged into, in order. */
let baseMerges: BatchId[] = [];
/** The prerequisites the daemon was asked to start, in order. */
let startedPrerequisites: TaskId[] = [];
/** Holders the update drain has parked, as far as the claim waits are told. */
let parkedHolders = new Set<WorkstreamId>();
/** The clock a claim wait reads for a deadlock's age; a test moves it on. */
let nowMs = 0;
/** The title of the open work the fake judge says a proposal repeats; null answers that none does. */
let repeatsTitle: string | null = null;
/** The judge is switched off, as `TENDB_JUDGE=off` does: every decision keeps its rule. */
let judgeOff = false;
/** The judge is a boundary: it answers the candidate whose label's criterion is `repeatsTitle`. */
const judge: Judge = {
  ...offJudge,
  get off(): boolean {
    return judgeOff;
  },
  ready: () => Promise.resolve(!judgeOff),
  choose: (req) => {
    const hit = Object.entries(req.criteria ?? {}).find(([, title]) => title === repeatsTitle);
    return Promise.resolve({
      kind: 'answered',
      choice: hit?.[0] ?? 'none',
      confidence: 0.95,
      model: 'fake',
      latencyMs: 1,
      costUsd: null,
      callId: mintId('JudgeCall'),
    });
  },
};

interface LogEntry {
  readonly obj: object;
  readonly msg: string | undefined;
}
const logged: LogEntry[] = [];
const capturingLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: (obj, msg) => {
    logged.push({ obj, msg });
  },
  child: () => capturingLogger,
};

const ToolContent = z.array(z.object({ type: z.string(), text: z.string() }));
const JsonObject = z.record(z.string(), z.unknown());

beforeEach(async () => {
  logged.length = 0;
  sessionAbort = new AbortController();
  sessionStops.clear();
  claimWaitSliceMs = 60_000;
  awaitRehearsals = () => Promise.resolve(true);
  nowMs = 0;
  repeatsTitle = null;
  judgeOff = false;
  workstreamBranch = 'main';
  repo = createTempRepo();
  const test = createTestStore();
  close = test.close;
  base = test.store;
  const bus = createEventBus();
  state = createStateStore(test.store, bus);
  // The kinds a proposal names are the builder's: the ones seeded for the words risk tags used to be.
  state.write((ctx) => {
    for (const key of ['security', 'auth', 'migration', 'dependency'])
      insertKind(ctx, { key, label: key, toInbox: true });
  });
  cancelled = [];
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onFlagAnswer: (item, answer) => {
      answerDeadlock(item, answer);
    },
    // As the daemon wires it.
    onAssumptionAnswer: (ctx, item, answer) =>
      applyAssumptionAnswer(
        ctx,
        item,
        answer,
        () => undefined,
        (id) => {
          startedPrerequisites.push(id);
        },
      ),
  });
  answerDeadlock = createClaimDeadlockAnswers({
    state,
    // The runner's cancel ends the task and frees what it holds.
    cancel: (id) => {
      cancelled.push(id);
      state.write((ctx) => releaseClaims(ctx, id));
      return Promise.resolve();
    },
    get waits() {
      return claimWaits;
    },
    log: capturingLogger,
  });
  migrationsBaseTaken = [];
  takeMigrationsBase = () => Promise.resolve({ kind: 'ready' });
  dependencyInstalls = [];
  baseMerges = [];
  startedPrerequisites = [];
  installDependencies = () =>
    Promise.resolve({ kind: 'installed', changed: [], logPath: 'x.log', uncovered: [] });
  parkedHolders = new Set();
  claimWaits = new ClaimWaits({
    onWait: () => undefined,
    parked: (id) => parkedHolders.has(id),
  });
  stopForgetting = forgetEndedYields(bus, claimWaits);
  const handler = createMcpHandler({
    protectedPaths: GUARDED,
    state,
    inbox,
    git,
    log: capturingLogger,
    judge,
    waitObserverFor: () => undefined,
    askedToHandOff: () => undefined,
    awayFor: (id) => awaySessions.get(id),
    handoffCauseOf: (id) => handoffCauses.get(id) ?? null,
    sessionSignal: (id) => {
      const own = sessionStops.get(id);
      return own ? AbortSignal.any([sessionAbort.signal, own.signal]) : sessionAbort.signal;
    },
    claimWaits,
    handOverClaim: (handover) => handOverEdits({ state, git }, handover),
    ownsFolderWork: (id, claims) => ownsFolderWork({ state, git }, id, claims),
    claimPollMs: 5,
    now: () => nowMs,
    get claimWaitSliceMs() {
      return claimWaitSliceMs;
    },
    startPrerequisite: (id) => {
      startedPrerequisites.push(id);
    },
    // No browser here, so a story is never rehearsed; only the wait for one is a test's to drive.
    pictures: {
      shootNow: () => Promise.reject(new Error('no browser')),
      drawMockup: () => Promise.reject(new Error('no browser')),
      bytesOf: () => 0,
      rehearse: () => Promise.reject(new Error('no browser')),
      awaitRehearsals: (reportIds, waitMs) => awaitRehearsals(reportIds, waitMs),
      takeStoryNotes: () => [],
    },
    migrationsBase: {
      take: (id, signal) => {
        migrationsBaseTaken.push(id);
        return takeMigrationsBase(id, signal);
      },
    },
    dependencyChanges: {
      install: (batchId, signal) => {
        dependencyInstalls.push(batchId);
        return installDependencies(batchId, signal);
      },
    },
    laneBaseMerges: {
      merge: (batchId) => {
        baseMerges.push(batchId);
        return Promise.resolve({ result: 'conflicted', files: ['a.ts'], instruction: 'resolve' });
      },
    },
  });
  server = serve({ fetch: handler, hostname: '127.0.0.1', port: 0 });
  await new Promise((r) => server.once('listening', r));
  // `serve` returns a generic server; a bound TCP server's address is an AddressInfo.
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`;
});
afterEach(() => {
  stopForgetting();
  server.close();
  close();
  repo.cleanup();
});

/** A workstream in a batch whose worktree is `worktree`, on the branch git made it with. */
function seedWorktreeWorkstream(
  worktree: string,
  branch: string,
  areas: string[],
  existing?: ProjectDto,
) {
  const project = existing ?? seedProject(base, { repoPath: repo.path });
  const batch = state.write((ctx) => {
    const inserted = insertBatch(ctx, {
      projectId: project.id,
      title: 'Greetings',
      baseBranch: 'main',
      worktreePath: worktree,
    });
    return transitionBatch(ctx, inserted.id, { to: 'OPEN', patch: { branch, baseSha: 'x' } });
  });
  const task = state.write((ctx) =>
    insertTask(ctx, project.id, { title: 'Alpha', acceptanceCriteria: ['it works'], areas }),
  );
  const workstream = state.write((ctx) =>
    insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      batchId: batch.id,
    }),
  );
  return { project, task, workstream, areaScope: batch.id };
}

async function seedSession(
  areas = ['api'],
  worktree?: { path: string; branch: string; project?: ProjectDto },
  shared?: { project: ProjectDto; title: string },
) {
  const seeded = worktree
    ? seedWorktreeWorkstream(worktree.path, worktree.branch, areas, worktree.project)
    : {
        ...seedWorkstream(base, shared ? { ...shared, areas } : { repoPath: repo.path, areas }),
        areaScope: undefined,
      };
  const head = execFileSync('git', ['-C', worktree?.path ?? repo.path, 'rev-parse', 'HEAD'], {
    env: isolatedGitEnv(),
  })
    .toString()
    .trim();
  state.write((ctx) => {
    acquireClaims(ctx, {
      projectId: seeded.project.id,
      workstreamId: seeded.workstream.id,
      requests: areas.map((name) => ({ kind: 'area' as const, name })),
      leaseExpiresAt: ctx.now,
      ...(seeded.areaScope ? { areaScope: seeded.areaScope } : {}),
    });
    patchWorkstream(ctx, seeded.workstream.id, null, {
      baseHead: head,
      ...(workstreamBranch === null || worktree ? {} : { branch: workstreamBranch }),
    });
  });
  return { ...seeded, ...(await connectSession(seeded.workstream.id)) };
}

/** Opens a new session, with its own token and client, on a workstream that already exists. */
async function connectSession(workstreamId: WorkstreamId, provider: Provider = Provider.Claude) {
  const { token, hash } = mintSessionToken();
  const session = state.write((ctx) =>
    insertSession(ctx, {
      workstreamId,
      provider,
      model: 'sonnet',
      effort: 'medium',
      mode: 'managed',
      mcpTokenHash: hash,
    }),
  );
  const client = new Client({ name: 'test', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  const stop = new AbortController();
  sessionStops.set(session.id, stop);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const text = ToolContent.parse(result.content)
      .map((c) => c.text)
      .join('');
    return {
      isError: result.isError === true,
      text,
      json: result.isError === true ? null : JsonObject.parse(JSON.parse(text)),
    };
  };
  /** Ends this session only, as a lane stop or handoff does. */
  const stopSession = (): void => {
    stop.abort();
  };
  return { session, token, client, call, stopSession };
}

const ContextMockups = z.object({
  mockups: z.array(z.object({ image: z.object({ lanePath: z.string().nullable() }) })),
});

describe('get_context', () => {
  it('writes nothing into the checkout and names only a mock-up picture that is there', async () => {
    const s = await seedSession();
    const bytes = Buffer.from('a picture');
    const storedPath = join(mkdtempSync(join(tmpdir(), 'mcp-mockup-')), 'home.png');
    writeFileSync(storedPath, bytes);
    const file = {
      name: 'mockup-home.png',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      storedPath,
      description: 'the home screen',
    };
    state.write((ctx) => {
      const { shape } = insertPlanSession(ctx, {
        projectId: s.project.id,
        title: 'Home',
        origin: 'app',
        tabPosition: null,
      });
      const picture = insertShapeFile(ctx, {
        shapeId: shape.id,
        name: 'home.png',
        mediaType: 'image/png',
        size: bytes.length,
        storedPath,
      });
      const mockup = insertShapeAttachment(ctx, {
        shapeId: shape.id,
        kind: 'image',
        key: 'home',
        body: picture.id,
        goalId: null,
        taskId: null,
      });
      setShapeAttachmentApproved(ctx, shape.id, mockup.id, true);
      linkShapeAttachments(ctx, shape.id, 'home', { taskId: s.task.id });
      insertTaskAttachment(ctx, s.task.id, { ...file, mediaType: 'image/png' });
    });
    const lanePath = async () =>
      ContextMockups.parse((await s.call('get_context', {})).json).mockups[0]?.image.lanePath;

    expect(await lanePath()).toBeNull();
    expect(existsSync(join(repo.path, '.10db'))).toBe(false);

    mkdirSync(join(repo.path, '.10db/attachments'), { recursive: true });
    writeFileSync(join(repo.path, '.10db/attachments/mockup-home.png'), 'another file');
    writeFileSync(join(repo.path, '.10db/attachments/mockup-home-2.png'), bytes);
    expect(await lanePath()).toBe('.10db/attachments/mockup-home-2.png');
  });
});

describe('MCP auth', () => {
  it('rejects a missing token and an ended session', async () => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
    const s = await seedSession();
    state.write((ctx) => {
      endSession(ctx, s.session.id, 'test');
    });
    const after = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(after.status).toBe(401);
  });
});

describe('edits left behind in a shared checkout', () => {
  it('does not charge the task a yield hands a claim to with the yielder’s uncommitted edits', async () => {
    const yielder = await seedSession(['api']);
    const taker = await seedSession(['ui'], undefined, {
      project: yielder.project,
      title: 'Beta',
    });
    mkdirSync(join(repo.path, 'src/api'), { recursive: true });
    writeFileSync(join(repo.path, 'src/api/half.ts'), 'half done\n');
    state.write((ctx) => {
      setRuleAsking(ctx, yielder.project.id, DecisionRule.ClaimDeadlock, true);
    });
    const yielderAsks = yielder.call('request_claim', {
      opId: 'yielder-ui',
      kind: 'area',
      name: 'ui',
      reason: 'needs ui',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(yielder.workstream.id).length > 0);
    const takerAsks = taker.call('request_claim', {
      opId: 'taker-api',
      kind: 'area',
      name: 'api',
      reason: 'needs api',
    });
    const card = await waitFor(() =>
      listInbox(state.db, { states: [InboxState.Open] }).find((i) => i.title === DEADLOCK_TITLE),
    );
    // The card's detail says which answer gives up whose claim; its lines name tasks by title, never id.
    const choices = z
      .object({ choices: z.array(z.object({ label: z.string(), workstreamId: z.string() })) })
      .parse(card.detail?.[DEADLOCK_DETAIL]).choices;
    const yieldLabel = choices.find(
      (c) => c.label.endsWith(' Waits') && c.workstreamId === yielder.workstream.id,
    )?.label;
    const yieldOption = card.options.find((o) => o.label === yieldLabel);
    expect(yieldOption?.description).toContain('Its uncommitted edits stay as they are');
    inbox.answer(card.id, { choice: yieldOption?.label ?? '' });
    expect((await yielderAsks).json).toMatchObject({ granted: false });
    const granted = (await takerAsks).json;
    expect(granted).toMatchObject({ granted: true });
    expect(String(granted?.['instruction'])).toContain('src/api/half.ts');
    const takerRow = getWorkstreamRow(state.db, taker.workstream.id);
    expect(await claimedChanges(state.db, git, takerRow)).toEqual([]);
    writeFileSync(join(repo.path, 'src/api/half.ts'), 'finished by the taker\n');
    expect(await claimedChanges(state.db, git, takerRow)).toEqual(['src/api/half.ts']);
  });

  it('the later asker yields after 2 minutes, keeping its uncommitted edits', async () => {
    const project = seedProject(base, {
      repoPath: repo.path,
      areas: ['api', 'ui', 'docs', 'web', 'lib', 'site'].map((name) => ({
        name,
        globs: [`src/${name}/**`],
      })),
    });
    const alpha = await seedSession(['api', 'docs', 'web', 'lib'], undefined, {
      project,
      title: 'Alpha',
    });
    const beta = await seedSession(['ui'], undefined, { project: alpha.project, title: 'Beta' });
    const gamma = await seedSession(['site'], undefined, {
      project: alpha.project,
      title: 'Gamma',
    });
    // Alpha's lane is running: a claim is never taken from a task that holds a lease.
    const alphaFence = state.write((ctx) => {
      const fence = acquireLease(ctx, alpha.workstream.id, 'test', ctx.now);
      transitionWorkstream(ctx, alpha.workstream.id, { to: WorkstreamState.Starting, fence });
      transitionWorkstream(ctx, alpha.workstream.id, { to: WorkstreamState.Running, fence });
      return fence;
    });
    mkdirSync(join(repo.path, 'src/api'), { recursive: true });
    writeFileSync(join(repo.path, 'src/api/half.ts'), 'half done\n');
    const betaAsks = beta.call('request_claim', {
      opId: 'beta-api',
      kind: 'area',
      name: 'api',
      reason: 'needs api',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(beta.workstream.id).length > 0);
    const alphaAsks = alpha.call('request_claim', {
      opId: 'alpha-ui',
      kind: 'area',
      name: 'ui',
      reason: 'needs ui',
    });
    await waitFor(() =>
      getWorkstreamRow(state.db, alpha.workstream.id).notice?.line.includes(
        'waits for a claim this one holds',
      ),
    );
    const deadlockCards = () =>
      listInbox(state.db, { states: [InboxState.Open] }).filter((i) => i.title === DEADLOCK_TITLE);
    expect(deadlockCards()).toEqual([]);
    expect(activeClaims(state.db, alpha.workstream.id).map((c) => c.name)).toContain('api');

    nowMs = DEADLOCK_YIELD_AFTER_MS;
    const refused = (await alphaAsks).json;
    expect(refused).toMatchObject({ granted: false });
    expect(String(refused?.['instruction'])).toContain('each waited for a claim the other holds');
    expect(String(refused?.['instruction'])).toContain('"Beta"');
    const granted = (await betaAsks).json;
    expect(granted).toMatchObject({ granted: true });
    expect(String(granted?.['instruction'])).toContain('src/api/half.ts');
    const betaRow = getWorkstreamRow(state.db, beta.workstream.id);
    expect(await claimedChanges(state.db, git, betaRow)).toEqual([]);
    expect(deadlockCards()).toEqual([]);
    const rows = pageActivity(state.db, { project: alpha.project.id, pageSize: 50 }).rows.filter(
      (r) => r.key.startsWith('claim-deadlock:'),
    );
    expect(rows).toHaveLength(1);
    const seq = rows[0]?.seq ?? 0;
    expect(getPostedNotice(state.db, seq)?.data.decision?.undo.state).toBe('undoable');
    expect(readPair(state.db, alpha.workstream.id, beta.workstream.id)?.breaks).toBe(1);

    // A second deadlock between the two also queues the later asker behind the other.
    const betaDocs = beta.call('request_claim', {
      opId: 'beta-docs',
      kind: 'area',
      name: 'docs',
      reason: 'needs docs',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(beta.workstream.id).length > 0);
    const alphaAgain = alpha.call('request_claim', {
      opId: 'alpha-api',
      kind: 'area',
      name: 'api',
      reason: 'needs api again',
    });
    await waitFor(() =>
      getWorkstreamRow(state.db, alpha.workstream.id).notice?.line.includes(
        'waits for a claim this one holds',
      ),
    );
    nowMs += DEADLOCK_YIELD_AFTER_MS;
    const queued = String((await alphaAgain).json?.['instruction']);
    expect(queued).toContain('You gave up area docs to task "Beta" and are queued behind it.');
    expect(readPair(state.db, alpha.workstream.id, beta.workstream.id)?.queued).toEqual({
      yielder: alpha.workstream.id,
      behind: beta.workstream.id,
    });
    expect((await betaDocs).json).toMatchObject({ granted: true });
    // A queued task's ask is answered at once, without a wait.
    const asksQueued = await alpha.call('request_claim', {
      opId: 'alpha-ui-queued',
      kind: 'area',
      name: 'ui',
      reason: 'needs ui',
    });
    expect(String(asksQueued.json?.['instruction'])).toContain('are queued behind it');

    // The other task's ask for a claim the queued task holds waits while that task holds a lease,
    // and takes it once the task is queued with none.
    const betaWeb = beta.call('request_claim', {
      opId: 'beta-web',
      kind: 'area',
      name: 'web',
      reason: 'needs web',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(beta.workstream.id).length > 0);
    // A third task that waits for a claim the queued task holds takes it under the same check.
    const gammaLib = gamma.call('request_claim', {
      opId: 'gamma-lib',
      kind: 'area',
      name: 'lib',
      reason: 'needs lib',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(gamma.workstream.id).length > 0);
    expect(activeClaims(state.db, alpha.workstream.id).map((c) => c.name)).toEqual(
      expect.arrayContaining(['web', 'lib']),
    );
    state.write((ctx) => {
      transitionWorkstream(ctx, alpha.workstream.id, {
        to: WorkstreamState.PausedLimit,
        fence: alphaFence,
      });
      transitionWorkstream(ctx, alpha.workstream.id, {
        to: WorkstreamState.Queued,
        fence: alphaFence,
      });
      clearLease(ctx, alpha.workstream.id);
    });
    expect((await betaWeb).json).toMatchObject({ granted: true });
    expect((await gammaLib).json).toMatchObject({ granted: true });
    const tookLine = 'While you were queued, task "Beta" took area web.';
    const briefOfAlpha = (): string =>
      compactionReinjection(
        buildContextPack(state.db, getWorkstream(state.db, alpha.workstream.id)),
        [],
        undefined,
        LaneBrief.Full,
        takenFrom(state.db, alpha.workstream.id).map((record) => ({
          title: getTask(state.db, getWorkstream(state.db, record.to).taskId).title,
          claims: record.claims,
        })),
      );
    expect(takenFrom(state.db, alpha.workstream.id)).toHaveLength(2);
    expect(takenFrom(state.db, alpha.workstream.id)).toEqual(
      expect.arrayContaining([
        {
          from: alpha.workstream.id,
          to: beta.workstream.id,
          claims: [{ kind: 'area', name: 'web' }],
        },
        {
          from: alpha.workstream.id,
          to: gamma.workstream.id,
          claims: [{ kind: 'area', name: 'lib' }],
        },
      ]),
    );
    expect(briefOfAlpha()).toContain(tookLine);
    expect(briefOfAlpha()).toContain('took area lib.');
    // The take by a task it is not queued behind adds nothing to what the queue waits on.
    expect(
      readPair(state.db, alpha.workstream.id, beta.workstream.id)?.contested,
    ).not.toContainEqual({ kind: 'area', name: 'lib' });

    const actions = createActivityActions({
      state,
      moves: {
        moveProject: () => undefined,
        cancelSignInRepair: () => Promise.resolve(),
        restoreWorktree: () => Promise.resolve(),
        restoreProjectFields: () => Promise.resolve(),
        forgetClaimDeadlock: (a, b) => {
          const found = state.write((ctx) => dropPair(ctx, a, b));
          if (!found) throw new ConflictError('This claim deadlock has no record any more');
        },
      },
    });
    // Undo on the queue's row ends the queue and keeps the record of the claim taken.
    const queueSeq = Math.max(
      ...pageActivity(state.db, { project: alpha.project.id, pageSize: 50 })
        .rows.filter((r) => r.key.startsWith('claim-deadlock:'))
        .map((r) => r.seq),
    );
    expect(queueSeq).toBeGreaterThan(seq);
    await actions.undo(queueSeq);
    expect(readPair(state.db, alpha.workstream.id, beta.workstream.id)).toBeNull();
    expect(takenFrom(state.db, alpha.workstream.id)).toHaveLength(2);
    expect(briefOfAlpha()).toContain(tookLine);

    // Granted the claim again, the queued task is told of the take no more.
    state.write((ctx) => {
      const web = activeClaims(ctx.tx, beta.workstream.id).find((c) => c.name === 'web');
      if (web) releaseClaim(ctx, web.id);
      acquireClaims(ctx, {
        projectId: alpha.project.id,
        workstreamId: alpha.workstream.id,
        requests: [{ kind: 'area', name: 'web' }],
        leaseExpiresAt: ctx.now,
      });
    });
    expect(takenFrom(state.db, alpha.workstream.id).map((record) => record.to)).toEqual([
      gamma.workstream.id,
    ]);
    expect(briefOfAlpha()).not.toContain(tookLine);
    await expect(actions.undo(queueSeq)).rejects.toThrow(ConflictError);
  });

  it('a lane yielder with work in the folder keeps its claim until it has handed off', async () => {
    const project = seedProject(base, {
      repoPath: repo.path,
      areas: ['api', 'ui'].map((name) => ({ name, globs: [`src/${name}/**`] })),
    });
    const alpha = await seedSession(['api'], undefined, { project, title: 'Alpha' });
    const beta = await seedSession(['ui'], undefined, { project: alpha.project, title: 'Beta' });
    state.write((ctx) => {
      patchWorkstream(ctx, alpha.workstream.id, null, { laneBranch: 'ten-db/lane-alpha' });
    });
    mkdirSync(join(repo.path, 'src/api'), { recursive: true });
    writeFileSync(join(repo.path, 'src/api/half.ts'), 'half done\n');
    const betaAsks = beta.call('request_claim', {
      opId: 'beta-api',
      kind: 'area',
      name: 'api',
      reason: 'needs api',
    });
    await waitFor(() => claimWaits.holdersAwaitedBy(beta.workstream.id).length > 0);
    const alphaAsks = alpha.call('request_claim', {
      opId: 'alpha-ui',
      kind: 'area',
      name: 'ui',
      reason: 'needs ui',
    });
    await waitFor(() =>
      getWorkstreamRow(state.db, alpha.workstream.id).notice?.line.includes(
        'waits for a claim this one holds',
      ),
    );
    nowMs = DEADLOCK_YIELD_AFTER_MS;
    const told = String((await alphaAsks).json?.['instruction']);
    expect(told).toContain('call write_handoff');
    expect(told).toContain('puts your work in area api aside');
    // Nothing is released by the answer: the run's files are in the folder until the park moves them.
    expect(activeClaims(state.db, alpha.workstream.id).map((c) => c.name)).toContain('api');
    expect(readPair(state.db, alpha.workstream.id, beta.workstream.id)?.queued).toEqual({
      yielder: alpha.workstream.id,
      behind: beta.workstream.id,
    });
    // The park's release hands the claim to the waiting task.
    state.write((ctx) => releaseClaims(ctx, alpha.workstream.id));
    expect((await betaAsks).json).toMatchObject({ granted: true });
  });

  it('leaves named paths in a copy another task shares, and says why it leaves none alone', async () => {
    const copy = createTempRepo();
    try {
      const s = await seedSession(['api'], { path: copy.path, branch: 'copy' });
      const alone = await s.call('report_deviation', {
        opId: 'leave-alone',
        cause: 'not mine',
        severity: 'info',
        reason: 'someone else wrote it',
        leaveUncommitted: ['src/api/x.ts'],
      });
      expect(alone.json).toMatchObject({ leftUncommitted: [] });
      expect(String(alone.json?.['instruction'])).toContain('this task');
      const batchId = getWorkstreamRow(state.db, s.workstream.id).batchId;
      state.write((ctx) => {
        const sibling = insertTask(ctx, s.project.id, {
          title: 'Sibling',
          acceptanceCriteria: ['it works'],
          areas: ['ui'],
        });
        insertWorkstream(ctx, sibling.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
          ...(batchId ? { batchId } : {}),
        });
      });
      const shared = await s.call('report_deviation', {
        opId: 'leave-shared',
        cause: 'not mine',
        severity: 'info',
        reason: 'the sibling wrote it',
        leaveUncommitted: ['src/api/x.ts'],
      });
      expect(shared.json).toMatchObject({ leftUncommitted: ['src/api/x.ts'], instruction: null });
    } finally {
      copy.cleanup();
    }
  });
});

describe('claim records after a task ends or the daemon stops', () => {
  /** Another task in the project, as a queued run. */
  const another = (project: ProjectDto, title: string, areas: string[]) =>
    seedWorkstream(base, { project, title, areas }).workstream.id;
  const cancel = (id: WorkstreamId) =>
    state.write((ctx) =>
      transitionWorkstream(ctx, id, { to: WorkstreamState.Cancelled, fence: null }),
    );

  it('withdraws the wait and deadlock cards a stopped daemon left and clears its notices, keeping other cards', () => {
    const waiter = seedWorkstream(base, { repoPath: repo.path, title: 'Waiter' });
    const card = (title: string, detail: Record<string, Json>) =>
      state.write((ctx) =>
        insertInboxItem(ctx, {
          projectId: waiter.project.id,
          kind: 'flag',
          title,
          body: 'b',
          options: [],
          recommendation: null,
          category: QuestionCategory.Other,
          urgency: Urgency.Normal,
          detail,
          foldKey: title,
          targets: [],
        }),
      );
    const waitCard = card('Waiting for api', { waitingFor: 'api' });
    const deadlock = card(DEADLOCK_TITLE, {
      [DEADLOCK_DETAIL]: { choices: [] },
    });
    const unrelated = card('Needs you', {});
    state.write((ctx) => {
      setWorkstreamNotice(ctx, waiter.workstream.id, {
        key: 'claim-wait:area:api',
        tone: 'info',
        line: 'Waiting for area api',
        body: 'Held by Other.',
      });
    });

    withdrawStaleClaimWaits(state, inbox);

    expect(getWorkstreamRow(state.db, waiter.workstream.id).notice).toBeNull();
    const stateOf = (id: typeof waitCard.id) => getInboxItem(state.db, id).state;
    expect(stateOf(waitCard.id)).toBe(InboxState.Cancelled);
    expect(stateOf(deadlock.id)).toBe(InboxState.Cancelled);
    expect(stateOf(unrelated.id)).toBe(InboxState.Open);
  });

  it('forgets the deadlock pairs and taken claims of an ended task, keeping a live task’s', () => {
    const a = seedWorkstream(base, { repoPath: repo.path, title: 'A', areas: ['api'] });
    const b = another(a.project, 'B', ['ui']);
    const c = another(a.project, 'C', ['api']);
    const ui = { kind: 'area' as const, name: 'ui' };
    const docs = { kind: 'area' as const, name: 'docs' };
    state.write((ctx) => {
      recordBreak(ctx, { yielder: a.workstream.id, other: b, contested: [ui], queue: true });
      recordBreak(ctx, { yielder: a.workstream.id, other: c, contested: [docs], queue: true });
      recordTaken(ctx, { from: b, to: a.workstream.id, claim: ui });
      recordTaken(ctx, { from: c, to: a.workstream.id, claim: docs });
    });
    expect(queuingPairs(state.db, a.workstream.id)).toHaveLength(2);

    cancel(b);
    state.write((ctx) => {
      forgetEndedPairs(ctx);
    });

    expect(readPair(state.db, a.workstream.id, b)).toBeNull();
    expect(readPair(state.db, a.workstream.id, c)?.queued).toEqual({
      yielder: a.workstream.id,
      behind: c,
    });
    expect(takenFrom(state.db, b)).toEqual([]);
    expect(takenFrom(state.db, c)).toEqual([{ from: c, to: a.workstream.id, claims: [docs] }]);
  });

  it('forgets the claim parks of an ended run, keeping a live run’s', () => {
    const a = seedWorkstream(base, { repoPath: repo.path, title: 'A', areas: ['api'] });
    const b = another(a.project, 'B', ['ui']);
    state.write((ctx) => {
      parkOnClaim(ctx, { workstreamId: a.workstream.id, kind: 'area', name: 'ui' });
      parkOnClaim(ctx, { workstreamId: b, kind: 'area', name: 'api' });
    });

    cancel(b);
    state.write((ctx) => {
      forgetEndedParks(ctx);
    });

    expect(parkedClaims(state.db, b)).toEqual([]);
    expect(parkedClaims(state.db, a.workstream.id)).toMatchObject([{ kind: 'area', name: 'ui' }]);
  });
});

describe('wait_on_prerequisite for a commit', () => {
  it('carries on, adding no prerequisite, when the commit is already on the run’s batch branch', async () => {
    const copy = createTempRepo();
    try {
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', copy.path, ...args], {
          env: isolatedGitEnv(),
          encoding: 'utf8',
        }).trim();
      // The batch's branch holds the commit; the copy's own branch (main) does not.
      const s = await seedSession(['api'], { path: copy.path, branch: 'batch/greetings' });
      const commit = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'The readers');
      git('branch', 'batch/greetings', commit);

      const answer = await s.call('wait_on_prerequisite', {
        opId: 'wait-on-batch-commit',
        commit,
        why: 'The readers are committed by a task of this batch',
      });

      expect(answer.json).toMatchObject({ waiting: false });
      expect(String(answer.json?.['message'])).toContain('already on batch/greetings');
      expect(String(answer.json?.['message'])).toContain('Carry on.');
      expect(getTask(state.db, s.task.id).dependsOn).toEqual([]);
    } finally {
      copy.cleanup();
    }
  });
});

describe('merge_base', () => {
  it('answers with what 10db merged into the lane’s own batch, and merges nothing for a read-only step', async () => {
    const s = await seedSession(['api'], { path: repo.path, branch: 'main' });
    const row = getWorkstreamRow(state.db, s.workstream.id);

    const answer = await s.call('merge_base', { opId: 'op-merge-base-1' });

    expect(answer.json).toEqual({ result: 'conflicted', files: ['a.ts'], instruction: 'resolve' });
    expect(baseMerges).toEqual([row.batchId]);

    state.write((ctx) => {
      patchWorkstream(ctx, row.id, null, {
        steps: [{ ...currentStep(row), tools: ToolAccess.ReadOnly }],
      });
    });
    const refused = await s.call('merge_base', { opId: 'op-merge-base-2' });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('read-only');
    expect(baseMerges).toHaveLength(1);
  });
});

describe('write_handoff', () => {
  it('refuses a Codex handoff 10db did not ask for, and records one it asks for or a Claude one', async () => {
    const claude = await seedSession(['api']);
    const codex = await connectSession(claude.workstream.id, Provider.Codex);
    handoffCauses.set(codex.session.id, HandoffCause.Unasked);
    const args = handoffArgs('hand-off-1', 'Trace the failing click');
    const unasked = await codex.call('write_handoff', args);
    expect(unasked.json?.['handoffId']).toBeNull();
    const told = String(unasked.json?.['instruction']);
    expect(told).toContain('Keep working in this session');
    expect(told).toContain('wait_on_prerequisite');
    expect(told).toContain('report_blocked');
    expect(handoffForSession(state.db, codex.session.id)).toBeNull();

    // The refusal keeps nothing under the opId, so the same call is recorded once 10db asks.
    handoffCauses.set(codex.session.id, HandoffCause.Context);
    const asked = await codex.call('write_handoff', args);
    expect(handoffForSession(state.db, codex.session.id)).toMatchObject({
      id: asked.json?.['handoffId'],
      cause: HandoffCause.Context,
    });

    // A Claude lane's own handoff is still written: the runner decides whether it stands.
    handoffCauses.set(claude.session.id, HandoffCause.Unasked);
    await claude.call('write_handoff', handoffArgs('hand-off-2', 'Trace the failing click'));
    expect(handoffForSession(state.db, claude.session.id)).toMatchObject({
      cause: HandoffCause.Unasked,
    });
  });
});

describe('restore_committed', () => {
  it('puts a hazard file the lane changed back as committed without the claim, and nothing else', async () => {
    const run = (...args: string[]) =>
      execFileSync('git', ['-C', repo.path, ...args], { env: isolatedGitEnv() }).toString();
    const journal = 'db/drizzle/meta/_journal.json';
    const committed = '{"entries":[]}\n';
    mkdirSync(join(repo.path, 'db/drizzle/meta'), { recursive: true });
    writeFileSync(join(repo.path, journal), committed);
    run('add', journal);
    run('commit', '-q', '-m', 'journal');
    const project = seedProject(base, {
      repoPath: repo.path,
      hazards: [{ name: 'migrations', globs: ['db/drizzle/**'], commands: [] }],
    });
    const s = await seedSession(['api'], undefined, { project, title: 'Attachments' });

    writeFileSync(join(repo.path, journal), '{"entries":[{"tag":"0001_x"}]}\n');
    writeFileSync(join(repo.path, 'db/drizzle/0001_x.sql'), 'CREATE TABLE x (id int);\n');
    mkdirSync(join(repo.path, 'src/api'), { recursive: true });
    writeFileSync(join(repo.path, 'src/api/x.ts'), 'export {};\n');

    const write = judgeToolUse({
      judge: JudgeKind.Rules,
      coveredByAllowRule: false,
      toolName: 'Write',
      toolInput: { file_path: journal },
      repoPath: repo.path,
      areas: project.areas,
      hazards: project.hazards,
      claims: [{ kind: 'area', name: 'api' }],
      readOnly: false,
      protectedPaths: GUARDED,
    });
    expect(write.decision).toBe('deny');

    const restored = await s.call('restore_committed', {
      opId: 'restore-journal',
      paths: [journal, 'db/drizzle/0001_x.sql', 'src/api/x.ts'],
    });
    expect(restored.json).toMatchObject({
      restored: ['db/drizzle/0001_x.sql', journal],
      refused: [{ path: 'src/api/x.ts' }],
    });
    expect(readFileSync(join(repo.path, journal), 'utf8')).toBe(committed);
    expect(existsSync(join(repo.path, 'db/drizzle/0001_x.sql'))).toBe(false);
    expect(run('status', '--porcelain', '-uall')).toBe('?? src/api/x.ts\n');
  });

  it('on a lane branch, takes a file from the lane’s commit only when the lane committed it, else from the base as it is now', async () => {
    const run = (...args: string[]) =>
      execFileSync('git', ['-C', repo.path, ...args], { env: isolatedGitEnv() }).toString();
    const journal = 'db/drizzle/meta/_journal.json';
    const mine = 'db/drizzle/0002_mine.sql';
    const commit = (path: string, content: string) => {
      mkdirSync(join(repo.path, 'db/drizzle/meta'), { recursive: true });
      writeFileSync(join(repo.path, path), content);
      run('add', path);
      run('commit', '-q', '-m', path);
    };
    commit(journal, '{"entries":[]}\n');
    const project = seedProject(base, {
      repoPath: repo.path,
      hazards: [{ name: 'migrations', globs: ['db/drizzle/**'], commands: [] }],
    });
    const s = await seedSession(['api'], undefined, { project, title: 'Lane run' });
    const laneBranch = '10db/lane-test';
    state.write((ctx) => {
      patchWorkstream(ctx, s.workstream.id, null, { laneBranch });
    });

    // The lane's own commit, on its branch only: the folder stays on the base.
    run('checkout', '-q', '-b', laneBranch);
    commit(mine, 'CREATE TABLE mine (id int);\n');
    run('checkout', '-q', 'main');
    // The base moves under the lane: another run lands a journal entry.
    const landed = '{"entries":[{"tag":"0005_theirs"}]}\n';
    commit(journal, landed);

    writeFileSync(join(repo.path, journal), '{"entries":[{"tag":"0006_mistake"}]}\n');
    writeFileSync(join(repo.path, mine), 'CREATE TABLE edited (id int);\n');

    const restored = await s.call('restore_committed', {
      opId: 'restore-on-lane',
      paths: [journal, mine],
    });
    expect(restored.json).toMatchObject({ restored: [mine, journal], refused: [] });
    expect(readFileSync(join(repo.path, journal), 'utf8')).toBe(landed);
    expect(readFileSync(join(repo.path, mine), 'utf8')).toBe('CREATE TABLE mine (id int);\n');
  });
});

describe('a proposal that repeats open work', () => {
  it('joins the open task or the waiting card it repeats, and only new work raises a card', async () => {
    const a = await seedSession(['api']);
    const project = a.project;
    const lane = async (title: string) => seedSession(['api'], undefined, { project, title });
    const b = await lane('Lane B');
    const c = await lane('Lane C');
    const d = await lane('Lane D');
    const open = state.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Account coverage recalculates when its team changes',
        acceptanceCriteria: ['coverage is persisted'],
        areas: ['api'],
      }),
    );
    const proposalCards = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: project.id }).filter(
        (i) => i.kind === 'proposal',
      );
    const propose = (s: typeof a, opId: string, title: string) =>
      s.call('propose', {
        opId,
        kind: 'new_task',
        title,
        body: 'Persist and authorize account coverage assessments.',
        kinds: ['auth'],
      });

    // A repeat of an open task raises no card and shows in that task's thread.
    repeatsTitle = open.title;
    const repeat = await propose(a, 'repeat-task', 'Persist and authorize account coverage');
    expect(repeat.json).toMatchObject({ taskId: open.id });
    expect(proposalCards()).toEqual([]);
    expect(listTaskThread(state.db, open.id).map((m) => m.body)).toEqual([
      expect.stringContaining('Persist and authorize account coverage'),
    ]);

    // New work still raises its card.
    repeatsTitle = null;
    const first = await propose(
      b,
      'new-work-card',
      'Provide persisted account coverage assessments',
    );
    expect(first.json).toMatchObject({ taskId: null, note: null });
    expect(proposalCards()).toHaveLength(1);

    // Two more lanes asking for it join that card, which says three lanes asked.
    repeatsTitle = 'Provide persisted account coverage assessments';
    const joins = [
      await propose(c, 'joins-card-1', 'Complete persisted authorized coverage assessment'),
      await propose(d, 'joins-card-2', 'Complete AMP-89 account relationship coverage read'),
    ];
    expect(joins.map((j) => j.text)).toEqual([
      expect.stringContaining('2 lanes asked'),
      expect.stringContaining('3 lanes asked'),
    ]);
    const [card, ...others] = proposalCards();
    expect(others).toEqual([]);
    expect(card?.body.split('\n')[0]).toBe('Asked by 3 lanes.');
  });
});

describe('the paths a text names', () => {
  it('drops the full stop that ends a sentence and keeps a dot segment', () => {
    expect([...pathsOf('Read ~/Projects/agent-os. Then src/a/..')]).toEqual([
      '~/Projects/agent-os',
      'src/a/..',
    ]);
    expect([...pathsOf('As https://github.com/o/r/pull/12 says')]).toEqual([]);
  });
});

describe('a proposal that overlaps work the builder answered Not Now', () => {
  it('holds a reworded ask of the other kind with the earlier answer and no card, and still raises different work', async () => {
    const lane = await seedSession(['api']);
    const proposalCards = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: lane.project.id }).filter(
        (i) => i.kind === 'proposal',
      );
    const first = await lane.call('propose', {
      opId: 'held-first',
      kind: 'new_task',
      title: 'Published Monday lists and semantic ranking',
      body: 'Publish the Monday list and rank it semantically.',
      kinds: ['auth'],
    });
    expect(first.json).toMatchObject({ taskId: null, note: null });
    const [card] = proposalCards();
    if (card === undefined) throw new Error('the first proposal raised no card');
    inbox.answer(card.id, { choice: 'Not Now', note: 'Too big for this task' });

    // A change to the running task that asks for the same outcome in other words: the judge matches it.
    repeatsTitle = 'Published Monday lists and semantic ranking';
    const reworded = await lane.call('propose', {
      opId: 'held-reworded-change',
      kind: 'change_task',
      title: 'Weekly digest ordered by meaning',
      body: 'Put the weekly digest in order of meaning, not recency; ranking only.',
    });
    expect(reworded.json?.['taskId']).toBeNull();
    expect(reworded.json?.['note']).toContain('Too big for this task');
    expect(reworded.json?.['note']).toContain('Not Now');
    expect(proposalCards()).toEqual([]);

    // Different work from the same lane is still a card; the builder's Reject then holds the same ask too.
    repeatsTitle = null;
    const different = await lane.call('propose', {
      opId: 'held-different',
      kind: 'change_task',
      title: 'Pin the Rust toolchain for the desktop shell build',
      body: 'The shell build floats on the latest stable compiler.',
    });
    expect(different.json).toMatchObject({ taskId: null, note: null });
    const [changeCard] = proposalCards();
    if (changeCard === undefined) throw new Error('different work raised no card');
    inbox.answer(changeCard.id, { choice: 'reject', note: 'Leave the toolchain alone' });
    repeatsTitle = 'Pin the Rust toolchain for the desktop shell build';
    const again = await lane.call('propose', {
      opId: 'held-other-kind',
      kind: 'new_task',
      title: 'Compiler version for the shell build is fixed',
      body: 'Stop the shell build floating on the newest compiler.',
    });
    expect(again.json?.['note']).toContain('Leave the toolchain alone');
    expect(again.json?.['note']).toContain('rejected');
    expect(proposalCards()).toEqual([]);
  });

  it('holds a narrower prerequisite that shares its words with no card, and still files one that overlaps nothing', async () => {
    const lane = await seedSession(['api']);
    const other = await seedSession(['api'], undefined, { project: lane.project, title: 'Lane B' });
    const proposalCards = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: lane.project.id }).filter(
        (i) => i.kind === 'proposal',
      );
    const first = await lane.call('propose', {
      opId: 'not-now-first',
      kind: 'new_task',
      title: 'Published Monday lists and semantic ranking',
      body: 'Publish the Monday list and rank it semantically.',
      kinds: ['auth'],
    });
    expect(first.json).toMatchObject({ taskId: null });
    const [card] = proposalCards();
    if (card === undefined) throw new Error('the first proposal raised no card');
    inbox.answer(card.id, { choice: 'Not Now', note: 'Too big for this task' });
    expect(proposalCards()).toEqual([]);

    const narrower = await lane.call('propose', {
      opId: 'not-now-narrower',
      kind: 'new_task',
      title: 'The Monday list: detection, ranking, cadence by type',
      body: 'Detect the Monday list, rank it and set its cadence by type.',
      prerequisite: true,
    });
    expect(narrower.json).toMatchObject({ taskId: null });
    expect(narrower.json?.['note']).toContain('Published Monday lists and semantic ranking');
    expect(narrower.json?.['note']).toContain('Not Now');
    expect(narrower.json?.['note']).toContain('Too big for this task');
    expect(proposalCards()).toEqual([]);

    // Work that overlaps nothing answered Not Now is filed with no card, as is the same work from another lane.
    const unrelated = await lane.call('propose', {
      opId: 'not-now-unrelated',
      kind: 'new_task',
      title: 'Pin the Rust toolchain for the desktop shell build',
      body: 'The shell build floats on the latest stable compiler.',
      prerequisite: true,
    });
    expect(unrelated.json?.['taskId']).toEqual(expect.stringMatching(/^tsk_/));
    const overlap = await other.call('propose', {
      opId: 'not-now-other-lane',
      kind: 'new_task',
      title: 'The Monday list: detection, ranking, cadence by type',
      body: 'Detect the Monday list, rank it and set its cadence by type.',
      prerequisite: true,
    });
    expect(overlap.json?.['taskId']).toEqual(expect.stringMatching(/^tsk_/));
  });

  it('attaches a reworded prerequisite to the open task it repeats and files nothing', async () => {
    const lane = await seedSession(['api']);
    const open = state.write((ctx) =>
      insertTask(ctx, lane.project.id, {
        title: 'Export the workbook evidence readers from ingest services',
        acceptanceCriteria: ['the readers are exported'],
        areas: ['api'],
      }),
    );
    const before = listTasks(state.db, lane.project.id).length;
    repeatsTitle = open.title;
    const reworded = await lane.call('propose', {
      opId: 'prereq-reworded-1',
      kind: 'new_task',
      title: 'Land the workbook evidence readers with their ingest service exports',
      body: 'The readers exist; export them from the ingest services.',
      prerequisite: true,
    });
    expect(reworded.json).toMatchObject({ taskId: open.id });
    expect(reworded.json?.['note']).toContain('wait_on_prerequisite');
    expect(listTasks(state.db, lane.project.id)).toHaveLength(before);
  });

  it("refuses a prerequisite that asks for a review by another model, files nothing and says so once, and a blocked report on only the judge's doubt, while one on a refusal goes through", async () => {
    judgeOff = true;
    const lane = await seedSession(['api']);
    const before = listTasks(state.db, lane.project.id).length;
    const refused = await lane.call('propose', {
      opId: 'gap-review-1',
      kind: 'new_task',
      title: 'Obtain the required Fable review',
      body: 'Before merge, obtain the required Fable review of the quarantined Phone Chromium Inbox case and its harness',
      prerequisite: true,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('A review by another model is not work a lane or a task can do');
    expect(refused.text).toContain('Nothing was filed.');
    expect(listTasks(state.db, lane.project.id)).toHaveLength(before);
    const notices = () =>
      listEventsAfter(state.db, 0, 10_000).filter(
        (e) =>
          e.type === EventType.NoticePosted &&
          JSON.stringify(e.data).includes(`capability-refused:${lane.task.id}`),
      );
    expect(notices()).toHaveLength(1);

    // With no judge a report_blocked is never refused: a step that is really blocked still stops.
    const blocked: string[] = [];
    awaySessions.set(lane.session.id, {
      skips: createSkipRecorder(
        { state, log: capturingLogger },
        { workstreamId: lane.workstream.id, sessionId: lane.session.id },
      ),
      taskId: lane.task.id,
      projectId: lane.project.id,
      block: (reason) => blocked.push(reason),
    });
    // A call 10db's judge only doubted names no limit: the run finishes without it and never waits on the builder.
    state.write((ctx) => {
      recordSkip(ctx, {
        workstreamId: lane.workstream.id,
        sessionId: lane.session.id,
        toolName: 'Bash',
        toolUseId: 'tu-doubt',
        callKey: 'doubt',
        summary: 'make test-frontend-e2e ARGS=e2e/accounts.spec.ts',
        kind: SkipKind.Classifier,
        limit: null,
        reason:
          "10db's judge wasn't sure (Reading Secrets, 48% likely), and its second opinion didn't answer",
        source: SkipSource.TendbJudge,
        programKey: 'make test-frontend-e2e',
      });
    });
    const doubted = await lane.call('report_blocked', {
      reason: 'The Playwright check was skipped; I cannot verify the change without it.',
    });
    expect(doubted.json).toMatchObject({ ok: false });
    expect(blocked).toHaveLength(0);
    state.write((ctx) => {
      recordSkip(ctx, {
        workstreamId: lane.workstream.id,
        sessionId: lane.session.id,
        toolName: 'Bash',
        toolUseId: 'tu-gap',
        callKey: 'gap',
        summary: 'make gate',
        kind: SkipKind.SecretRead,
        limit: null,
        reason: 'It reads a secret.',
        source: SkipSource.Guard,
      });
    });
    const report = await lane.call('report_blocked', {
      reason: 'Run make gate and record the browser phase; it was skipped.',
    });
    expect(report.json).toMatchObject({ ok: true });
    expect(blocked).toHaveLength(1);
    expect(notices()).toHaveLength(1);

    // A later session of the same step, after a handoff, is still blocked by what an earlier one skipped.
    const next = await connectSession(lane.workstream.id);
    awaySessions.set(next.session.id, {
      skips: createSkipRecorder(
        { state, log: capturingLogger },
        { workstreamId: lane.workstream.id, sessionId: next.session.id },
      ),
      taskId: lane.task.id,
      projectId: lane.project.id,
      block: (reason) => blocked.push(reason),
    });
    const later = await next.call('report_blocked', { reason: 'make gate was skipped.' });
    expect(later.json).toMatchObject({ ok: true });
  });

  it('holds a prerequisite that needs a Read grant on that card, and starts it once the builder answers', async () => {
    const lane = await seedSession(['api']);
    const folder = join(homedir(), 'Projects', 'agent-os');
    const options = [
      { label: PermissionChoice.AllowProject, description: 'Allow' },
      { label: PermissionChoice.Deny, description: 'Deny' },
    ];
    const card = state.write((ctx) =>
      insertInboxItem(ctx, {
        projectId: lane.project.id,
        kind: 'permission',
        title: `Allow reading ${folder}?`,
        body: 'A session wants to read it.',
        options,
        recommendation: null,
        category: QuestionCategory.Access,
        urgency: Urgency.Normal,
        detail: { toolName: 'Read', summary: folder },
        foldKey: `read:${folder}`,
        targets: [],
      }),
    );
    const filed = await lane.call('propose', {
      opId: 'read-grant-prereq',
      kind: 'new_task',
      title: 'Get a Read grant for ~/Projects/agent-os',
      body: 'The instructions import ~/Projects/agent-os/instructions/AGENTS.md; the task cannot read it.',
      prerequisite: true,
    });
    const prerequisiteId = TaskId.parse(filed.json?.['taskId']);
    const waiting = await lane.call('wait_on_prerequisite', {
      opId: 'read-grant-wait',
      taskId: prerequisiteId,
      why: 'The agent-os instructions are unreadable',
    });
    expect(waiting.json).toMatchObject({ waiting: true });
    expect(waiting.json?.['message']).toContain('until they answer that card');
    // The builder has not answered, so nothing starts and nothing is released.
    expect(startedPrerequisites).toEqual([]);
    expect(state.write((ctx) => releaseAnsweredHolds(ctx))).toEqual([]);

    inbox.answer(card.id, { choice: PermissionChoice.AllowProject });
    expect(state.write((ctx) => releaseAnsweredHolds(ctx))).toEqual([prerequisiteId]);
    expect(state.write((ctx) => releaseAnsweredHolds(ctx))).toEqual([]);
  });

  it('files a prerequisite once, and asks the builder once, filing nothing, for a prerequisite of that prerequisite', async () => {
    const root = await seedSession(['api']);
    const other = await seedSession(['api'], undefined, { project: root.project, title: 'Lane B' });
    const proposalCards = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: root.project.id }).filter(
        (i) => i.kind === 'proposal',
      );
    const prerequisite = (s: Pick<typeof root, 'call'>, opId: string, title: string) =>
      s.call('propose', {
        opId,
        kind: 'new_task',
        title,
        body: 'The readers are committed on another lane that has not landed.',
        prerequisite: true,
      });

    // The first prerequisite is filed; a reworded repeat from another lane attaches to it.
    const tasksAtStart = listTasks(state.db, root.project.id).length;
    const filed = await prerequisite(
      root,
      'chain-link-1',
      'Land AMP-144 workbook evidence readers',
    );
    const filedId = TaskId.parse(filed.json?.['taskId']);
    const link = getTask(state.db, filedId);
    repeatsTitle = link.title;
    const attached = await prerequisite(
      other,
      'chain-link-2',
      'Make the existing evidence readers available',
    );
    expect(attached.json).toMatchObject({ taskId: filedId });
    repeatsTitle = null;

    // The filed task's own lane asks for more: 10db files nothing, asks the builder on one card that a
    // rewording joins, and holds the run on it.
    const ownLane = state.write((ctx) => {
      // Waiting on it takes the prerequisite out of the Icebox, which a run needs to start.
      moveTask(ctx, link.id, { to: null, after: null, before: null });
      return insertWorkstream(ctx, link.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    const linkLane = await connectSession(ownLane.id);
    const blocked: string[] = [];
    awaySessions.set(linkLane.session.id, {
      skips: createSkipRecorder(
        { state, log: capturingLogger },
        { workstreamId: ownLane.id, sessionId: linkLane.session.id },
      ),
      taskId: link.id,
      projectId: root.project.id,
      block: (reason) => blocked.push(reason),
    });
    const first = await prerequisite(
      linkLane,
      'chain-link-3',
      'Recover the failed gate of the owner lane',
    );
    expect(first.json).toMatchObject({ taskId: null });
    expect(first.json?.['note']).toContain("Don't propose or ask for it again");
    const second = await prerequisite(
      linkLane,
      'chain-link-4',
      'Resume the owner gate at its last commit',
    );
    expect(second.json).toMatchObject({ taskId: null });
    // Four prerequisite proposals in all, one task filed, no proposal card and one question.
    expect(listTasks(state.db, root.project.id)).toHaveLength(tasksAtStart + 1);
    expect(proposalCards()).toEqual([]);
    const questions = listInbox(state.db, {
      states: [InboxState.Open],
      projectId: root.project.id,
    }).filter((i) => i.kind === 'question');
    expect(questions).toHaveLength(1);
    expect(blocked).toHaveLength(2);
    const [question] = questions;
    if (question === undefined) throw new Error('no question card');
    expect(unassumedQuestionOf(state.db, ownLane.id, '')?.inboxId).toBe(question.id);

    // The builder's "File It as a Task" files it, and the asking task waits for it.
    inbox.answer(question.id, { choice: 'File It as a Task' });
    const tasks = listTasks(state.db, root.project.id);
    expect(tasks).toHaveLength(tasksAtStart + 2);
    const asked = tasks.find((t) => t.title === 'Recover the failed gate of the owner lane');
    expect(getTask(state.db, link.id).dependsOn).toEqual([asked?.id]);
    // The builder chose the wait, so no card tells them of it: the answered question leaves none open.
    expect(listInbox(state.db, { states: [InboxState.Open], projectId: root.project.id })).toEqual(
      [],
    );
  });

  it('asks the builder, filing nothing, for a prerequisite that repeats a missing path its task names, or that the lane says is the builder’s', async () => {
    const lane = await seedSession(['api']);
    state.write((ctx) => {
      patchTask(ctx, lane.task.id, {
        description: 'The plan at plans/lists/monday-list is detailed by a planning session.',
      });
    });
    const blocked: string[] = [];
    awaySessions.set(lane.session.id, {
      skips: createSkipRecorder(
        { state, log: capturingLogger },
        { workstreamId: lane.workstream.id, sessionId: lane.session.id },
      ),
      taskId: lane.task.id,
      projectId: lane.project.id,
      block: (reason) => blocked.push(reason),
    });
    const questions = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: lane.project.id }).filter(
        (i) => i.kind === 'question',
      );
    const tasksAtStart = listTasks(state.db, lane.project.id).length;

    const repeated = await lane.call('propose', {
      opId: 'monday-list-1',
      kind: 'new_task',
      title: 'Make the Monday-list specification available',
      body: 'Write the plan at plans/lists/monday-list so the producer can be built.',
      prerequisite: true,
    });
    expect(repeated.json).toMatchObject({ taskId: null });
    expect(questions()).toHaveLength(1);
    expect(blocked).toHaveLength(1);

    // Said to be the builder's, it is not filed even unasked as a prerequisite; it joins the open card.
    const builders = await lane.call('propose', {
      opId: 'monday-list-2',
      kind: 'new_task',
      title: 'Decide which accounts the ranked list covers',
      body: 'A product decision only the builder can make.',
      needsBuilder: true,
    });
    expect(builders.json).toMatchObject({ taskId: null });
    expect(questions()).toHaveLength(1);
    expect(blocked).toHaveLength(2);
    expect(listTasks(state.db, lane.project.id)).toHaveLength(tasksAtStart);
  });

  it('replays the AMP-144 prerequisites of 2026-12-02 and files one task and one question where it filed 15', async () => {
    // The owner lane has the readers committed on its lane branch, unlanded; three lanes need them.
    const owner = await seedSession(['api']);
    const project = owner.project;
    const ownerBranch = `10db/lane/${owner.workstream.id.slice(-8)}`;
    state.write((ctx) => {
      patchWorkstream(ctx, owner.workstream.id, null, { laneBranch: ownerBranch });
    });
    const lanes = {
      a: await seedSession(['api'], undefined, { project, title: 'AMP-151 ingest summary' }),
      b: await seedSession(['api'], undefined, { project, title: 'AMP-152 evidence report' }),
      c: await seedSession(['api'], undefined, { project, title: 'AMP-153 workbook export' }),
    };
    const tasksAtStart = listTasks(state.db, project.id).length;
    let n = 0;
    const ask = (s: Pick<typeof owner, 'call'>, title: string, body = 'The readers are needed.') =>
      s.call('propose', {
        opId: `amp-144-${String(++n)}`,
        kind: 'new_task',
        title,
        body,
        prerequisite: true,
      });

    // The first ask names no branch and repeats nothing open, so it is filed: the one task.
    const filed = await ask(
      lanes.a,
      "Land AMP-144's applied workbook evidence readers with their ingest exports",
    );
    const filedId = TaskId.parse(filed.json?.['taskId']);
    // From here the judge reads each rewording as the filed task, as a live judge is asked to.
    repeatsTitle = getTask(state.db, filedId).title;
    const answers = [
      await ask(
        lanes.b,
        'Land the AMP-144 workbook evidence readers with their ingest service exports',
      ),
      await ask(
        lanes.c,
        'Make the existing workbook evidence readers available with their ingest service exports',
      ),
      await ask(lanes.a, 'Land workbook evidence readers and export them from ingest services'),
      await ask(lanes.b, 'Export the AMP-144 evidence readers from the ingest services'),
      await ask(
        lanes.c,
        'Recover the failed managed gate for the existing AMP-144 owner lane',
        `The readers are committed on ${ownerBranch}.`,
      ),
      await ask(lanes.a, `Route integration to the owner of ${ownerBranch}`),
      await ask(
        lanes.b,
        'Land the workbook evidence readers',
        `Commit 40281d5f2 on ${ownerBranch} has them.`,
      ),
    ];
    // Rewordings attach to the filed task; asks that name the owner's branch attach to the owner.
    expect(answers.map((a) => a.json?.['taskId'])).toEqual([
      ...Array<TaskId>(4).fill(filedId),
      ...Array<TaskId>(3).fill(owner.task.id),
    ]);

    // The filed task's own lane can't land another lane's branch, and asks for more as it did that day.
    const ownLane = state.write((ctx) => {
      moveTask(ctx, filedId, { to: null, after: null, before: null });
      return insertWorkstream(ctx, filedId, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    const link = await connectSession(ownLane.id);
    // Its task is itself a prerequisite 10db filed, so each ask goes to the builder on one card.
    await ask(link, 'Recover the failed managed gate for the existing AMP-144 owner lane');
    for (const title of [
      'Resume the existing AMP-144 owner gate at 2bcd55ac0',
      'Link this task to the existing owner of the evidence readers lane',
      'Resolve the owner of the evidence readers commit in the 10db task registry',
      'Land the evidence readers the owner lane committed',
      'Integrate the owner lane before this task',
      'Make the owner lane land the workbook readers',
    ])
      await ask(link, title);

    // Fifteen asks, as on the day; the day filed fifteen tasks.
    expect(n).toBe(15);
    expect(listTasks(state.db, project.id).length - tasksAtStart).toBe(1);
    const open = listInbox(state.db, { states: [InboxState.Open], projectId: project.id });
    expect(open.filter((i) => i.kind === 'proposal')).toEqual([]);
    expect(open.filter((i) => i.kind === 'question')).toHaveLength(1);
  });

  it('replays the Ampsio writer fence of 2026-12-06 with no judge: one task, and one card for a repeated optional ask', async () => {
    judgeOff = true;
    const lane = await seedSession(['api']);
    const proposalCards = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: lane.project.id }).filter(
        (i) => i.kind === 'proposal',
      );
    const tasksAtStart = listTasks(state.db, lane.project.id).length;
    const ask = (opId: string, title: string, prerequisite: boolean) =>
      lane.call('propose', {
        opId,
        kind: 'new_task',
        title,
        body: 'One firm’s write must not fail another firm’s protected page.',
        kinds: ['security'],
        prerequisite,
      });

    const filed = await ask(
      'writer-fence-1',
      'Establish complete tenant-scoped protected-write fence',
      true,
    );
    const id = TaskId.parse(filed.json?.['taskId']);
    expect(getTask(state.db, id).kinds.map((k) => k.key)).toContain('security');
    for (const [opId, title] of [
      ['writer-fence-2', 'Establish complete tenant-scoped protected dependency writer fence'],
      ['writer-fence-3', 'Establish complete tenant-scoped native dependency writer fence'],
    ] as const) {
      const again = await ask(opId, title, true);
      expect(again.json).toMatchObject({ taskId: id });
      expect(again.json?.['note']).toContain(`wait_on_prerequisite with taskId ${id}`);
    }
    expect(listTasks(state.db, lane.project.id)).toHaveLength(tasksAtStart + 1);
    expect(proposalCards()).toEqual([]);

    await ask('audit-key-1', 'Rotate the audit log signing key', false);
    const reworded = await ask('audit-key-2', 'Rotate the audit log signing key nightly', false);
    expect(reworded.json?.['note']).toContain('You already proposed this work');
    expect(proposalCards()).toHaveLength(1);

    // The optional ask turns out to be needed: it is filed, and its card closes with it.
    const needed = await ask('audit-key-3', 'Rotate the audit log signing key', true);
    expect(needed.json?.['taskId']).toEqual(expect.stringMatching(/^tsk_/));
    expect(proposalCards()).toEqual([]);
  });

  it('files the prerequisite a lane question names, and waits on it, when its choice is picked', async () => {
    const lane = await seedSession(['api']);
    awaySessions.set(lane.session.id, {
      skips: createSkipRecorder(
        { state, log: capturingLogger },
        { workstreamId: lane.workstream.id, sessionId: lane.session.id },
      ),
      taskId: lane.task.id,
      projectId: lane.project.id,
      block: () => undefined,
    });
    const questions = () =>
      listInbox(state.db, { states: [InboxState.Open], projectId: lane.project.id }).filter(
        (i) => i.kind === 'question',
      );
    const tasksAtStart = listTasks(state.db, lane.project.id).length;
    const title = 'Add a tenant-scoped write fence';
    const ask = {
      category: QuestionCategory.Engineering,
      topic: 'Write fence',
      question: 'This needs a tenant-scoped write fence first. Create it?',
      options: [
        { label: 'Create prerequisite', description: 'File the fence as its own task' },
        { label: 'Park this task', description: 'Leave it' },
        { label: 'Park the task', description: 'Leave it' },
      ],
    };

    // A choice that says it creates a prerequisite has to say which.
    const unnamed = await lane.call('ask_human', {
      ...ask,
      opId: 'fence-ask-0',
      oneWayDoor: true,
    });
    expect(unnamed.isError).toBe(true);
    expect(questions()).toEqual([]);

    const prerequisite = {
      option: 'Create prerequisite',
      title,
      description: 'One firm’s write must not fail another firm’s page.',
    };
    await lane.call('ask_human', { ...ask, opId: 'fence-ask-1', oneWayDoor: true, prerequisite });
    const [card] = questions();
    if (card === undefined) throw new Error('no question card');
    expect(card.options.map((o) => o.label)).toEqual(['Create prerequisite', 'Park the task']);
    expect(listTasks(state.db, lane.project.id)).toHaveLength(tasksAtStart);

    inbox.answer(card.id, { choice: 'Create prerequisite' });
    const dependsOn = getTask(state.db, lane.task.id).dependsOn;
    expect(dependsOn.map((id) => getTask(state.db, id).title)).toEqual([title]);
    expect(startedPrerequisites).toEqual(dependsOn);
    // The run ending without having read the answer files no task to change its work.
    state.write((ctx) => {
      fileUnheldAnswers(ctx, lane.workstream.id);
    });
    expect(listTasks(state.db, lane.project.id)).toHaveLength(tasksAtStart + 1);

    // Assumed, the task exists at once and the lane is told to wait on it.
    const assumed = await lane.call('ask_human', {
      ...ask,
      opId: 'fence-ask-2',
      question: 'The audit trail needs a signing key first. Create it?',
      assume: 'Create prerequisite',
      undo: 'Remove the task',
      prerequisite: { ...prerequisite, title: 'Rotate the audit log signing key' },
    });
    const filed = listTasks(state.db, lane.project.id).find(
      (t) => t.title === 'Rotate the audit log signing key',
    );
    expect(assumed.json?.['note']).toContain(`wait_on_prerequisite with taskId ${filed?.id ?? ''}`);
    expect(filed).toBeDefined();

    // Parking can't be the assumption: the lane would be told to go on and nothing would be parked.
    const parked = await lane.call('ask_human', {
      ...ask,
      opId: 'fence-ask-3',
      question: 'The export needs its schema settled. Carry on?',
      options: [
        { label: 'Use the old schema', description: 'Keep going' },
        { label: 'Park this task', description: 'Leave it' },
      ],
      assume: 'Park this task',
      undo: 'Nothing to undo',
    });
    expect(parked.isError).toBe(true);
  });

  it('tells a prerequisite that names the lane branch of a cancelled task so, and files nothing', async () => {
    const owner = await seedSession(['api']);
    const ownerBranch = `10db/lane/${owner.workstream.id.slice(-8)}`;
    state.write((ctx) => {
      patchWorkstream(ctx, owner.workstream.id, null, { laneBranch: ownerBranch });
      setTaskStatus(ctx, owner.task.id, TaskStatus.Cancelled);
    });
    const asker = await seedSession(['api'], undefined, {
      project: owner.project,
      title: 'AMP-151 ingest summary',
    });
    const tasksAtStart = listTasks(state.db, owner.project.id).length;

    const answer = await asker.call('propose', {
      opId: 'cancelled-owner-1',
      kind: 'new_task',
      title: 'Land the evidence readers',
      body: `The readers are committed on ${ownerBranch}.`,
      prerequisite: true,
    });

    expect(answer.json).toMatchObject({ taskId: owner.task.id });
    expect(answer.json?.['note']).toContain('was cancelled');
    expect(listTasks(state.db, owner.project.id)).toHaveLength(tasksAtStart);
  });
});

describe('what a lane may file by itself', () => {
  it('files a problem only for a harm it can show, and counts only what it filed', async () => {
    const lane = await seedSession(['api']);
    const atStart = listTasks(state.db, lane.project.id).length;
    const filedNow = () => listTasks(state.db, lane.project.id).length - atStart;
    const file = (opId: string, more: Readonly<Record<string, string>>) =>
      lane.call('file_follow_up', {
        opId,
        title: `The import keeps every row ${opId}`,
        description: 'Start in src/api/import.ts.',
        ...more,
      });

    // More calls than a step may file: one that files nothing is not counted.
    for (let i = 0; i <= MAX_FOLLOW_UPS; i += 1) {
      const answer = await file(`bar-none-${String(i)}`, i % 2 === 0 ? {} : { harm: 'none' });
      expect(answer.json).toMatchObject({ taskId: null });
      expect(answer.json?.['note']).toContain('10db filed nothing');
    }
    const unshown = await file('bar-unshown', { harm: 'lost_work' });
    expect(unshown.isError).toBe(true);
    expect(unshown.text).toContain('evidence');
    expect(filedNow()).toBe(0);

    const evidence = 'Importing a file of 3 rows stores 2; seen in the gate output.';
    const filed = await file('bar-shown', { harm: 'lost_work', evidence });
    const task = getTask(state.db, TaskId.parse(filed.json?.['taskId']));
    expect(task.description).toContain(evidence);
    expect(filedNow()).toBe(1);
    const filedBy = (id: string) =>
      listEventsAfter(state.db, 0, 10_000).find(
        (e) => e.type === EventType.TaskCreated && e.entityId === id,
      )?.data['filedBy'];
    expect(filedBy(task.id)).toBe(TaskFiledBy.FollowUp);

    // What the builder asked for needs no harm and is theirs, but only in words they really wrote.
    const asked = { builderAsked: 'File the  rename as a follow-up' };
    expect((await file('bar-claimed', asked)).isError).toBe(true);
    // An agent's answer on the task, or a message marked as an agent's, holds the words and is not the builder's.
    const words = 'Looks good. File the rename as a follow-up, please.';
    const { item } = inbox.ask({
      projectId: lane.project.id,
      workstreamId: lane.workstream.id,
      sessionId: lane.session.id,
      kind: 'question',
      title: 'Anything else?',
      body: 'Anything else?',
      options: [{ label: 'Yes', description: 'See the note' }],
      recommendation: null,
      category: QuestionCategory.Other,
      urgency: 'normal',
      detail: null,
      signal: new AbortController().signal,
    });
    inbox.answer(item.id, { choice: 'Yes', note: words }, Answerer.Agent);
    state.write((ctx) =>
      insertBuilderMessage(ctx, lane.task.id, { body: fromAgent(words), files: [] }),
    );
    expect((await file('bar-agent', asked)).isError).toBe(true);
    state.write((ctx) => insertBuilderMessage(ctx, lane.task.id, { body: words, files: [] }));
    const theirs = TaskId.parse((await file('bar-asked', asked)).json?.['taskId']);
    expect(filedBy(theirs)).toBeUndefined();
    expect(filedNow()).toBe(2);

    const proposal = { kind: 'new_task', title: 'Reword the import note', body: 'It is unclear.' };
    const dropped = await lane.call('propose', { ...proposal, opId: 'bar-propose' });
    expect(dropped.json).toMatchObject({ taskId: null });
    expect(dropped.json?.['note']).toContain('10db filed nothing');
    // The question above is the only card: filing raises none.
    expect(listInbox(state.db, { projectId: lane.project.id }).map((c) => c.id)).toEqual([item.id]);
    expect(filedNow()).toBe(2);
  });
});

describe('a QA step on a change that could show on a page', () => {
  const APP = 'http://127.0.0.1:8801';

  it('is not approved with no page story unless it says why, and asks once for a story that has not passed', async () => {
    const project = seedProject(base, {
      repoPath: repo.path,
      areas: [{ name: 'api', globs: ['src/api/**'], role: AreaRole.Page, route: '/' }],
    });
    state.write((ctx) => patchProject(ctx, project.id, { appUrl: AppUrl.parse(APP) }));
    const qa = await seedSession(['api'], undefined, { project, title: 'Alpha' });
    state.write((ctx) => {
      const step = currentStep(getWorkstreamRow(ctx.tx, qa.workstream.id));
      patchWorkstream(ctx, qa.workstream.id, null, {
        steps: [{ ...step, role: StepRole.Qa, tools: ToolAccess.ReadOnly }],
      });
    });
    mkdirSync(join(repo.path, 'src', 'api'), { recursive: true });
    writeFileSync(join(repo.path, 'src', 'api', 'merge.ts'), 'export const merged = true;\n');
    const approve = { summary: 'Every criterion is met.', verdict: 'approve' };
    const result = () => currentStep(getWorkstreamRow(base.db, qa.workstream.id)).result;
    const recorded = () => result()?.summary;

    const refused = await qa.call('complete_step', { opId: 'complete-bare', ...approve });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('report_pages');
    expect(recorded()).toBeUndefined();

    // Nothing changed on screen and no story can show it are two answers; a call gives one.
    const both = await qa.call('complete_step', {
      opId: 'complete-both',
      ...approve,
      noPageStory: 'Only a log line changed.',
      nothingChanged: 'A file moved.',
    });
    expect(both.isError).toBe(true);
    expect(recorded()).toBeUndefined();

    await qa.call('complete_step', {
      opId: 'complete-why',
      ...approve,
      noPageStory: 'Only a log line changed.',
    });
    expect(recorded()).toBe('Every criterion is met.\n\nNo page story: Only a log line changed.');
    expect(result()?.pageAnswer).toBe('waived');

    await qa.call('complete_step', {
      opId: 'complete-same',
      ...approve,
      nothingChanged: 'A file moved.',
    });
    expect(recorded()).toBe('Every criterion is met.\n\nNothing changed on screen: A file moved.');
    expect(result()?.pageAnswer).toBe('unchanged');

    const late = await qa.call('report_pages', { opId: 'pages-late', routes: ['/'] });
    expect(late.json).toMatchObject({ accepted: ['/'], needsStory: ['/'] });
    const named = await qa.call('report_pages', {
      opId: 'pages-shown',
      routes: ['/'],
      stories: [
        {
          route: '/',
          steps: [
            { action: 'click', target: { text: 'Merge' }, caption: 'Merge' },
            { action: 'wait_for', target: { text: 'Merged' }, caption: 'It is merged' },
          ],
        },
      ],
    });
    expect(named.text).toContain('"accepted":["/"]');
    expect(named.json).toMatchObject({ needsStory: [] });
    // A rehearsal still running has not spent the one correction: QA waits for its result.
    awaitRehearsals = () => Promise.resolve(false);
    const early = await qa.call('complete_step', { opId: 'complete-early', ...approve });
    expect(early.isError).toBe(true);
    expect(early.text).toContain('still running');
    // It then fails, and that failed step is what QA is told once, so it can correct the story.
    awaitRehearsals = () => {
      const [report] = listTaskPageReports(base.db, {
        taskId: qa.task.id,
        workstreamId: qa.workstream.id,
      });
      if (report?.storyAt == null) throw new Error('no story was stored');
      const { id: reportId, storyAt } = report;
      state.write((ctx) =>
        keepStoryRehearsal(ctx, {
          reportId,
          rehearsal: {
            storyAt,
            outcome: RehearsalOutcome.Failed,
            steps: [{ step: 1, ok: false, landed: '/', why: null }],
            why: null,
            at: state.now(),
          },
        }),
      );
      return Promise.resolve(true);
    };
    const asked = await qa.call('complete_step', { opId: 'complete-failed', ...approve });
    expect(asked.isError).toBe(true);
    expect(asked.text).toContain('failed at step 1');
    // Asked once: the next call records.
    const approved = await qa.call('complete_step', { opId: 'complete-shown', ...approve });
    expect(approved.isError).toBe(false);
    expect(recorded()).toBe('Every criterion is met.');
    expect(result()?.pageAnswer).toBeUndefined();
  });
});
