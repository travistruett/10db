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
// only in memory, through a new version and the Mac asleep. A switch says what a click on the app does: Browse
// uses it, Select picks what a note is about, and stays on for the next one. The picker in the app's frame is told,
// by `postMessage`, when Select is on and which picks to drop; what it reports back was checked before it got here.

const STATUS_WORDS = {
  sent: () => 'On its way',
  received: (_note, builder) => `${builder} has it`,
  deciding: (_note, builder) => `${builder} is deciding`,
  working: () => 'Being worked on',
  done: (note) => (note.version === null ? 'Done' : `Done in v${String(note.version)}`),
  declined: () => 'Not doing this one',
  undelivered: () => "Couldn't be delivered",
} satisfies Record<ReviewNoteStatus, (note: SentNote, builder: string) => string>;

const OVER_LIMIT =
  'This link takes at most 10 Sends an hour and 50 in all. Your notes are still here.';
const TOO_LARGE = 'These notes are too long to send together. Remove one and Send again.';
const REFUSED = "The review server wouldn't take these notes. Your notes are still here.";
const FULL = `A Send holds at most ${String(SEND_NOTES_MAX)} notes. Send these first.`;
const NO_PICKER = "Selecting isn't available on this page. Write what you mean.";
const NEEDS_WORDS = 'Write what should change before adding it.';
/** How long a loaded page has to say `ready` before Select gives up. */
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

/** What a reviewer calls an element that shows no words, by its tag. */
const NAMES = new Map([
  ['a', 'A link'],
  ['button', 'A button'],
  ['canvas', 'A picture'],
  ['img', 'A picture'],
  ['input', 'A field'],
  ['path', 'A picture'],
  ['select', 'A field'],
  ['svg', 'A picture'],
  ['textarea', 'A field'],
  ['video', 'A video'],
]);

/** The pick as a reviewer reads it: the start of its words, else what kind of thing it is. */
function pickTitle({ text, tag, area }: ReviewPick): string {
  const words = `“${text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text}”`;
  if (area !== undefined) return text === '' ? 'The area you drew' : `The area with ${words}`;
  return text === '' ? (NAMES.get(tag) ?? 'A part of the page') : words;
}

function paragraph(className: string, text: string): HTMLParagraphElement {
  const line = document.createElement('p');
  line.className = className;
  line.textContent = text;
  return line;
}

/** `standing` takes the answers that end the panel's use: ended, signed out, or a new version. */
export function notesPanel(standing: (answer: Answer<unknown>) => void): NotesPanel {
  const box = element('note-text', HTMLTextAreaElement);
  const add = element('add-note', HTMLButtonElement);
  const draftSection = element('drafts-section', HTMLElement);
  const draftList = element('drafts', HTMLOListElement);
  const sendButton = element('send', HTMLButtonElement);
  const sendLabel = element('send-label', HTMLSpanElement);
  const sendCount = element('send-count', HTMLSpanElement);
  const repliesText = element('replies-text', HTMLParagraphElement);
  const sendText = element('send-text', HTMLParagraphElement);
  const sentList = element('sent', HTMLOListElement);
  const sentSection = element('sent-section', HTMLElement);

  const panel = element('panel', HTMLElement);
  const panelToggle = element('panel-toggle', HTMLButtonElement);
  const browse = element('browse', HTMLButtonElement);
  const select = element('select', HTMLButtonElement);
  const modeText = element('mode-text', HTMLParagraphElement);
  const frameRing = element('selecting', HTMLDivElement);
  const chip = element('pick-chip', HTMLDivElement);
  const chipPin = element('pick-chip-pin', HTMLSpanElement);
  const chipText = element('pick-chip-text', HTMLSpanElement);
  const chipRemove = element('pick-chip-remove', HTMLButtonElement);

  const drafts: DraftNote[] = [];
  /** The pick above the note box, not yet added as a note. */
  let half: { id: string; route: string; pick: ReviewPick } | null = null;
  /** The picks badged on the page in the frame, in the order the picker numbers them. A page load leaves none. */
  let badged: string[] = [];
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
  /** How many notes the last Send took, which its button says until there is something else to send. */
  let justSent = 0;
  let sent: SentNote[] = [];
  box.maxLength = NOTE_TEXT_MAX;
  const verb = window.matchMedia('(pointer: coarse)').matches ? 'tap' : 'click';
  const hint = element('selecting-text', HTMLParagraphElement);
  /** Whether a drag in this page's Select draws a box. */
  let draws = false;

  /** Puts a pick's number on a pin, the same one its badge on the page has; none when the page has no badge. */
  function number(pin: HTMLElement, id: string | null): HTMLElement {
    const at = id === null ? -1 : badged.indexOf(id);
    pin.hidden = at < 0;
    pin.textContent = String(at + 1);
    return pin;
  }

  /** The note box, ready to type in. On a phone that would bring the keyboard up over the sheet. */
  function focusBox(): void {
    if (verb === 'click') box.focus();
  }

  /** Opens or closes the sheet a narrow screen shows the panel as; a wide one shows it all, open or not. */
  function setOpen(on: boolean): void {
    panel.classList.toggle('panel-open', on);
    renderToggle();
  }

  function renderToggle(): void {
    const open = panel.classList.contains('panel-open');
    panelToggle.setAttribute('aria-expanded', String(open));
    panelToggle.textContent = open
      ? 'Close'
      : drafts.length === 0
        ? 'Write a Note'
        : `${String(drafts.length)} Not Sent`;
  }

  function renderPicker(): void {
    const picking = selecting && available;
    select.disabled = !available;
    select.setAttribute('aria-pressed', String(picking));
    browse.setAttribute('aria-pressed', String(!picking));
    panel.classList.toggle('panel-selecting', picking);
    frameRing.hidden = !picking;
    hint.hidden = half !== null;
    const drag = draws ? ', or drag a box,' : '';
    hint.textContent = `${verb === 'tap' ? 'Tap' : 'Click'} anything${drag} to write a note about it`;
    modeText.textContent =
      gaveUp && !available
        ? NO_PICKER
        : picking
          ? `Now ${verb} anything in the app${drag} to write a note about it. Browse goes back to using the app.`
          : `Press Select, then ${verb} anything in the app${drag} to write a note about it.`;
    chip.hidden = half === null;
    chipText.textContent = half === null ? '' : pickTitle(half.pick);
    number(chipPin, half?.id ?? null);
    renderToggle();
    renderActions();
  }

  function sendWords(): string {
    if (sending) return 'Sending…';
    if (justSent === 0) return 'Send Feedback';
    return justSent === 1 ? 'Note Sent' : `${String(justSent)} Notes Sent`;
  }

  /** Add Note and Send, by what there is to add and to send. */
  function renderActions(): void {
    const written = box.value.trim() !== '';
    add.disabled = drafts.length >= SEND_NOTES_MAX || (!written && half === null);
    const count = drafts.length + (written ? 1 : 0);
    if (count > 0) justSent = 0;
    sendButton.disabled = sending || count === 0;
    sendButton.classList.toggle('sent', justSent > 0);
    sendLabel.textContent = sendWords();
    sendCount.textContent = String(count);
    sendCount.hidden = sending || count === 0;
  }

  function drop(ids: (string | null)[]): void {
    const real = ids.filter((id) => id !== null);
    badged = badged.filter((id) => !real.includes(id));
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
        if (draft.pick !== null) {
          const where = document.createElement('div');
          where.className = 'pick-line';
          const pin = document.createElement('span');
          pin.className = 'pin';
          where.append(number(pin, draft.pickId), paragraph('pick-name', pickTitle(draft.pick)));
          item.append(where);
        }
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', 'Remove this note');
        remove.disabled = pending !== null && index < pending.notes.length;
        remove.addEventListener('click', () => {
          drop([draft.pickId]);
          drafts.splice(index, 1);
          renderDrafts();
          renderPicker();
        });
        item.append(paragraph('words', draft.text), remove);
        return item;
      }),
    );
    draftSection.hidden = drafts.length === 0;
    renderToggle();
    renderActions();
  }

  function renderSent(): void {
    sentSection.hidden = sent.length === 0;
    repliesText.hidden = sent.some((note) => note.reply !== null);
    sentList.replaceChildren(
      ...sent.map((note) => {
        const item = document.createElement('li');
        item.append(paragraph('words', note.text));
        if (note.status !== null)
          item.append(
            paragraph(`status status-${note.status}`, STATUS_WORDS[note.status](note, builder)),
          );
        if (note.reply !== null) {
          const reply = document.createElement('blockquote');
          reply.append(paragraph('reply-from', builder), paragraph('words', note.reply));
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
        if (left) sendText.textContent = LEFT_BEHIND;
        else {
          justSent = batch.notes.length;
          // A phone's keyboard would cover what was sent.
          box.blur();
        }
        // All said: the app works as itself again.
        if (!left && half === null) setSelecting(false);
        else renderPicker();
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
        sendText.textContent =
          "Couldn't reach the review server. Your notes are still here; Send again.";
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

  // Either way the reviewer turns to the app, so the sheet gives way to it.
  const switchTo = (on: boolean) => {
    setSelecting(on);
    setOpen(false);
  };
  browse.addEventListener('click', () => {
    switchTo(false);
  });
  select.addEventListener('click', () => {
    switchTo(true);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && selecting) setSelecting(false);
  });
  panelToggle.addEventListener('click', () => {
    setOpen(!panel.classList.contains('panel-open'));
  });
  const close = () => {
    setOpen(false);
  };
  element('scrim', HTMLDivElement).addEventListener('click', close);
  closeOnSwipeDown(panel, element('panel-top', HTMLDivElement), close);
  // The app ends where the closed bar starts, and a notice makes the bar taller.
  const bar = element('panel-bar', HTMLDivElement);
  // Safari scrolls the page up to show the note's box before it makes room for the keyboard, and leaves it there. The
  // page itself never scrolls, so it goes back.
  window.visualViewport?.addEventListener('resize', () => {
    window.scrollTo(0, 0);
  });
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--bar', `${String(bar.offsetHeight)}px`);
  }).observe(bar);
  chipRemove.addEventListener('click', () => {
    if (half === null) return;
    drop([half.id]);
    half = null;
    renderPicker();
  });
  add.addEventListener('click', () => {
    addDraft();
    focusBox();
  });
  box.addEventListener('input', renderActions);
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
          draws = message.areas === true && verb === 'click';
          badged = [];
          window.clearTimeout(readyTimer);
          available = true;
          gaveUp = false;
          route = message.route || REVIEW_ENTRY_PATH;
          // A new page, or a reload, picks up where Select stood.
          picker?.post({ v: 1, kind: 'select', on: selecting });
          renderPicker();
          renderDrafts();
          break;
        case 'route':
          route = message.route;
          break;
        case 'picked':
          if (!selecting) {
            drop([message.id]);
            break;
          }
          // On to the next thing: words written about the last one are its note, not this one's.
          if (half !== null && box.value.trim() !== '') addDraft();
          if (drafts.length >= SEND_NOTES_MAX) {
            sendText.textContent = FULL;
            drop([message.id]);
            setOpen(true);
            break;
          }
          badged.push(message.id);
          if (half !== null) drop([half.id]);
          half = { id: message.id, route: message.route, pick: message.pick };
          sendText.textContent = '';
          justSent = 0;
          // Select stays on for the next one; saying so also ends the picker's wait for an answer.
          setSelecting(true);
          setOpen(true);
          focusBox();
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
