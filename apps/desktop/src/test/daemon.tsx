import {
  AccountId,
  AdmissionDto,
  AgentOsStatus,
  ConversationId,
  EventsHead,
  BandTrialView,
  KeepAwakeStatus,
  LanePermissionsDto,
  InboxDelegationDto,
  OffsiteBackupStatus,
  PicturesStatusDto,
  ProjectId,
  PlanRecordDto,
  PROTOCOL_VERSION,
  SelfUpdateStatusDto,
  StepRole,
  SystemCheckDto,
  TaskScreensDto,
} from '@10db/contracts';
import { CodeHighlightAdapterProvider } from '@mantine/code-highlight';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render } from '@testing-library/react';
import { delay, http, HttpResponse, ws, type HttpHandler, type WebSocketHandler } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactElement, ReactNode } from 'react';
import { App } from '../app';
import { shikiAdapter } from '../conversation/shiki';
import type { ConnectionResolver, DaemonConnection } from '../daemon/connection';
import { DaemonProvider, type DaemonIntervals } from '../daemon/provider';
import { DaemonQueryClient } from '../daemon/query-client';
import { createAppRouter, type AppRouter } from '../router';
import type { ShellStartupReader } from '../startup/startup-steps';
import { cssVariablesResolver, theme } from '../theme';
import { DEFAULT_ACCOUNT } from './account-fixtures';
import { folderDto } from './folder-fixtures';
import { githubStatusDto } from './github-fixtures';
import { modelMeasuresDto, rolePickDto, rolePicksDto } from './model-fixtures';
import { playbookDto } from './playbook-fixtures';
import { projectViewDto } from './fixtures';
import { conversationDto } from './conversation-fixtures';
import { BUILDER_PERSON, slackConnection } from './people-fixtures';

/** The daemon every UI test talks to, through MSW. */
export const TEST_CONNECTION: DaemonConnection = {
  url: 'http://127.0.0.1:4999',
  token: 'test-token',
};

/** Shared MSW server; `setup.ts` starts it with `onUnhandledFrame: 'error'`. */
export const server = setupServer();

/** The test daemon's event stream. */
export const eventStream = ws.link('ws://127.0.0.1:4999/events/stream');

export function daemonUrl(path: string, base: string = TEST_CONNECTION.url): string {
  return `${base}${path}`;
}

/** The one project a healthy test daemon has; an empty list would show the first run instead of the app. */
const BASE_PROJECT = projectViewDto();

const STARTED_AT = '2026-10-13T12:00:00.000Z';

/** A healthy, empty daemon. Tests put their own handlers first with `server.use(mine, ...baseHandlers())`. */
export function baseHandlers(
  opts: { readonly headSeq?: number; readonly url?: string } = {},
): (HttpHandler | WebSocketHandler)[] {
  const base = opts.url ?? TEST_CONNECTION.url;
  return [
    http.get(daemonUrl('/health', base), () =>
      HttpResponse.json({ status: 'ok', protocolVersion: PROTOCOL_VERSION, startedAt: STARTED_AT }),
    ),
    http.post(daemonUrl('/events/ticket', base), () =>
      HttpResponse.json({ ticket: 'test-ticket', expiresAt: '2026-10-13T12:00:30.000Z' }),
    ),
    http.get(daemonUrl('/events/head', base), () =>
      HttpResponse.json(EventsHead.parse({ seq: opts.headSeq ?? 0 })),
    ),
    // The window waits for a screen to draw for Plan (Shape spec §5.5); the daemon holds the ask open
    // while none is wanted, and none is.
    http.post(daemonUrl('/screens/claim', base), async () => {
      await delay('infinite');
      return new HttpResponse(null, { status: 204 });
    }),
    // Plan's measures read the daemon's own log; nothing measured yet.
    http.get(daemonUrl('/shape-measures', base), () =>
      HttpResponse.json({
        sizing: {
          n: 0,
          within: 0,
          buckets: {
            S: { n: 0, within: 0 },
            M: { n: 0, within: 0 },
            L: { n: 0, within: 0 },
            XL: { n: 0, within: 0 },
          },
          overrides: 0,
        },
        questions: { converted: { tasks: 0, cards: 0 }, other: { tasks: 0, cards: 0 } },
        shadow: [],
      }),
    ),
    http.get(daemonUrl('/accounts', base), () => HttpResponse.json([DEFAULT_ACCOUNT])),
    http.get(daemonUrl('/accounts/pauses', base), () => HttpResponse.json([])),
    // Settings › Integrations reads gh's login; signed in, no Sign In running.
    http.get(daemonUrl('/github', base), () => HttpResponse.json(githubStatusDto())),
    http.get(daemonUrl('/projects', base), () => HttpResponse.json([BASE_PROJECT])),
    http.get(daemonUrl('/projects/:projectId/batches', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/projects/:projectId/tasks', base), () => HttpResponse.json([])),
    // A principle proposal's Inbox card reads its proposal; none pending.
    http.get(daemonUrl('/projects/:projectId/proposals', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/projects/:projectId/goals', base), () =>
      HttpResponse.json({ goals: [], ungrouped: null }),
    ),
    http.get(daemonUrl('/projects/:projectId/human-touch', base), () =>
      HttpResponse.json({ days: [] }),
    ),
    http.get(daemonUrl('/projects/:projectId/card-types', base), () =>
      HttpResponse.json({ types: [] }),
    ),
    http.get(daemonUrl('/projects/:projectId/rigor-figures', base), () =>
      HttpResponse.json({ period: 14, rows: [], judgeOverride: null }),
    ),
    http.get(daemonUrl('/projects/:projectId/acceptance-figures', base), () =>
      HttpResponse.json({
        days: 7,
        completed: 0,
        sentBack: 0,
        sentToYou: 0,
        rows: { completed: [], sentBack: [], sentToYou: [] },
        checking: { on: true },
      }),
    ),
    // The nav lists the project's conversations on every screen.
    http.get(daemonUrl('/projects/:projectId/shapes', base), () => HttpResponse.json([])),
    // Settings › General reads the project's Jev opt-in (Shape spec §9); off, as for every project.
    http.get(daemonUrl('/projects/:projectId/shape-jev', base), () =>
      HttpResponse.json({ enabled: false }),
    ),
    // and the one-way paths that force a spec (§7); none set.
    http.get(daemonUrl('/projects/:projectId/one-way-paths', base), () =>
      HttpResponse.json({ paths: [] }),
    ),
    // and the size up to which a lane's proposal is filed to the Icebox without a card.
    http.get(daemonUrl('/projects/:projectId/small-proposal-limit', base), () =>
      HttpResponse.json({ limit: 1200 }),
    ),
    // Settings › Areas and hazards lists what 10db added to the hazards by itself; nothing yet.
    http.get(daemonUrl('/projects/:projectId/hazard-assessment', base), () =>
      HttpResponse.json({ additions: [], assessedAt: null, commit: null, pendingRemovals: 0 }),
    ),
    // The model list the task drawer reads; none yet.
    http.get(daemonUrl('/models', base), () => HttpResponse.json([])),
    // and what each account offers, which an account's tier overrides read; none yet.
    http.get(daemonUrl('/models/offers', base), () => HttpResponse.json([])),
    // Settings › Playbook and a project's Playbook read the playbook, the kinds, the personas and what
    // each cell resolves to; 10db's defaults, no kinds and nothing chosen.
    http.get(daemonUrl('/playbook', base), () => HttpResponse.json(playbookDto())),
    http.get(daemonUrl('/projects/:projectId/playbook', base), () =>
      HttpResponse.json(playbookDto()),
    ),
    http.get(daemonUrl('/playbook/move-report', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/kinds', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/personas', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/models/picks', base), ({ request }) =>
      HttpResponse.json(
        rolePicksDto(
          AccountId.parse(new URL(request.url).searchParams.get('account')),
          Object.values(StepRole).map((role) => rolePickDto({ role })),
        ),
      ),
    ),
    // A model's drawer asks for its stored OpenRouter rows; none yet.
    http.get(daemonUrl('/models/measures', base), () => HttpResponse.json(modelMeasuresDto())),
    // A goal's and a task's drawer ask which conversation made them (Shape spec §12); none did.
    http.get(daemonUrl('/goals/:goalId/shape', base), () => HttpResponse.json({ shapeId: null })),
    http.get(daemonUrl('/tasks/:taskId/shape', base), () => HttpResponse.json({ shapeId: null })),
    // and whether the judge put it in one pull request with another; it did not.
    http.get(daemonUrl('/tasks/:taskId/open-checks', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/tasks/:taskId/ship-together', base), () => HttpResponse.json(null)),
    // A task's drawer asks what its lane got of a Plan; a task filed by hand has none.
    http.get(daemonUrl('/tasks/:taskId/plan-context', base), () =>
      HttpResponse.json({ context: null, packed: null, checks: [] }),
    ),
    // A Plan conversation reads its conversation: idle, holding the items its fixture gave, streaming nothing.
    http.get(daemonUrl('/conversations/:conversationId', base), ({ params }) =>
      HttpResponse.json(conversationDto({ id: ConversationId.parse(params['conversationId']) })),
    ),
    http.get(daemonUrl('/conversations/:conversationId/items', base), () =>
      HttpResponse.json({ items: [], nextAfterSeq: null }),
    ),
    http.get(daemonUrl('/conversations/:conversationId/live', base), ({ params }) =>
      HttpResponse.json({
        conversationId: params['conversationId'],
        items: [],
        waitingForFolder: false,
      }),
    ),
    // A conversation asks for its Plan's record, to offer the Record; a conversation holds none.
    http.get(daemonUrl('/shapes/:shapeId/record', base), ({ params }) =>
      HttpResponse.json(
        PlanRecordDto.parse({
          shapeId: params['shapeId'],
          projectId: BASE_PROJECT.id,
          title: 'Board polish',
          importedAt: null,
          origin: null,
          documents: [],
          counts: { decisions: 0, evidence: 0, reviews: 0, questions: 0, tasks: 0 },
        }),
      ),
    ),
    // A task's thread and drawer show its pictures of the app; none taken.
    http.get(daemonUrl('/tasks/:taskId/screens', base), ({ params }) =>
      HttpResponse.json(
        TaskScreensDto.parse({ taskId: params['taskId'], screens: [], fromGoal: [] }),
      ),
    ),
    // Settings › General says how the browser for pictures stands; off until a project needs it.
    http.get(daemonUrl('/projects/:projectId/pictures', base), () =>
      HttpResponse.json(
        PicturesStatusDto.parse({ browser: { state: 'off', problem: null }, signIn: null }),
      ),
    ),
    http.get(daemonUrl('/workstreams', base), () => HttpResponse.json([])),
    // A run read on its own, for the steps the list leaves out; none until a test gives one.
    http.get(daemonUrl('/workstreams/:id', base), () =>
      HttpResponse.json({ error: 'not_found' }, { status: 404 }),
    ),
    http.get(daemonUrl('/inbox', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/inbox/page', base), ({ request }) => {
      const params = new URL(request.url).searchParams;
      return HttpResponse.json({
        items: [],
        rows: [],
        next: null,
        total: 0,
        page: 1,
        pageSize: Number(params.get('pageSize') ?? '25'),
      });
    }),
    http.get(daemonUrl('/activity/page', base), () => HttpResponse.json({ rows: [], next: null })),
    // The sidebar and the Workbench read every project's live pass; none is open.
    http.get(daemonUrl('/passes', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/settings/self-update', base), () =>
      HttpResponse.json(
        SelfUpdateStatusDto.parse({
          enabled: false,
          isDefault: true,
          runningCommit: null,
          availableCommit: null,
          readyCommit: null,
          installRequested: false,
          updatedTo: null,
          notInstalling: null,
          waitMinutes: 15,
          waitingSince: null,
          draining: false,
          drainingSince: null,
          midSession: { working: 0, steps: [], waitingOnCard: 0, batches: 0, jobs: 0, shapes: [] },
          blocker: null,
        }),
      ),
    ),
    http.get(daemonUrl('/status', base), () => HttpResponse.json({ lines: [], busy: null })),
    http.get(daemonUrl('/admission', base), () =>
      HttpResponse.json(
        AdmissionDto.parse({
          holds: [],
          freeBytes: null,
          diskFloorBytes: 20_000_000_000,
          memory: { pressure: null, engineFreeBytes: null, floorBytes: 2_000_000_000 },
          lanesRunning: 0,
          machineLaneCap: 4,
        }),
      ),
    ),
    http.get(daemonUrl('/settings/keep-awake', base), () =>
      HttpResponse.json(KeepAwakeStatus.parse({ mode: 'while_running', active: false })),
    ),
    http.get(daemonUrl('/settings/band-trial', base), () =>
      HttpResponse.json(
        BandTrialView.parse({
          arms: (['control', 'a', 'c'] as const).map((arm) => ({
            arm,
            share: 1 / 3,
            crossed: 0,
            costPerTask: null,
            firstPassRate: null,
            verdict: 'cant_tell',
          })),
          looks: { a: 0, c: 0 },
        }),
      ),
    ),
    http.get(daemonUrl('/settings/missing-repos', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/settings/offsite-backup', base), () =>
      HttpResponse.json(
        OffsiteBackupStatus.parse({
          folder: null,
          found: [],
          notesFolder: '/Users/builder/Agents/notes',
          last: null,
        }),
      ),
    ),
    http.get(daemonUrl('/settings/agent-os', base), () =>
      HttpResponse.json(
        AgentOsStatus.parse({
          folder: '/Users/builder/Projects/agent-os',
          state: 'not_found',
          principles: 0,
        }),
      ),
    ),
    http.get(daemonUrl('/settings/sessions', base), () =>
      HttpResponse.json({ notifyReplies: true }),
    ),
    http.get(daemonUrl('/chats', base), () => HttpResponse.json([])),
    // Your folder is free, on `main`.
    http.get(daemonUrl('/projects/:projectId/folder', base), ({ params }) =>
      HttpResponse.json(folderDto({ projectId: ProjectId.parse(params['projectId']) })),
    ),
    http.get(daemonUrl('/settings/lane-permissions', base), () =>
      HttpResponse.json(LanePermissionsDto.parse({ autoMode: true })),
    ),
    http.get(daemonUrl('/settings/inbox-delegation', base), () =>
      HttpResponse.json(InboxDelegationDto.parse({ delegation: null })),
    ),
    http.get(daemonUrl('/system', base), () =>
      HttpResponse.json(
        SystemCheckDto.parse({
          loginEnv: { source: 'login_shell', warning: null },
          claudeCode: { verifiedOn: '2.1.302', warning: null },
          codex: { verifiedOn: '0.154.0', warning: null },
          tools: [
            {
              name: 'claude',
              path: '/usr/local/bin/claude',
              version: '2.1.299 (Claude Code)',
              required: true,
            },
            { name: 'git', path: '/usr/bin/git', version: 'git version 2.50.0', required: true },
            { name: 'docker', path: null, version: null, required: false },
          ],
        }),
      ),
    ),
    // People, Integrations, the Inbox and Question Routing read who the builder can ask and how Slack stands.
    http.get(daemonUrl('/people', base), () => HttpResponse.json([BUILDER_PERSON])),
    http.get(daemonUrl('/slack', base), () => HttpResponse.json(slackConnection())),
    http.get(daemonUrl('/stakeholders/timers', base), () =>
      HttpResponse.json({ remindAfterHours: 4, returnAfterHours: 8 }),
    ),
    http.get(daemonUrl('/projects/:projectId/routing-rules', base), () => HttpResponse.json([])),
    http.get(daemonUrl('/tasks/:taskId/question-routes', base), () => HttpResponse.json([])),
    // Sockets connect and stay quiet unless a test adds its own connection listener.
    eventStream.addEventListener('connection', () => undefined),
  ];
}

export interface RenderOptions {
  readonly resolve?: ConnectionResolver;
  readonly intervals?: DaemonIntervals;
  /** What the desktop shell says about the daemon's start; a browser has none. */
  readonly readShell?: ShellStartupReader;
}

const resolveTest: ConnectionResolver = () => Promise.resolve(TEST_CONNECTION);

function testQueryClient(): QueryClient {
  return new DaemonQueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

/** The whole app (shell, router, daemon provider) at `path`. */
export function renderApp(
  path = '/',
  opts: RenderOptions = {},
): { router: AppRouter; queryClient: QueryClient } {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  const queryClient = testQueryClient();
  render(
    <App
      router={router}
      queryClient={queryClient}
      resolve={opts.resolve ?? resolveTest}
      {...(opts.intervals ? { intervals: opts.intervals } : {})}
    />,
  );
  return { router, queryClient };
}

/** One component inside the providers, without the router or shell; `rerender` keeps the providers. */
export function renderWithDaemon(
  ui: ReactElement,
  opts: RenderOptions = {},
): { queryClient: QueryClient; rerender: (ui: ReactElement) => void } {
  const queryClient = testQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="dark"
    >
      <CodeHighlightAdapterProvider adapter={shikiAdapter}>
        <QueryClientProvider client={queryClient}>
          <DaemonProvider
            resolve={opts.resolve ?? resolveTest}
            {...(opts.intervals ? { intervals: opts.intervals } : {})}
            {...(opts.readShell ? { readShell: opts.readShell } : {})}
          >
            {children}
          </DaemonProvider>
        </QueryClientProvider>
      </CodeHighlightAdapterProvider>
    </MantineProvider>
  );
  const { rerender } = render(ui, { wrapper });
  return { queryClient, rerender };
}

/**
 * One component inside the providers and a router of its own at `/`, for a view that talks to the
 * daemon and links elsewhere in the app; following a link changes the router's location only.
 */
export async function renderWithDaemonAndRouter(ui: ReactElement, opts: RenderOptions = {}) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(() => router.load());
  const { queryClient } = renderWithDaemon(<RouterProvider router={router} />, opts);
  return { queryClient, router };
}
