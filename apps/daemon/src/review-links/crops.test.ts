import {
  AppUrl,
  GuestAdapter,
  mintId,
  ReviewCropState,
  ReviewGenerationState,
  ReviewLabel,
  ReviewLinkState,
  ReviewNoteId,
  ReviewSendId,
} from '@10db/contracts';
import {
  createTestStore,
  insertReviewLink,
  insertReviewNote,
  insertTask,
  listReviewNotes,
  seedProject,
  setReviewGeneration,
  setReviewLinkState,
  setReviewNoteCrop,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeCamera } from '../../test/fake-camera';
import { tempDir, waitForAsync, type TempDir } from '../../test/fixtures';
import { systemClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createReviewCrops, type ReviewCrops } from './crops';

let state: StateStore;
let close: () => void;
let dir: TempDir;
let crops: ReviewCrops;
let linkId: ReturnType<typeof insertReviewLink>['link']['id'];

beforeEach(() => {
  const made = createTestStore();
  close = made.close;
  dir = tempDir('review-crops');
  state = createStateStore(made.store, createEventBus());
  const project = seedProject(made.store);
  const task = state.write((w) =>
    insertTask(w, project.id, { title: 'Page', acceptanceCriteria: ['works'], areas: ['api'] }),
  );
  linkId = state.write((w) => {
    const made = insertReviewLink(w, {
      projectId: project.id,
      passId: mintId('Pass'),
      taskId: task.id,
      route: '/settings',
      name: 'Sam',
      stakeholderId: null,
      label: ReviewLabel.parse('abcdefghabcdefghabcdefghab'),
      hostname: 'x.review.test',
      secretHash: 'ab'.repeat(32),
      url: 'https://x.example/#secret',
      passwordSet: false,
      commands: { browserHosts: [] },
      adapter: GuestAdapter.parse({}),
      expiresAt: '2026-12-05T00:00:00.000Z',
    });
    setReviewGeneration(w, made.link.id, 1, {
      state: ReviewGenerationState.Live,
    });
    setReviewLinkState(w, made.link.id, {
      state: ReviewLinkState.Ready,
      failure: null,
      liveGeneration: 1,
    });
    return made.link.id;
  });
  crops = createReviewCrops({
    state,
    camera: new FakeCamera(),
    dataDir: dir.path,
    clock: systemClock,
    logger: silentLogger,
    serving: () => ({
      appUrl: AppUrl.parse('http://127.0.0.1:4999'),
      address: '127.0.0.1',
      port: 4999,
      host: '127.0.0.1:4999',
      cookies: [],
      folder: dir.path,
    }),
    prepare: () => undefined,
  });
});
afterEach(async () => {
  await crops.stop();
  close();
  dir.cleanup();
});

describe('review crops', () => {
  it('takes a note that turns Pending after a wake that found none', async () => {
    // A wake with nothing queued must not leave the queue looking busy for every later wake.
    crops.wake();
    const id = ReviewNoteId.parse('aaaaaaaaaaaaaaaa');
    state.write((w) => {
      insertReviewNote(w, {
        id,
        linkId,
        sendId: ReviewSendId.parse('send-0001'),
        generation: 1,
        route: '/settings',
        pick: {
          selector: '#save',
          text: 'Save',
          tag: 'button',
          box: { x: 10, y: 20, width: 80, height: 30 },
          viewport: { width: 800, height: 600, dpr: 2 },
        },
        text: 'Too far down.',
        receivedAt: '2026-11-28T09:00:00.000Z',
        late: false,
      });
      setReviewNoteCrop(w, id, { state: ReviewCropState.Pending, screenId: null });
    });
    crops.wake();
    await waitForAsync(() =>
      Promise.resolve(
        listReviewNotes(state.db, linkId).every((n) => n.cropState !== ReviewCropState.Pending)
          ? true
          : undefined,
      ),
    );
    const [taken] = listReviewNotes(state.db, linkId);
    expect(taken?.cropState).toBe(ReviewCropState.Taken);
    expect(taken?.cropId).not.toBeNull();
  });
});
