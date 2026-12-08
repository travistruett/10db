import {
  InvalidError,
  ShapeFileKind,
  ShapeOrigin,
  ShapeProposalKind,
  ShapeProposalState,
  type ProjectId,
  type ShapeId,
} from '@10db/contracts';
import {
  createTestStore,
  insertPlanSession,
  insertShapeFile,
  insertShapeProposal,
  listShapeAttachments,
  seedProject,
  setShapeAttachmentApproved,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { attach, attachmentsOf } from './attach';

let handle: ReturnType<typeof createTestStore> | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});

function plan(projectId: ProjectId, store: NonNullable<typeof handle>['store']): ShapeId {
  return store.write((ctx) =>
    insertPlanSession(ctx, {
      projectId,
      title: 'Plan',
      origin: ShapeOrigin.App,
      tabPosition: null,
    }),
  ).value.shape.id;
}

const drop = (
  store: NonNullable<typeof handle>['store'],
  shapeId: ShapeId,
  name: string,
  mediaType: string,
) =>
  store.write((ctx) =>
    insertShapeFile(ctx, { shapeId, name, mediaType, size: 4, storedPath: `/data/${name}` }),
  ).value;

describe('attach an image', () => {
  it('pins a picture dropped into this plan, and refuses another plan’s file and a non-picture', () => {
    handle = createTestStore();
    const { store } = handle;
    const projectId = seedProject(store).id;
    const mine = plan(projectId, store);
    const other = plan(projectId, store);
    store.write((ctx) =>
      insertShapeProposal(ctx, {
        shapeId: mine,
        key: 'board',
        kind: ShapeProposalKind.Task,
        state: ShapeProposalState.Pending,
        round: 1,
        createdRound: 1,
        pinned: [],
        body: {},
        taskHashes: {},
        sourceMessageIds: [],
      }),
    );
    const picture = drop(store, mine, 'board.png', ShapeFileKind.Png);
    const notes = drop(store, mine, 'notes.md', ShapeFileKind.Markdown);
    const foreign = drop(store, other, 'theirs.png', ShapeFileKind.Png);
    const pin = (fileId: typeof picture.id) =>
      store.write((ctx) =>
        attach(ctx, mine, { target: { key: 'board' }, attachment: { kind: 'image', fileId } }),
      );

    expect(() => pin(foreign.id)).toThrow(InvalidError);
    expect(() => pin(notes.id)).toThrow(InvalidError);
    expect(listShapeAttachments(store.db, mine)).toEqual([]);

    pin(picture.id);
    pin(picture.id);
    const [first, second] = attachmentsOf(store.db, mine);
    expect(first?.attachment).toEqual({ kind: 'image', fileId: picture.id });
    // Versions share the key; approving the newer takes the approval from the older.
    if (first === undefined || second === undefined) throw new Error('two versions expected');
    store.write((ctx) => {
      setShapeAttachmentApproved(ctx, mine, first.id, true);
      setShapeAttachmentApproved(ctx, mine, second.id, true);
    });
    expect(attachmentsOf(store.db, mine).map((a) => a.approved)).toEqual([false, true]);
  });
});
