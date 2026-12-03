import {
  ClaimKind,
  mintId,
  WorkstreamState,
  type NextAction,
  type WorkstreamId,
} from '@10db/contracts';
import {
  acquireClaims,
  createTestStore,
  FOLDER_CLAIM,
  getWorkstreamRow,
  insertTask,
  iceboxColumnId,
  insertWorkstream,
  patchWorkstream,
  schema,
  seedProject,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { ParkReason, type NeededClaim } from '../runner';
import { owedPark } from './owed-park';

let close: () => void;
afterEach(() => {
  close();
});

/** A lane run in Your folder that holds the folder claim and its area, in `state`, with no session. */
function holder(
  state: WorkstreamState,
  how: { readonly parked?: boolean; readonly nextAction?: NextAction } = {},
) {
  let store: Store;
  ({ store, close } = createTestStore());
  const writer = createStateStore(store, createEventBus());
  const project = seedProject(store, {});
  const make = (title: string): WorkstreamId =>
    writer.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title,
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      return insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }).id;
    });
  const id = make('holder');
  const waiter = make('waiter');
  writer.write((ctx) => {
    patchWorkstream(ctx, id, null, { branch: 'main', laneBranch: `10db/lane/${id.slice(-8)}` });
    const held = acquireClaims(ctx, {
      projectId: project.id,
      workstreamId: id,
      requests: [FOLDER_CLAIM, { kind: ClaimKind.Area, name: 'api' }],
      leaseExpiresAt: '2999-01-01T00:00:00.000Z',
    });
    if (!held.ok) throw new Error('the claims were refused');
    const path =
      state === WorkstreamState.Queued
        ? []
        : state === WorkstreamState.Held
          ? [state]
          : [WorkstreamState.Starting, WorkstreamState.Running, state];
    for (const to of path) transitionWorkstream(ctx, id, { to, fence: null });
    if (how.nextAction) patchWorkstream(ctx, id, null, { nextAction: how.nextAction });
    const column = iceboxColumnId(ctx.tx, project.id);
    if (how.parked && column !== null)
      ctx.tx
        .update(schema.tasks)
        .set({ boardColumnId: column })
        .where(eq(schema.tasks.id, getWorkstreamRow(ctx.tx, id).taskId))
        .run();
  });
  const need = (kind: ClaimKind, name: string): ReadonlyMap<WorkstreamId, NeededClaim[]> =>
    new Map([[id, [{ waiter, kind, name }]]]);
  const owed = (needed: ReadonlyMap<WorkstreamId, NeededClaim[]>) =>
    owedPark(store.db, getWorkstreamRow(store.db, id), () => false, needed);
  return { need, owed };
}

describe('what a run owes for the folder claim', () => {
  // Value: protects=a folder task waiting on a person gives Your folder to the next folder task, and one queued between its own steps keeps it; fails_when=a waiting run holds the folder for ever, or a queued run is parked out of its own turn; why_new=recovery and claims (core); no_claim=the park itself or the wait line.
  it('parks a run waiting on a person for the folder, not for an area, and leaves a queued run its turn', () => {
    const waiting = holder(WorkstreamState.WaitingHuman);
    expect(waiting.owed(waiting.need(ClaimKind.Folder, 'folder'))?.reason).toBe(ParkReason.Taken);
    expect(waiting.owed(waiting.need(ClaimKind.Area, 'api'))).toBeNull();
    close();
    const queued = holder(WorkstreamState.Queued);
    expect(queued.owed(queued.need(ClaimKind.Folder, 'folder'))).toBeNull();
    expect(queued.owed(queued.need(ClaimKind.Area, 'api'))?.reason).toBe(ParkReason.Taken);
    close();
    // A task moved off the queue never launches, and a held run does not either: both give the folder up.
    const parked = holder(WorkstreamState.Queued, { parked: true });
    expect(parked.owed(parked.need(ClaimKind.Folder, 'folder'))?.reason).toBe(ParkReason.Taken);
    close();
    const stopped = holder(WorkstreamState.Held);
    expect(stopped.owed(stopped.need(ClaimKind.Folder, 'folder'))?.reason).toBe(ParkReason.Taken);
    expect(stopped.owed(stopped.need(ClaimKind.Area, 'api'))).toBeNull();
    close();
    // The builder's check, once approved, marks the run done: its work must not be aside.
    const check = holder(WorkstreamState.WaitingHuman, {
      nextAction: { kind: 'builder_review', inboxId: mintId('InboxItem') },
    });
    expect(check.owed(check.need(ClaimKind.Folder, 'folder'))).toBeNull();
  });
});
