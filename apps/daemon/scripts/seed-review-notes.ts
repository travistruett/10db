import { randomInt } from 'node:crypto';
import {
  ProjectId,
  ReviewLabel,
  ReviewNoteId,
  ReviewSendId,
  TaskId,
  type ReviewPick,
} from '@10db/contracts';
import {
  createStore,
  endReviewLink,
  getProject,
  getReviewLink,
  getTask,
  insertReviewLink,
  insertReviewNote,
  openDatabase,
  setReviewLinkState,
  setReviewGeneration,
} from '@10db/db';
import { z } from 'zod';
import { raiseFeedbackCard } from '../src/review-links';

/**
 * Seeds one Ready snapshot, one Broken one and one Ended link with two notes (one with a pick, one words only) and the
 * Feedback card they open, for the review end-to-end flow. A link needs the Cloudflare router and a guest
 * build to be made, so the rows are written straight into the database file of a daemon that is idle,
 * through the store functions the daemon uses. Usage: seed-review-notes.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId, taskId: TaskId, name: z.string().default('Mark') });

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const base32 = (length: number): string =>
  Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const PICK: ReviewPick = {
  selector: 'main > button.save',
  text: 'Save',
  tag: 'button',
  box: { x: 24, y: 120, width: 96, height: 32 },
  viewport: { width: 1280, height: 800, dpr: 1 },
};

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-review-notes.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const project = getProject(ctx.tx, seed.projectId);
  const task = getTask(ctx.tx, seed.taskId);
  if (task.passId == null) throw new Error('the task is in no pass');
  const label = ReviewLabel.parse(base32(26));
  const input = {
    projectId: project.id,
    passId: task.passId,
    taskId: task.id,
    route: '/settings',
    name: seed.name,
    stakeholderId: null,
    label,
    hostname: `${label}.review.localhost`,
    secretHash: base32(52),
    passwordSet: false,
    commands: {
      build: '',
      start: '',
      teardown: null,
      login: null,
      docker: false,
      browserHosts: [],
    },
    adapter: project.guestAdapter,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    url: `https://${label}.review.localhost/#seed`,
  };
  const { link } = insertReviewLink(ctx, input);
  const ready = ReviewLabel.parse(base32(26));
  const { link: existing } = insertReviewLink(ctx, {
    ...input,
    label: ready,
    name: 'Lee',
    route: '/settings',
    hostname: `${ready}.review.localhost`,
    url: `https://${ready}.review.localhost/#example`,
  });
  setReviewGeneration(ctx, existing.id, 1, { state: 'live' });
  setReviewLinkState(ctx, existing.id, { state: 'ready', liveGeneration: 1, failure: null });
  const stopped = ReviewLabel.parse(base32(26));
  const { link: broken } = insertReviewLink(ctx, {
    ...input,
    label: stopped,
    name: 'Ana',
    hostname: `${stopped}.review.localhost`,
    url: `https://${stopped}.review.localhost/#stopped`,
  });
  setReviewLinkState(ctx, broken.id, { state: 'broken', failure: 'The app stopped.' });
  endReviewLink(ctx, link.id);
  const sendId = ReviewSendId.parse(`seed-${base32(8)}`);
  const notes = [
    { pick: PICK, text: 'This button is too small to hit on a phone.' },
    { pick: null, text: 'The page title is cut off at the top.' },
  ];
  notes.forEach((note, i) => {
    insertReviewNote(ctx, {
      id: ReviewNoteId.parse(base32(16)),
      linkId: link.id,
      sendId,
      generation: 1,
      route: link.route,
      pick: note.pick,
      text: note.text,
      receivedAt: new Date(Date.now() + i).toISOString(),
      late: true,
    });
  });
  const ended = getReviewLink(ctx.tx, link.id);
  if (ended === null) throw new Error('the link was not stored');
  raiseFeedbackCard(ctx, ended);
});
