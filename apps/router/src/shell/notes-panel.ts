import { REVIEW_ENTRY_PATH } from '@10db/contracts';
import type {
  PickerMessage,
  ReviewNoteStatus,
  ReviewPick,
  ShellPickerMessage,
} from '@10db/contracts';
import { closeOnSwipeDown } from './sheet-swipe';
import { element } from './shell-markup';
import {
  NOTE_TEXT_MAX,
  SEND_NOTES_MAX,
  send,
  type Answer,
  type DraftNote,
  type PendingSend,
  type SentNote,
  type ShellView,
} from './shell-calls';

// The side panel: the notes being written, Send, and each sent note with its status in the reviewer's
// words and the builder's reply under it. Notes being written, and the elements they were picked from, live
// only in memory, through a new version and the Mac asleep. The picker in the app's frame is told, by
// `postMessage`, when Select is on and which picks to drop; what it reports back was checked before it got here.

const STATUS_WORDS = {
  sent: () => 'Sent',
  received: () => 'Arrived',
  deciding: (_note, builder) => `${builder} is deciding`,
  working: () => 'Being worked on',
  done: (note) => (note.version === null ? 'Done' : `Done in version ${String(note.version)}`),
  declined: () => 'Not doing this one',
  undelivered: () => "Couldn't be delivered",
} satisfies Record<ReviewNoteStatus, (note: SentNote, builder: string) => string>;

const OVER_LIMIT =
  'This link takes at most 10 Sends an hour and 50 in all. Your notes are still here.';
const TOO_LARGE = 'These notes are too long to send together. Remove one and Send again.';
const REFUSED = "The review router wouldn't take these notes. Your notes are still here.";
const FULL = `A Send holds at most ${String(SEND_NOTES_MAX)} notes. Send these first.`;
const NO_PICKER = "Selecting isn't available on this page. Write what you mean.";
const NEEDS_WORDS = 'Write what should change before adding it.';
/** How long a loaded page has to say `ready` before the toggle gives up. */
const READY_WITHIN_MS = 3_000;
const LEFT_BEHIND = "Sent the earlier notes. The ones still here aren't sent yet: Send again.";

/** What the panel needs of the frame: a way to talk to its picker. */
export interface PickerLink {
  post(message: ShellPickerMessage): void;
}

export interface NotesPanel {
  show(view: ShellView): void;
  link(frame: PickerLink): void;
  /** A message from the app's picker, its fields already checked. */
  fromFrame(message: PickerMessage): void;
  /** A pick whose fields failed their check: its badge goes, which also ends the picker's wait. */
  refusePick(id: string): void;
  frameLoaded(): void;
}

/** The pick as a reviewer reads it: its tag and the start of its text. */
function pickTitle(pick: ReviewPick): string {
  const words = pick.text.length > 40 ? `${pick.text.slice(0, 40)}…` : pick.text;
  return words === '' ? pick.tag : `${pick.tag} “${words}”`;
}

/** `standing` takes the answers that end the panel's use: ended, signed out, or a new version. */
export function notesPanel(standing: (answer: Answer<unknown>) => void): NotesPanel {
  const box = element('note-text', HTMLTextAreaElement);
  const add = element('add-note', HTMLButtonElement);
  const draftList = element('drafts', HTMLOListElement);
  const sendButton = element('send', HTMLButtonElement);
  const sendText = element('send-text', HTMLParagraphElement);
  const sentList = element('sent', HTMLOListElement);
  const sentEmpty = element('sent-empty', HTMLParagraphElement);

  const panel = element('panel', HTMLElement);
  const panelToggle = element('panel-toggle', HTMLButtonElement);
  const select = element('select', HTMLButtonElement);
  const selectText = element('select-text', HTMLParagraphElement);
  const chip = element('pick-chip', HTMLDivElement);
  const chipText = element('pick-chip-text', HTMLSpanElement);
  const chipRemove = element('pick-chip-remove', HTMLButtonElement);

  const drafts: DraftNote[] = [];
  /** The pick above the note box, not yet added as a note. */
  let half: { id: string; route: string; pick: ReviewPick } | null = null;
  let selecting = false;
  let available = false;
  let gaveUp = false;
  /** A `ready` has come since the frame's last load event: this document has a picker. */
  let readySinceLoad = false;
  let readyTimer = 0;
  /** An uninstrumented page tells us only that the reviewer came through the link's door. */
  let route = REVIEW_ENTRY_PATH;
  let picker: PickerLink | null = null;
  let pending: PendingSend | null = null;
  let sending = false;
  let builder = '';
  let sent: SentNote[] = [];
  box.maxLength = NOTE_TEXT_MAX;

  /** Opens or closes the sheet a narrow screen shows the panel as; a wide one shows it all, open or not. */
  function setOpen(on: boolean): void {
    panel.classList.toggle('panel-open', on);
    renderToggle();
  }

  function renderToggle(): void {
    const open = panel.classList.contains('panel-open');
    const picking = selecting && available;
    panel.classList.toggle('panel-selecting', picking);
    panelToggle.setAttribute('aria-expanded', String(open));
    panelToggle.textContent = open
      ? 'Close'
      : picking
        ? 'Cancel'
        : drafts.length === 0
          ? 'Write a Note'
          : `${String(drafts.length)} Not Sent`;
  }

  function renderPicker(): void {
    select.disabled = !available;
    select.setAttribute('aria-pressed', String(selecting && available));
    selectText.hidden = !gaveUp || available;
    selectText.textContent = NO_PICKER;
    chip.hidden = half === null;
    chipText.textContent = half === null ? '' : pickTitle(half.pick);
    renderToggle();
  }

  function drop(ids: (string | null)[]): void {
    const real = ids.filter((id) => id !== null);
    if (real.length > 0) picker?.post({ v: 1, kind: 'drop', ids: real });
  }

  function setSelecting(on: boolean): void {
    selecting = on;
    picker?.post({ v: 1, kind: 'select', on });
    renderPicker();
  }

  function renderDrafts(): void {
    draftList.replaceChildren(
      ...drafts.map((draft, index) => {
        const item = document.createElement('li');
        const words = document.createElement('p');
        words.textContent = draft.text;
        if (draft.pick !== null) {
          const where = document.createElement('p');
          where.className = 'pick-line';
          where.textContent = pickTitle(draft.pick);
          item.append(where);
        }
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'quiet-button';
        remove.textContent = 'Remove';
        remove.disabled = pending !== null && index < pending.notes.length;
        remove.addEventListener('click', () => {
          drop([draft.pickId]);
          drafts.splice(index, 1);
          renderDrafts();
        });
        item.append(words, remove);
        return item;
      }),
    );
    renderToggle();
    add.disabled = drafts.length >= SEND_NOTES_MAX;
    sendButton.disabled = sending;
    sendButton.textContent = sending ? 'Sending…' : 'Send feedback';
  }

  function renderSent(): void {
    sentEmpty.hidden = sent.length > 0;
    sentList.replaceChildren(
      ...sent.map((note) => {
        const item = document.createElement('li');
        const words = document.createElement('p');
        words.textContent = note.text;
        const status = document.createElement('p');
        status.className = `status status-${note.status ?? 'unknown'}`;
        status.textContent = note.status === null ? '' : STATUS_WORDS[note.status](note, builder);
        item.append(words, status);
        if (note.reply !== null) {
          const reply = document.createElement('blockquote');
          reply.textContent = note.reply;
          item.append(reply);
        }
        return item;
      }),
    );
  }

  function addDraft(fromSend = false): boolean {
    const words = box.value.trim().slice(0, NOTE_TEXT_MAX);
    if (drafts.length >= SEND_NOTES_MAX) {
      sendText.textContent = FULL;
      // A refused pick leaves no badge behind; a Send keeps it for after.
      if (half !== null && !fromSend) {
        drop([half.id]);
        half = null;
        renderPicker();
      }
      return false;
    }
    if (words === '') {
      if (half !== null) sendText.textContent = NEEDS_WORDS;
      return false;
    }
    // A pick keeps its own route; words alone carry the frame's current one.
    drafts.push({
      text: words,
      route: half?.route ?? route,
      pick: half?.pick ?? null,
      pickId: half?.id ?? null,
    });
    half = null;
    box.value = '';
    sendText.textContent = '';
    renderPicker();
    renderDrafts();
    return true;
  }

  async function sendDrafts(): Promise<void> {
    if (pending === null) {
      addDraft(true);
      if (drafts.length === 0) {
        sendText.textContent = 'Write a note first.';
        return;
      }
      pending = {
        sendId: crypto.randomUUID(),
        notes: [...drafts],
        sentAt: new Date().toISOString(),
      };
    }
    sending = true;
    sendText.textContent = '';
    renderDrafts();
    const batch = pending;
    const answer = await send(batch);
    sending = false;
    // The router answered for good: the send id is spent and the notes can be changed again. Only a call
    // that never reached it, or met a 5xx, keeps the batch to retry under the same id.
    if (answer.kind !== 'failed' && answer.kind !== 'reload') pending = null;
    switch (answer.kind) {
      case 'ok': {
        drafts.splice(0, batch.notes.length);
        drop(batch.notes.map((note) => note.pickId));
        sent = [...sent, ...answer.value.filter((note) => !sent.some((had) => had.id === note.id))];
        const left = drafts.length > 0 || box.value.trim() !== '';
        sendText.textContent = left ? LEFT_BEHIND : 'Sent.';
        renderSent();
        break;
      }
      case 'over_limit':
        sendText.textContent = OVER_LIMIT;
        break;
      case 'too_large':
        sendText.textContent = TOO_LARGE;
        break;
      case 'refused':
        sendText.textContent = REFUSED;
        break;
      case 'failed':
        sendText.textContent = "Couldn't reach the router. Your notes are still here; Send again.";
        break;
      case 'password_required':
      case 'wrong_password':
      case 'ended':
      case 'signed_out':
      case 'reload':
        standing(answer);
        break;
    }
    renderDrafts();
  }

  select.addEventListener('click', () => {
    setSelecting(!selecting);
    // The page has to be in sight to be picked from.
    setOpen(!selecting);
  });
  panelToggle.addEventListener('click', () => {
    const open = panel.classList.contains('panel-open');
    if (!open && selecting) setSelecting(false);
    setOpen(!open);
  });
  const close = () => {
    setOpen(false);
  };
  element('scrim', HTMLDivElement).addEventListener('click', close);
  closeOnSwipeDown(panel, element('panel-top', HTMLDivElement), close);
  // The app ends where the closed bar starts, and a notice makes the bar taller.
  const bar = element('panel-bar', HTMLDivElement);
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--bar', `${String(bar.offsetHeight)}px`);
  }).observe(bar);
  chipRemove.addEventListener('click', () => {
    if (half === null) return;
    drop([half.id]);
    half = null;
    renderPicker();
  });
  add.addEventListener('click', () => addDraft());
  sendButton.addEventListener('click', () => void sendDrafts());

  renderPicker();

  return {
    link(frame) {
      picker = frame;
    },
    frameLoaded() {
      // The picker says `ready` as its script runs, normally before the load event: a ready since the last
      // load belongs to this document. With none, Select is off and disabled at once, whatever the last page
      // had, and the line shows if none comes within a moment; a later ready brings the toggle back.
      const had = readySinceLoad;
      readySinceLoad = false;
      window.clearTimeout(readyTimer);
      if (had) return;
      route = REVIEW_ENTRY_PATH;
      available = false;
      gaveUp = false;
      renderPicker();
      readyTimer = window.setTimeout(() => {
        if (readySinceLoad) return;
        gaveUp = true;
        renderPicker();
      }, READY_WITHIN_MS);
    },
    refusePick(id) {
      drop([id]);
    },
    fromFrame(message) {
      switch (message.kind) {
        case 'ready':
          readySinceLoad = true;
          window.clearTimeout(readyTimer);
          available = true;
          gaveUp = false;
          route = message.route || REVIEW_ENTRY_PATH;
          // A new page, or a reload, picks up where Select stood.
          picker?.post({ v: 1, kind: 'select', on: selecting });
          renderPicker();
          break;
        case 'route':
          route = message.route;
          break;
        case 'picked':
          if (!selecting) {
            drop([message.id]);
            break;
          }
          if (drafts.length >= SEND_NOTES_MAX) {
            sendText.textContent = FULL;
            drop([message.id]);
            setOpen(true);
            break;
          }
          if (half !== null) drop([half.id]);
          half = { id: message.id, route: message.route, pick: message.pick };
          sendText.textContent = '';
          setSelecting(false);
          setOpen(true);
          break;
      }
    },
    show(view) {
      builder = view.builder;
      sent = view.notes;
      renderSent();
      renderDrafts();
    },
  };
}
