// Dictation in a note: 10db's own recording, which the shell runs, with its words typed in as they are
// heard. A note saved meanwhile closes at once, and its pick goes when the last words are in. The page
// shares this world, so whatever it must not do is the shell's to refuse (`preview/dictation.rs`).

import { caretAfterReplace, replaceSpan, withWords, type Span } from '../conversation/drafts';
import { channel, refusalOf, type DictationAsk } from './channel';
import { drawDictation, type NoteDictationParts } from './overlay';

/** How long the last words may take once the recording is asked to end; then the ones heard so far stand. */
const LAST_WORDS_WITHIN_MS = 3_000;
/** How long a saved note waits for the project's names to be spelled. */
const NAMES_WITHIN_MS = 1_000;
/** How long the tidied words may take: a little over what the main window gives the model. */
const TIDY_WITHIN_MS = 13_000;
/** The shell refuses a start within 3 s of the last, so one pressed for sooner waits here; with some to spare. */
const START_EVERY_MS = 3_250;

const PREPARING: Readonly<Record<string, string>> = {
  permission: 'Waiting for permission to use the microphone…',
  download: 'Downloading the speech model…',
};
const FAILED: Readonly<Record<string, string>> = {
  denied:
    "10db Dictation can't use the microphone: System Settings › Privacy & Security › Microphone",
  no_microphone: 'No microphone found',
};

interface Take {
  /** This page's number for the recording, by which the shell's events name it. */
  readonly id: number;
  phase: 'preparing' | 'recording' | 'finishing' | 'tidying';
  /** What preparing waits for, in words. */
  waitsFor: string;
  /** The note as it was when listening began: the words go over what was selected. */
  place: { readonly text: string; readonly selection: readonly [number, number] } | null;
  words: string;
  /** Stop was pressed, so the model tidies the words up; else only the project's names are spelled. */
  asked: boolean;
  /** Where the final words are in the note, once they are in. */
  span: Span | null;
  /** Takes the note's text once that is final, for a note already saved and closed. */
  saved: ((note: string) => void) | null;
  timer: number;
}

export interface NoteDictation {
  /** The microphone's button: starts, gives up a start, or stops. */
  press(): void;
  /** ↩: stops a recording; false when there is none, and the key is the note's. */
  enter(): boolean;
  /** Esc: gives the recording up, and the note is as it was; false when there is none. */
  escape(): boolean;
  /** The note closes with nothing kept. */
  drop(): void;
  /** The builder typed in the note: it is theirs now, and a tidy-up on its way is dropped. */
  edited(): void;
  /** The note closes and is saved: its final text, or null when it is as it stands. */
  save(): Promise<string> | null;
  /** The shell's events. */
  heard(id: unknown, event: unknown): void;
  tidied(id: unknown, words: unknown): void;
}

function field(from: unknown, name: string): unknown {
  return typeof from === 'object' && from !== null ? Reflect.get(from, name) : undefined;
}

/** The note with the words heard so far. */
function noteWith({ place, words }: Take): string {
  if (place === null) return '';
  return words.trim() === '' ? place.text : withWords(place.text, words, place.selection).value;
}

export function createNoteDictation(
  text: HTMLTextAreaElement,
  parts: NoteDictationParts,
  say: (message: string) => void,
): NoteDictation {
  /** Those the shell still has something to say about: the open note's, and those of notes just saved. */
  const takes = new Map<number, Take>();
  let current: Take | null = null;
  // Begun anywhere, so an answer meant for the page before a reload finds nothing here.
  let lastId = Math.floor(Math.random() * 2 ** 31);
  let lastStart = -START_EVERY_MS;

  const tell = (ask: Exclude<DictationAsk, 'start'>, { id }: Take): void => {
    // A shell that doesn't answer leaves nothing to do: the limits above still end it here.
    void channel.dictate(ask, id).catch(() => undefined);
  };

  function draw(): void {
    text.readOnly = current?.phase === 'recording' || current?.phase === 'finishing';
    drawDictation(parts, {
      phase: current?.phase ?? 'idle',
      says:
        current?.phase === 'preparing'
          ? current.waitsFor
          : current?.phase === 'tidying' && current.asked
            ? 'Tidying up…'
            : '',
    });
  }

  function write(value: string, caret: number): void {
    text.value = value;
    text.setSelectionRange(caret, caret);
    if (caret === value.length) text.scrollTop = text.scrollHeight;
  }

  /** The recording is over, and `note` is what it left. */
  function end(take: Take, note: string): void {
    window.clearTimeout(take.timer);
    takes.delete(take.id);
    if (current === take) {
      current = null;
      draw();
    }
    take.saved?.(note);
  }

  function limit(take: Take, ms: number, over: () => void): void {
    window.clearTimeout(take.timer);
    take.timer = window.setTimeout(over, ms);
  }

  function start(): void {
    lastId += 1;
    const take: Take = {
      id: lastId,
      phase: 'preparing',
      waitsFor: 'Starting…',
      place: null,
      words: '',
      asked: false,
      span: null,
      saved: null,
      timer: 0,
    };
    takes.set(take.id, take);
    current = take;
    draw();
    const wait = lastStart + START_EVERY_MS - performance.now();
    if (wait > 0) {
      limit(take, wait, () => {
        ask(take);
      });
    } else ask(take);
  }

  function ask(take: Take): void {
    lastStart = performance.now();
    // macOS Dictation, where the shell has to start that instead, types in the field that has the focus.
    text.focus();
    channel.dictate('start', take.id).then(
      (started) => {
        if (started === 'system' && takes.has(take.id)) end(take, text.value);
      },
      (error: unknown) => {
        if (!takes.has(take.id)) return;
        end(take, text.value);
        say(refusalOf(error));
      },
    );
  }

  /** Asks for the last words. */
  function finish(take: Take, ask: 'stop' | 'save'): void {
    take.phase = 'finishing';
    take.asked = ask === 'stop';
    limit(take, LAST_WORDS_WITHIN_MS, () => {
      tell('cancel', take);
      end(take, noteWith(take));
    });
    tell(ask, take);
  }

  function giveUp(take: Take): void {
    if (take.phase !== 'tidying') {
      tell('cancel', take);
      if (take.place !== null) write(take.place.text, take.place.selection[1]);
    }
    end(take, text.value);
  }

  /** Draws the words heard so far, taking the place for them the first time. */
  function hear(take: Take, words: string): void {
    if (take.phase === 'preparing') {
      take.phase = 'recording';
      take.place = {
        text: text.value,
        selection: [text.selectionStart, text.selectionEnd],
      };
      draw();
    }
    if (words === take.words || take.place === null) return;
    take.words = words;
    if (current !== take || words.trim() === '') return;
    const next = withWords(take.place.text, words, take.place.selection);
    write(next.value, next.caret);
  }

  /** The last words are in: they stand as heard until the answer about them comes. */
  function settle(take: Take, words: string): void {
    const { place } = take;
    const said = words.trim();
    if (place === null || said === '') {
      if (place !== null && current === take) write(place.text, place.selection[1]);
      end(take, place?.text ?? text.value);
      return;
    }
    const next = withWords(place.text, said, place.selection);
    take.phase = 'tidying';
    take.span = { value: next.value, start: next.start, words: said };
    if (current === take) {
      write(next.value, next.caret);
      draw();
    }
    limit(take, take.saved === null ? TIDY_WITHIN_MS : NAMES_WITHIN_MS, () => {
      end(take, next.value);
    });
  }

  return {
    press() {
      const take = current;
      if (take?.phase === 'preparing') giveUp(take);
      else if (take?.phase === 'recording') {
        finish(take, 'stop');
        draw();
      } else if (take?.phase !== 'finishing') {
        if (take !== null) giveUp(take);
        start();
      }
    },
    enter() {
      if (current?.phase !== 'recording') return false;
      finish(current, 'stop');
      draw();
      return true;
    },
    escape() {
      const take = current;
      if (take === null) return false;
      giveUp(take);
      return take.phase !== 'tidying';
    },
    drop() {
      if (current !== null) giveUp(current);
    },
    edited() {
      if (current?.phase === 'tidying') giveUp(current);
    },
    save() {
      const take = current;
      if (take === null) return null;
      if (take.phase === 'preparing' || take.phase === 'tidying') {
        giveUp(take);
        return null;
      }
      finish(take, 'save');
      current = null;
      draw();
      return new Promise((resolve) => {
        take.saved = resolve;
      });
    },
    heard(id, event) {
      const take = typeof id === 'number' ? takes.get(id) : undefined;
      const type = field(event, 'type');
      if (take === undefined) {
        // Given up before the shell had begun it: it must not go on with nobody to hear it.
        if (typeof id === 'number' && type !== 'done' && type !== 'failed')
          void channel.dictate('cancel', id).catch(() => undefined);
        return;
      }
      if (type === 'preparing') {
        take.waitsFor = PREPARING[String(field(event, 'what'))] ?? take.waitsFor;
        draw();
      } else if (type === 'listening') hear(take, take.words);
      else if (type === 'level') {
        hear(take, take.words);
        const level = field(event, 'value');
        if (current === take && typeof level === 'number') parts.level(level);
      } else if (type === 'words') hear(take, String(field(event, 'text')));
      else if (type === 'done') settle(take, String(field(event, 'text')));
      else if (type === 'failed') {
        say(FAILED[String(field(event, 'code'))] ?? 'Dictation stopped');
        end(take, take.place === null ? text.value : noteWith(take));
      }
    },
    tidied(id, words) {
      const take = typeof id === 'number' ? takes.get(id) : undefined;
      if (take?.span == null) return;
      const { span } = take;
      const to = typeof words === 'string' ? words.trim() : '';
      const next = to === '' ? span : replaceSpan(span, to);
      if (current === take && next !== span && text.value === span.value)
        write(next.value, caretAfterReplace(span, to, text.selectionStart));
      end(take, next.value);
    },
  };
}
