import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FigmaAction,
  InvalidError,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeOrigin,
  type ProjectId,
  type ShapeAttachmentId,
} from '@10db/contracts';
import {
  createTestStore,
  getAppSetting,
  insertPlanSession,
  insertShapeAttachment,
  insertShapeFile,
  insertShapeMessage,
  listShapeAttachments,
  seedProject,
  setShapeAttachmentApproved,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StateStore } from '../events';
import { createFigmaPresses, createFigmaTools } from './figma';

let handle: ReturnType<typeof createTestStore> | undefined;
const dirs: string[] = [];
afterEach(() => {
  handle?.close();
  handle = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SUBMIT =
  'https://mcp.figma.com/mcp/html_to_figma/8b0b822b-e1f0-4b12-90ba-d1003d7cd7a2/submit?promptId=p';
const FRAME_URL = 'https://www.figma.com/design/abc?node-id=1-2';

/** A plan with one mock-up, the Figma tools over a real store, and the builder's press. */
function figmaPlan() {
  handle = createTestStore();
  const { store } = handle;
  const projectId: ProjectId = seedProject(store).id;
  const { shape } = store.write((ctx) =>
    insertPlanSession(ctx, {
      projectId,
      title: 'Plan',
      origin: ShapeOrigin.App,
      tabPosition: null,
    }),
  ).value;
  const mockup = store.write((ctx) =>
    insertShapeAttachment(ctx, {
      shapeId: shape.id,
      kind: 'mockup',
      key: 'density',
      body: '<p>secret</p>',
      goalId: null,
      taskId: null,
    }),
  ).value;
  const state: StateStore = {
    db: store.db,
    now: () => store.now(),
    write: (fn) => store.write(fn).value,
  };
  const post = vi.fn(() =>
    Promise.resolve(Response.json({ success: true, fileUrl: FRAME_URL, nodeIds: ['1:2'] })),
  );
  const openUrl = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  const presses = createFigmaPresses(() => Date.now());
  const tools = createFigmaTools({ state, fetch: post, presses, openUrl }, projectId);
  const pressFor = (attachmentId: ShapeAttachmentId, action: FigmaAction) => {
    const message = store.write((ctx) =>
      insertShapeMessage(ctx, shape.id, {
        author: ShapeMessageAuthor.Note,
        kind: ShapeMessageKind.FigmaOpen,
        body: 'Open in Figma',
      }),
    ).value;
    presses.add(shape.id, attachmentId, action, message.id);
  };
  const send = () => tools.send(shape.id, { attachmentId: mockup.id, submitUrl: SUBMIT });
  /** A picture the builder dropped, pinned as a mock-up of the same task. */
  const pinPicture = () => {
    const dir = mkdtempSync(join(tmpdir(), 'figma-picture-'));
    dirs.push(dir);
    const storedPath = join(dir, 'density.webp');
    writeFileSync(storedPath, 'pixels');
    return store.write((ctx) => {
      const file = insertShapeFile(ctx, {
        shapeId: shape.id,
        name: 'density.webp',
        mediaType: 'image/webp',
        size: 6,
        storedPath,
      });
      return insertShapeAttachment(ctx, {
        shapeId: shape.id,
        kind: 'image',
        key: 'density',
        body: file.id,
        goalId: null,
        taskId: null,
      });
    }).value;
  };
  return { store, shape, mockup, post, openUrl, tools, pressFor, send, pinPicture };
}

describe('send_mockup_to_figma', () => {
  it('posts a mock-up only for a press of the builder, once, and opens the frame', async () => {
    const { store, mockup, post, openUrl, pressFor, send } = figmaPlan();

    // No press: refused, nothing leaves the Mac, nothing is stored or opened.
    await expect(send()).rejects.toBeInstanceOf(InvalidError);
    expect(post).not.toHaveBeenCalled();
    expect(getAppSetting(store.db, `figma-frame.${mockup.id}`)).toBeUndefined();
    expect(openUrl).not.toHaveBeenCalled();

    // A press lets one send through; a second is refused.
    pressFor(mockup.id, FigmaAction.Open);
    await expect(send()).resolves.toMatchObject({ nodeId: '1:2' });
    expect(post).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(FRAME_URL);
    await expect(send()).rejects.toBeInstanceOf(InvalidError);
    expect(post).toHaveBeenCalledTimes(1);

    // The frame is made and kept even when the browser will not open.
    openUrl.mockRejectedValueOnce(new Error('no browser'));
    pressFor(mockup.id, FigmaAction.Open);
    await expect(send()).resolves.toMatchObject({ fileUrl: FRAME_URL });
  });

  it('posts a picture mock-up as a document holding the picture, and moves its approval', async () => {
    const { store, shape, post, tools, pressFor, pinPicture } = figmaPlan();
    const picture = pinPicture();
    store.write((ctx) => {
      setShapeAttachmentApproved(ctx, shape.id, picture.id, true);
    });

    pressFor(picture.id, FigmaAction.Open);
    await tools.send(shape.id, { attachmentId: picture.id, submitUrl: SUBMIT });
    expect(post).toHaveBeenCalledExactlyOnceWith(
      SUBMIT,
      expect.objectContaining({
        body: expect.stringContaining(
          `src="data:image/webp;base64,${Buffer.from('pixels').toString('base64')}"`,
        ) as string,
      }),
    );

    // What comes back from the picture's frame is the design target now.
    pressFor(picture.id, FigmaAction.BringBack);
    const next = await tools.fileVersion(shape.id, {
      attachmentId: picture.id,
      html: '<p>edited</p>',
    });
    expect(
      listShapeAttachments(store.db, shape.id)
        .filter((a) => a.approvedAt !== null)
        .map((a) => a.id),
    ).toEqual([next.attachmentId]);
  });
});

describe('file_figma_version', () => {
  it('moves the approval to the version brought back, and keeps only one version approved', async () => {
    const { store, shape, mockup, tools, pressFor, send } = figmaPlan();
    pressFor(mockup.id, FigmaAction.Open);
    await send();
    const approve = (id: ShapeAttachmentId, approved: boolean) =>
      store.write((ctx) => {
        setShapeAttachmentApproved(ctx, shape.id, id, approved);
      });
    const approved = () =>
      listShapeAttachments(store.db, shape.id)
        .filter((a) => a.approvedAt !== null)
        .map((a) => a.id);
    const bringBack = () => {
      pressFor(mockup.id, FigmaAction.BringBack);
      return tools.fileVersion(shape.id, { attachmentId: mockup.id, html: '<p>edited</p>' });
    };

    // Nothing approved: a version brought back approves nothing.
    await bringBack();
    expect(approved()).toEqual([]);

    approve(mockup.id, true);
    const next = await bringBack();
    expect(approved()).toEqual([next.attachmentId]);

    // The builder switches back to an earlier version.
    approve(mockup.id, true);
    expect(approved()).toEqual([mockup.id]);
  });
});
