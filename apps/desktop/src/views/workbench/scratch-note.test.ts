import {
  AreaRole,
  mintId,
  PassGateState,
  PassSignOff,
  PassState,
  PassViewDto,
  PickArrived,
} from '@10db/contracts';
import { QueryClient } from '@tanstack/react-query';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDaemonClient } from '../../daemon/client';
import { daemonUrl, server, TEST_CONNECTION } from '../../test/daemon';
import { projectViewDto } from '../../test/fixtures';
import { draftKey, sessionDrafts } from '../sessions/session-drafts';
import { placeScratchNote } from './scratch-note';

const AT = '2026-12-11T12:00:00.000Z';
const project = projectViewDto({
  areas: [{ name: 'profile', globs: ['app/profile/**'], role: AreaRole.Page, route: '/profile' }],
});
const taskId = mintId('Task');

const openPass = PassViewDto.parse({
  pass: {
    id: mintId('Pass'),
    projectId: project.id,
    name: 'Profile notes',
    state: PassState.Open,
    batchId: mintId('Batch'),
    pageCap: 3,
    returnBranch: 'main',
    startSha: 'a'.repeat(40),
    copy: {
      state: 'ready',
      failedStep: null,
      problem: null,
      tried: [],
      tail: null,
      folder: null,
      appUrl: null,
      startedAt: null,
      dependencies: null,
      usualReadyMs: null,
      verdict: null,
      phaseAt: null,
      wait: null,
    },
    openedAt: AT,
    createdAt: AT,
    updatedAt: AT,
  },
  pages: [
    {
      taskId,
      title: 'Profile',
      area: 'profile',
      label: 'Profile',
      route: '/profile',
      workstreamId: null,
      state: null,
      nextActionKind: null,
      spokenTo: false,
      conversationId: null,
      turn: null,
      pausedUntil: null,
      failure: null,
      signOff: PassSignOff.None,
      waitsFor: null,
      preview: null,
    },
  ],
  preview: null,
  copyWait: null,
  copySetupAction: null,
  turns: [],
  holds: [],
  sharedChanges: [],
  signOffWaits: [],
  pullRequest: null,
  checks: { gate: { state: PassGateState.NotRun, logPath: null }, review: { reviewedSha: null } },
  closeStep: null,
  stackedOn: null,
  wholeProject: false,
  notices: [],
});

const note = (id: string): PickArrived =>
  PickArrived.parse({
    projectId: project.id,
    taskId: null,
    pick: {
      id,
      kind: 'element',
      elements: [
        {
          tag: 'button',
          selector: 'main > button',
          text: 'Save',
          rect: { x: 1, y: 2, width: 3, height: 4 },
          component: null,
          source: null,
        },
      ],
      area: null,
      note: id,
      route: '/profile',
      viewport: { width: 1280, height: 800, dpr: 2 },
      engine: 'WebKit',
    },
    crop: null,
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('a note placed while the daemon does not answer', () => {
  it('gives up with a reason, and the note behind it is still placed', async () => {
    let reads = 0;
    server.use(
      http.get(daemonUrl('/passes'), async () => {
        reads += 1;
        if (reads === 1) await delay('infinite');
        return HttpResponse.json([openPass]);
      }),
    );
    const deps = {
      client: createDaemonClient(TEST_CONNECTION),
      queryClient: new QueryClient(),
      project,
    };
    // Only the deadline's timers are faked: the requests still travel on the real event loop.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stuck = placeScratchNote(deps, note('pk_stuck'));
    const behind = placeScratchNote(deps, note('pk_behind'));
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();

    await expect(stuck).resolves.toMatchObject({
      placed: false,
      reason: "10db didn't answer, so the note wasn't placed",
    });
    await expect(behind).resolves.toEqual({ placed: true, taskId });
    expect(sessionDrafts.get(draftKey.task(taskId)).picks?.map((p) => p.pick.id)).toEqual([
      'pk_behind',
    ]);
  });
});
