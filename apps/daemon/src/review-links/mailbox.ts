import { randomUUID } from 'node:crypto';
import {
  MailAnswer,
  MailRefusal,
  REVIEW_MAIL_MAX,
  REVIEW_SEND_NOTES_MAX,
  ReviewLinkState,
  ReviewNote,
  ReviewNoteId,
  type MailAck,
} from '@10db/contracts';
import {
  countReviewLinkSends,
  countReviewSendNotes,
  deleteReviewLink,
  getReviewLinkByLabel,
  hasReviewNote,
  insertReviewNote,
  listReviewLinks,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { ControlClient } from './control-client';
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
/** Sends a link takes in all, as the router counts them (`apps/router/src/install-send.ts`). */
const SENDS_PER_LINK = 50;

const EntryId = z.object({ id: ReviewNoteId });

type Answer = MailAck | null;

export function createMailbox(deps: {
  state: StateStore;
  client: ControlClient;
  clock: Clock;
  logger: Logger;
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
      if (inSend === 0 && countReviewLinkSends(w.tx, link.id) >= SENDS_PER_LINK)
        return refuse(MailRefusal.OverLimit);
      insertReviewNote(w, {
        id,
        linkId: link.id,
        sendId: note.sendId,
        generation: note.generation,
        route: note.route,
        pick: note.pick,
        text: note.text,
        receivedAt: deps.clock.now().toISOString(),
        late: link.state === ReviewLinkState.Ended,
      });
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
  }

  /** One pull at a time; a call during one owes one more, and resolves when the owed one ends. */
  function pull(): Promise<void> {
    if (running !== null) {
      owed = true;
      return running;
    }
    running = drain().finally(() => {
      running = null;
    });
    return running;
  }

  /** Deletes each Ended link the router has been told of, 30 days after it ended. */
  function retain(): void {
    const before = deps.clock.now().getTime() - RETAIN_MS;
    const gone = listReviewLinks(deps.state.db, null).filter(
      (link) =>
        link.state === ReviewLinkState.Ended &&
        link.routerToldAt !== null &&
        link.endedAt !== null &&
        Date.parse(link.endedAt) < before,
    );
    if (gone.length === 0) return;
    deps.state.write((w) => {
      for (const link of gone) deleteReviewLink(w, link.id);
    });
    log.info({ links: String(gone.length) }, 'ended review links deleted');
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
