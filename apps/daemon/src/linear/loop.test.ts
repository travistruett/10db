import {
  AcceptanceVerdict,
  CriterionStanding,
  EvidenceKind,
  TaskStatus,
  WorkstreamState,
  type AcceptanceDetail,
  type TaskId,
} from '@10db/contracts';
import {
  createTestStore,
  getTask,
  insertAcceptanceFollowUp,
  insertEvidence,
  insertTask,
  insertWatchpointFollowUp,
  insertWorkstream,
  latestDoneWorkstream,
  patchTask,
  patchWorkstream,
  seedProject,
  setTaskStatus,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueVerified } from './loop';

const CRITERION = 'search works';

let close: () => void;
let store: Store;

beforeEach(() => {
  // Each write is a second later, so a run's landing time and its last patch can differ.
  let tick = 0;
  const test = createTestStore(() => new Date(Date.UTC(2026, 0, 1) + 1000 * tick++));
  store = test.store;
  close = test.close;
});
afterEach(() => {
  close();
});

/** Finishes the task in place with an acceptance read of its criteria: all met, or its one criterion a product call. */
function land(taskId: TaskId, read: 'met' | 'product_call'): void {
  const run = store.write((ctx) =>
    insertWorkstream(ctx, taskId, {
      batchId: null,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    }),
  ).value;
  const named = getTask(store.db, taskId).acceptanceCriteria;
  const detail: AcceptanceDetail = {
    criteria: [
      ...(read === 'met'
        ? named.map((criterion) => ({
            criterion,
            verdict: AcceptanceVerdict.Met,
            note: 'read as met',
          }))
        : [
            {
              criterion: CRITERION,
              verdict: AcceptanceVerdict.Unclear,
              note: 'unclear',
              standing: CriterionStanding.ProductCall,
            },
          ]),
    ],
    unasked: null,
    sentBack: false,
    reviewFollows: true,
    tryIt: false,
  };
  store.write((ctx) => {
    insertEvidence(ctx, {
      workstreamId: run.id,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: 'Acceptance',
      logPath: null,
      commitShas: [],
      detail,
    });
    for (const to of [
      WorkstreamState.Starting,
      WorkstreamState.Verifying,
      WorkstreamState.Done,
    ] as const)
      transitionWorkstream(ctx, run.id, { to, fence: null });
    setTaskStatus(ctx, taskId, TaskStatus.Done);
  });
}

describe('whether an issue landed verified, on real rows', () => {
  const rooted = () => {
    const project = seedProject(store);
    const root = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Search',
        acceptanceCriteria: [CRITERION],
        areas: ['api'],
      }),
    ).value;
    return root.id;
  };

  it('does not count an unrelated follow-up as taking over an unverified landing', () => {
    const root = rooted();
    land(root, 'product_call');
    const unrelated = store.write((ctx) =>
      insertWatchpointFollowUp(ctx, root, { watchpoints: ['the cache'], note: 'Look again.' }),
    ).value;
    land(unrelated.id, 'met');
    expect(issueVerified(store.db, root)).toBe(false);
  });

  it('lets a product call answered Change It finish once its follow-up landed verified', () => {
    const root = rooted();
    land(root, 'product_call');
    const sentBack = store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, root, { criteria: [CRITERION], note: 'Change it.' }),
    ).value;
    expect(issueVerified(store.db, root)).toBe(false);
    land(sentBack.id, 'met');
    expect(issueVerified(store.db, root)).toBe(true);
  });

  it('decides by the newest landing, which a later patch to an older run does not displace', () => {
    const root = rooted();
    land(root, 'product_call');
    const sentBack = store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, root, { criteria: [CRITERION], note: 'Change it.' }),
    ).value;
    land(sentBack.id, 'met');
    const older = latestDoneWorkstream(store.db, root);
    if (older === undefined) throw new Error('the root has no finished run');
    store.write((ctx) => {
      patchWorkstream(ctx, older.id, null, { attempt: 2 });
    });
    expect(issueVerified(store.db, root)).toBe(true);
  });

  it('counts a Send Back follow-up through its stored link, whatever its description now says', () => {
    const root = rooted();
    land(root, 'product_call');
    const sentBack = store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, root, { criteria: [CRITERION], note: 'Change it.' }),
    ).value;
    store.write((ctx) => {
      patchTask(ctx, sentBack.id, { description: 'Reworded by the builder.' });
    });
    land(sentBack.id, 'met');
    expect(issueVerified(store.db, root)).toBe(true);
  });
});
