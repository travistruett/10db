import type { Page } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';

const ImportBody = z.object({
  issues: z.array(z.object({ id: z.string(), criteria: z.array(z.string()).optional() })),
  park: z.boolean(),
});

/** An issue as the faked Linear list answers it; every title and name is made up. */
export interface FakeIssue {
  readonly id: string;
  readonly key: string;
  readonly title: string;
  readonly status?: { readonly name: string; readonly type: string };
  readonly project?: string | null;
  readonly milestone?: string | null;
  readonly labels?: readonly string[];
  readonly assignee?: string | null;
  readonly blockedBy?: readonly string[];
  readonly parentKey?: string | null;
  readonly openSubIssues?: number;
  readonly criteria?: readonly string[];
  readonly taskId?: string | null;
}

const TODO = { name: 'Todo', type: 'unstarted' } as const;
const BACKLOG = { name: 'Backlog', type: 'backlog' } as const;
const STARTED = { name: 'In Progress', type: 'started' } as const;

function rowOf(issue: FakeIssue, at: number) {
  const named = (name: string | null | undefined) =>
    name === null || name === undefined ? null : { id: `id-${name}`, name };
  return {
    id: issue.id,
    key: issue.key,
    title: issue.title,
    url: `https://linear.app/sample/issue/${issue.key}`,
    status: issue.status ?? (at % 3 === 0 ? TODO : BACKLOG),
    labels: [...(issue.labels ?? [])],
    project: named(issue.project),
    milestone: named(issue.milestone),
    parentKey: issue.parentKey ?? null,
    openSubIssues: issue.openSubIssues ?? 0,
    subIssuesMore: false,
    assignee: named(issue.assignee),
    assignedToKeyOwner: issue.assignee === 'Sam Sample',
    blockedBy: [...(issue.blockedBy ?? [])],
    taskId: issue.taskId ?? null,
    why: '',
    criteria: [...(issue.criteria ?? [])],
    createdAt: new Date(Date.UTC(2026, 0, 1) - at * 60_000).toISOString(),
  };
}

/** A small list that shows every mark. */
export function sampleIssues(onBoardTask: string | null): FakeIssue[] {
  return [
    {
      id: 'a1',
      key: 'SMP-12',
      title: 'Show the sample report on the first page',
      milestone: 'Sample launch',
      criteria: ['The sample report opens', 'It lists three rows'],
    },
    {
      id: 'a2',
      key: 'SMP-13',
      title: 'Send the sample digest every Monday',
      milestone: 'Sample launch',
      blockedBy: ['SMP-12'],
      criteria: ['A digest arrives on Monday'],
    },
    {
      id: 'a3',
      key: 'SMP-14',
      title: 'Choose the sample colors',
      milestone: 'Sample launch',
      labels: ['Needs Decision'],
    },
    {
      id: 'a4',
      key: 'SMP-15',
      title: 'Sample parent with many parts',
      milestone: 'Sample polish',
      status: STARTED,
      openSubIssues: 3,
      criteria: ['All parts are done'],
    },
    {
      id: 'a5',
      key: 'SMP-16',
      title: 'First part of the sample parent',
      milestone: 'Sample polish',
      parentKey: 'SMP-15',
      criteria: ['Part one works'],
    },
    {
      id: 'a6',
      key: 'SMP-9',
      title: 'Already on the board sample',
      milestone: 'Sample polish',
      taskId: onBoardTask,
      criteria: ['It is there'],
    },
  ];
}

/** Answers the project's Linear reads and issue list from `issues`, as a project with a saved key would. */
export async function fakeLinearKey(
  page: Page,
  projectId: string,
  issues: readonly FakeIssue[],
  answers: {
    readonly list?: () => { status: number; json: unknown };
    /** Held until this settles before the import answers, so a test can press again while one is running. */
    readonly importGate?: Promise<void>;
  } = {},
): Promise<{ readonly imports: unknown[] }> {
  const imports: unknown[] = [];
  const base = `${daemonUrl}/projects/${projectId}`;
  await page.route(`${base}/integrations/linear/reads`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            revision: 1,
            current: {
              id: 'c1',
              workspaceId: 'w1',
              workspaceName: 'Sample Workspace',
              viewerId: 'v1',
              viewerName: 'Sam Sample',
            },
            unavailable: false,
            connections: [],
          },
        })
      : route.fallback(),
  );
  await page.route(`${base}/linear/issues`, (route) => {
    const custom = answers.list?.();
    return route.fulfill(
      custom ?? {
        json: {
          issues: issues.map(rowOf),
          truncated: false,
          cutBy: null,
          workspaceName: 'Sample Workspace',
          keyOwnerName: 'Sam Sample',
        },
      },
    );
  });
  await page.route(`${base}/linear/issues/import`, async (route) => {
    const body = ImportBody.parse(route.request().postDataJSON());
    imports.push(body);
    await answers.importGate;
    const ids = body.issues.map((i) => i.id);
    await route.fulfill({
      json: {
        created: ids.map((id, at) => ({
          taskId: `tsk_0190e0a0-0000-7000-8000-${String(at).padStart(12, '0')}`,
          key: issues.find((i) => i.id === id)?.key ?? id,
          title: 'Made-up task',
        })),
        skipped: [],
        leftOutEdges: [],
        waitsOutside: [],
        parkedIn: body.park ? 'Icebox' : null,
      },
    });
  });
  return { imports };
}
