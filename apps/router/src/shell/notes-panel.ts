import type { ReviewNoteStatus } from '@10db/contracts';
import { element } from './shell-markup';
import {
  NOTE_TEXT_MAX,
  SEND_NOTES_MAX,
  send,
  type Answer,
  type PendingSend,
  type SentNote,
  type ShellView,
} from './shell-calls';

// The side panel: the notes being written, Send, and each sent note with its status in the reviewer's
// words and the builder's reply under it. Notes being written live only in memory, through a new version
// and the Mac asleep.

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
const LEFT_BEHIND = "Sent the earlier notes. The ones still here aren't sent yet: Send again.";

export interface NotesPanel {
  show(view: ShellView): void;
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

  const drafts: string[] = [];
  let pending: PendingSend | null = null;
  let sending = false;
  let builder = '';
  let sent: SentNote[] = [];
  box.maxLength = NOTE_TEXT_MAX;

  function renderDrafts(): void {
    draftList.replaceChildren(
      ...drafts.map((draft, index) => {
        const item = document.createElement('li');
        const words = document.createElement('p');
        words.textContent = draft;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'quiet-button';
        remove.textContent = 'Remove';
        remove.disabled = pending !== null && index < pending.texts.length;
        remove.addEventListener('click', () => {
          drafts.splice(index, 1);
          renderDrafts();
        });
        item.append(words, remove);
        return item;
      }),
    );
    add.disabled = drafts.length >= SEND_NOTES_MAX;
    sendButton.disabled = sending;
    sendButton.textContent = sending ? 'Sending…' : `Send to ${builder}`;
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

  function addDraft(): boolean {
    const draft = box.value.trim().slice(0, NOTE_TEXT_MAX);
    if (draft === '') return false;
    if (drafts.length >= SEND_NOTES_MAX) {
      sendText.textContent = `A Send holds at most ${String(SEND_NOTES_MAX)} notes. Send these first.`;
      return false;
    }
    drafts.push(draft);
    box.value = '';
    sendText.textContent = '';
    renderDrafts();
    return true;
  }

  async function sendDrafts(): Promise<void> {
    if (pending === null) {
      addDraft();
      if (drafts.length === 0) {
        sendText.textContent = 'Write a note first.';
        return;
      }
      pending = {
        sendId: crypto.randomUUID(),
        texts: [...drafts],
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
        drafts.splice(0, batch.texts.length);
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

  add.addEventListener('click', addDraft);
  sendButton.addEventListener('click', () => void sendDrafts());

  return {
    show(view) {
      builder = view.builder;
      sent = view.notes;
      renderSent();
      renderDrafts();
    },
  };
}
