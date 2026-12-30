import { mintId, OnboardingState, OnboardingWhy } from '@10db/contracts';
import { createTestStore, insertPass, insertTask, seedProject, type Store } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeRecord } from '../onboarding';
import { copiesOnTheirWay, PASS_IN_USE_MS, passesInUse } from './mid-session';

let store: Store;
let close: () => void;
const opened = new Date('2026-12-01T16:18:45Z');
beforeEach(() => ({ store, close } = createTestStore(() => opened)));
afterEach(() => {
  close();
});

describe('passesInUse', () => {
  it('holds an update for an open pass the builder used in the window, and not after it', () => {
    const project = seedProject(store);
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Board: UI work',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      }),
    ).value;
    store.write((ctx) =>
      insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Board',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'ready',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/board-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [task.id],
      }),
    );

    expect(passesInUse(store.db, new Date(opened.getTime() + 2 * 60_000))).toBe(1);
    expect(passesInUse(store.db, new Date(opened.getTime() + PASS_IN_USE_MS + 1))).toBe(0);
  });
});

describe('copiesOnTheirWay', () => {
  // Two updates in one morning each began a setup that was starting its app all over again.
  it('counts a setup that is noticing or proving, and not one that ended', () => {
    const project = seedProject(store);
    const at = opened.toISOString();
    const heldIn = (state: OnboardingState): number => {
      store.write((ctx) => {
        writeRecord(ctx, {
          projectId: project.id,
          state,
          why: OnboardingWhy.WorkItOut,
          attempt: 1,
          background: false,
          repairAllowed: true,
          startedAt: at,
          endedAt: null,
          baseSha: null,
          sha: null,
          facts: [],
          rows: [],
          draft: {},
          profile: null,
          branchChanges: [],
          variant: null,
          proof: null,
          failure: null,
          repair: null,
          commit: null,
          wait: null,
          runHosts: [],
          dockerTurnedOn: false,
          reads: [],
          fixedComposeName: null,
          teardownRisk: null,
          noApp: false,
          tip: null,
          tookOverAt: null,
          unsafe: false,
          openedTask: null,
          notNow: false,
          pending: null,
          closedSha: null,
          landed: null,
        });
      });
      return copiesOnTheirWay(store.db);
    };

    expect(heldIn(OnboardingState.Noticing)).toBe(1);
    expect(heldIn(OnboardingState.Proving)).toBe(1);
    expect(heldIn(OnboardingState.Proved)).toBe(0);
  });
});
