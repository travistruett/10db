import { randomUUID } from 'node:crypto';
import {
  MailAnswer,
  MailRefusal,
  REVIEW_LINK_SENDS_MAX,
  REVIEW_MAIL_MAX,
  REVIEW_SEND_NOTES_MAX,
  ReviewCropState,
  ReviewLinkState,
  ReviewNote,
  ReviewNoteId,
  TaskScreenId,
  type MailAck,
} from '@10db/contracts';
import {
  countReviewLinkSends,
  closeReviewNotes,
  countReviewSendNotes,
  deleteReviewLink,
  getReviewLinkByLabel,
  hasReviewNote,
  insertReviewNote,
  listReviewLinks,
  listReviewNotes,
  markScreensPruned,
  setReviewNoteCrop,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { ControlClient } from './control-client';
import type { ReviewCrops } from './crops';
import { linkServes } from './door-links';
import { raiseFeedbackCard, settleFeedbackCard } from './feedback-card';
import { createRouterSettings } from './router-settings';

// The Mac's pull of the notes its router holds (spec 4.1 Pull, 6. Untrusted input). Every note is
// untrusted: it is parsed on its own, its link and that link's limits and expiry are the Mac's rows,
// and its id is used only for equality. A note is written once by its id, so a pull whose answer is
// lost answers `applied` again the next time it is offered.

export interface Mailbox {
  pull(): Promise<void>;
  start(): void;
  stop(): void;
}

/** The pull and retention timer's period. */
const PERIOD_MS = 15 * 60_000;
/** An Ended link the router has been told of is deleted, with its notes, this long after it ended. */
const RETAIN_MS = 30 * 24 * 60 * 60_000;

const EntryId = z.object({ id: ReviewNoteId });

type Answer = MailAck | null;

export function createMailbox(deps: {
  state: StateStore;
  client: ControlClient;
  clock: Clock;
  logger: Logger;
  crops: Pick<ReviewCrops, 'wake'>;
}): Mailbox {
  const settings = createRouterSettings(deps.state);
  const log = deps.logger;
  let running: Promise<void> | null = null;
  let owed = false;
  let stopped = false;
  let timer: Timer | null = null;

  /** One entry's answer, written in the same transaction as its checks; null for an unreadable id. */
  function answer(entry: unknown): Answer {
    const read = EntryId.safeParse(entry);
    if (!read.success) return null;
    const id = read.data.id;
    const refuse = (reason: MailRefusal): MailAck => ({ id, answer: MailAnswer.Refused, reason });
    const parsed = ReviewNote.safeParse(entry);
    if (!parsed.success) return refuse(MailRefusal.Malformed);
    const note = parsed.data;
    return deps.state.write((w): MailAck => {
      const link = getReviewLinkByLabel(w.tx, note.label);
      if (link === null) return refuse(MailRefusal.UnknownLink);
      if (hasReviewNote(w.tx, id)) return { id, answer: MailAnswer.Applied };
      const inSend = countReviewSendNotes(w.tx, link.id, note.sendId);
      if (inSend >= REVIEW_SEND_NOTES_MAX) return refuse(MailRefusal.OverLimit);
      if (inSend === 0 && countReviewLinkSends(w.tx, link.id) >= REVIEW_LINK_SENDS_MAX)
        return refuse(MailRefusal.OverLimit);
      const late = link.state === ReviewLinkState.Ended;
      insertReviewNote(w, {
        id,
        linkId: link.id,
        sendId: note.sendId,
        generation: note.generation,
        route: note.route,
        pick: note.pick,
        text: note.text,
        receivedAt: deps.clock.now().toISOString(),
        late,
      });
      // A pick of a note that came in time, to a link that serves, is cropped once the write lands.
      if (note.pick !== null && !late && linkServes(link))
        setReviewNoteCrop(w, id, { state: ReviewCropState.Pending, screenId: null });
      raiseFeedbackCard(w, link);
      return { id, answer: MailAnswer.Applied };
    });
  }

  /** One `GET /mail` and its answers; true when a full batch was answered, so more may be waiting. */
  async function pullOnce(): Promise<boolean> {
    const router = settings.read();
    if (router === null || listReviewLinks(deps.state.db, null).length === 0) return false;
    const pull = randomUUID();
    let entries: readonly unknown[];
    try {
      entries = (await deps.client.mail(router.address, router.install)).notes;
    } catch (error) {
      log.warn({ pull, err: error }, 'review mail not pulled');
      return false;
    }
    const answers: MailAck[] = [];
    let unreadable = 0;
    for (const entry of entries) {
      const given = answer(entry);
      if (given === null) unreadable += 1;
      else answers.push(given);
    }
    const counts = {
      applied: answers.filter((a) => a.answer === MailAnswer.Applied).length,
      malformed: answers.filter((a) => 'reason' in a && a.reason === MailRefusal.Malformed).length,
      unknownLink: answers.filter((a) => 'reason' in a && a.reason === MailRefusal.UnknownLink)
        .length,
      overLimit: answers.filter((a) => 'reason' in a && a.reason === MailRefusal.OverLimit).length,
      unreadable,
    };
    log.info({ pull, ...counts }, 'review mail pulled');
    if (counts.applied > 0) deps.crops.wake();
    if (answers.length === 0) return false;
    try {
      await deps.client.ackMail(router.address, router.install, answers);
    } catch (error) {
      log.warn({ pull, err: error }, 'review mail not answered');
      return false;
    }
    return entries.length >= REVIEW_MAIL_MAX;
  }

  async function drain(): Promise<void> {
    let again = true;
    while (!stopped && (again || owed)) {
      owed = false;
      try {
        again = await pullOnce();
      } catch (error) {
        log.warn({ err: error }, 'review mail pull failed');
        again = false;
      }
    }
    // Cleared here, where the loop's last check ran, so a call that comes after it starts a new pull.
    running = null;
  }

  /** One pull at a time; a call during one owes one more, and resolves when the owed one ends. */
  function pull(): Promise<void> {
    // Stopped, `drain` would end before `running` is set and leave it set for good.
    if (stopped) return Promise.resolve();
    if (running !== null) {
      owed = true;
      return running;
    }
    running = drain();
    return running;
  }

  /** Deletes each Ended link the router has been told of, 30 days after it ended, each on its own. */
  function retain(): void {
    const before = deps.clock.now().getTime() - RETAIN_MS;
    const gone = listReviewLinks(deps.state.db, null).filter(
      (link) =>
        link.state === ReviewLinkState.Ended &&
        link.routerToldAt !== null &&
        link.endedAt !== null &&
        Date.parse(link.endedAt) < before,
    );
    for (const link of gone) {
      try {
        deps.state.write((w) => {
          // The notes go with the link, so the card that counts them is resolved in the same write.
          closeReviewNotes(w, link.id, 'all');
          // The crops are the link's task's pictures; the sweep removes their files once pruned.
          markScreensPruned(
            w,
            listReviewNotes(w.tx, link.id).flatMap((note) =>
              note.cropId === null ? [] : [TaskScreenId.parse(note.cropId)],
            ),
          );
          settleFeedbackCard(w, link, 'The link and its notes were deleted');
          deleteReviewLink(w, link.id);
        });
        log.info({ link: link.id }, 'ended review link deleted');
      } catch (error) {
        log.warn({ link: link.id, err: error }, 'ended review link not deleted');
      }
    }
  }

  async function tick(): Promise<void> {
    await pull();
    try {
      retain();
    } catch (error) {
      log.warn({ err: error }, 'ended review links not deleted');
    }
    if (!stopped) timer = deps.clock.setTimeout(() => void tick(), PERIOD_MS);
  }

  return {
    pull,
    start() {
      stopped = false;
      void tick();
    },
    stop() {
      stopped = true;
      timer?.cancel();
      timer = null;
    },
  };
}
