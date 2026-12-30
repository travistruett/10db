import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  dictationCancel,
  dictationStart,
  dictationStop,
  type DictationEvent,
} from '../desktop/tauri';
import { createListeners } from '../shell/listeners';

/** How long after Done the last event may take; then the words heard so far are used. */
const FINISH_WITHIN_MS = 3000;

/** What is left to say once a recording has ended. */
export type DictationNotice =
  | { readonly kind: 'denied' | 'no_microphone' | 'stopped' }
  /** Cancelled with words heard, which Put Back restores. */
  | { readonly kind: 'cancelled'; readonly words: string };

export type DictationView =
  | { readonly phase: 'idle' }
  | { readonly phase: 'preparing'; readonly what: 'permission' | 'download' | null }
  | {
      readonly phase: 'recording' | 'finishing';
      /** Where the words go. */
      readonly place: Place;
      readonly words: string;
    };

/** Where the cursor was when listening began. */
export interface Place {
  /** The draft's text then: once it has changed, the words go at the end. */
  readonly text: string;
  /** Positions in the shown text; null for the end. */
  readonly selection: readonly [number, number] | null;
}

/**
 * Puts words in the draft they were spoken in; `onScreen` while its composer is still drawn, `final` when
 * the recording ended well with them.
 */
export type LandWords = (words: string, place: Place, onScreen: boolean, final: boolean) => void;

export interface DictationStart {
  readonly land: LandWords;
  /** The place as the cursor is now. */
  readonly takePlace: () => Place;
  /** macOS Dictation was started instead. */
  readonly onSystem: () => void;
  readonly onError: (message: string) => void;
}

interface Recording {
  readonly land: LandWords;
  readonly takePlace: () => Place;
  /** Taken as listening begins. */
  place: Place | null;
  /** What takes the words in `land`'s place when the recording ends well: a send pressed while it ran. */
  send: LandWords | null;
  words: string;
  timer: number | null;
}

interface State {
  readonly view: DictationView;
  readonly notice: DictationNotice | null;
}

const IDLE: DictationView = { phase: 'idle' };

/**
 * Tells the composer that started last that another has: until then the shell's one recording is its own,
 * and only it may stop or cancel.
 */
let newest: (() => void) | null = null;

/** A command that fails leaves nothing to do: the finishing limit still ends the recording. */
function ignore(): void {
  return;
}

/** One composer's recording. It outlives the composer, so words still on their way reach their draft. */
class Recorder {
  private onScreen = false;
  private state: State = { view: IDLE, notice: null };
  private recording: Recording | null = null;
  private readonly listeners = createListeners();
  private readonly levels = new Set<(level: number) => void>();

  readonly subscribe = this.listeners.subscribe;

  /** How loud each moment is, 0 to 1: kept out of the state, so it redraws only what listens. */
  readonly onLevel = (listener: (level: number) => void): (() => void) => {
    this.levels.add(listener);
    return () => {
      this.levels.delete(listener);
    };
  };
  readonly snapshot = (): State => this.state;

  readonly start = ({ land, takePlace, onSystem, onError }: DictationStart): void => {
    if (this.recording !== null) return;
    const recording: Recording = {
      land,
      takePlace,
      place: null,
      send: null,
      words: '',
      timer: null,
    };
    this.recording = recording;
    if (newest !== this.overtaken) newest?.();
    newest = this.overtaken;
    this.show({ phase: 'preparing', what: null });
    dictationStart((event) => {
      this.hear(recording, event);
    }).then(
      (started) => {
        if (started !== 'system' || this.recording !== recording) return;
        this.end(null);
        onSystem();
      },
      (cause: unknown) => {
        if (this.recording !== recording) return;
        this.end(null);
        onError(cause instanceof Error ? cause.message : String(cause));
      },
    );
  };

  /** Finishes the recording; `send` takes the words instead of the draft, unless it fails or is cancelled. */
  readonly done = (send?: LandWords): void => {
    if (send !== undefined && this.recording !== null) this.recording.send = send;
    if (this.state.view.phase !== 'recording') return;
    this.finish();
    void dictationStop().catch(ignore);
  };

  readonly cancel = (): void => {
    const recording = this.recording;
    if (recording === null) return;
    const { words } = recording;
    this.end(words.trim() === '' ? null : { kind: 'cancelled', words });
    if (newest === this.overtaken) void dictationCancel().catch(ignore);
  };

  readonly putBack = (land: LandWords, place: Place): void => {
    const { notice } = this.state;
    if (notice?.kind !== 'cancelled') return;
    this.forget();
    land(notice.words, place, this.onScreen, false);
  };

  /** An edit or a send: what was left to say is dropped. */
  readonly forget = (): void => {
    if (this.state.notice !== null) this.publish({ view: this.state.view, notice: null });
  };

  /** The screen was left: the words are kept, and one not yet listening is dropped. */
  private readonly leave = (): void => {
    if (this.state.view.phase === 'preparing') this.cancel();
    else this.done();
  };

  /** Another composer started: the shell stops this recording, whose `done` still arrives. */
  private readonly overtaken = (): void => {
    if (this.state.view.phase === 'preparing') this.end(null);
    else if (this.state.view.phase === 'recording') this.finish();
  };

  /** The composer is drawn, until the returned call, which ends the recording. */
  readonly attach = (): (() => void) => {
    this.onScreen = true;
    return () => {
      this.onScreen = false;
      this.leave();
    };
  };

  private finish(): void {
    const recording = this.recording;
    const { view } = this.state;
    if (recording === null || view.phase !== 'recording') return;
    this.show({ ...view, phase: 'finishing' });
    recording.timer = window.setTimeout(() => {
      this.end(null);
      if (newest === this.overtaken) void dictationCancel().catch(ignore);
      // The final words never came, so a send that waited for them doesn't go.
      this.deliver(recording, recording.words, false);
    }, FINISH_WITHIN_MS);
  }

  private hear(recording: Recording, event: DictationEvent): void {
    if (this.recording !== recording) return;
    switch (event.type) {
      case 'preparing':
        this.show({ phase: 'preparing', what: event.what });
        return;
      case 'listening':
        this.listening(recording);
        return;
      case 'level':
        this.listening(recording);
        for (const listener of this.levels) listener(event.value);
        return;
      case 'words':
        recording.words = event.text;
        this.listening(recording);
        return;
      case 'done':
        this.end(null);
        this.complete(recording, event.text);
        return;
      case 'failed': {
        const kind = event.code === 'engine' || event.code === 'helper' ? 'stopped' : event.code;
        this.end({ kind });
        this.deliver(recording, recording.words, false);
        return;
      }
    }
  }

  /** Draws the recording and its words, taking the place the first time. */
  private listening(recording: Recording): void {
    const { view } = this.state;
    const { words } = recording;
    if (view.phase === 'recording' || view.phase === 'finishing') {
      if (view.words !== words) this.show({ ...view, words });
      return;
    }
    recording.place = recording.takePlace();
    this.show({ phase: 'recording', place: recording.place, words });
  }

  /** The recording ended as it should: a send that waits for the words takes them. */
  private complete(recording: Recording, words: string): void {
    // A screen that was left sends nothing: the words wait in its draft.
    if (recording.send !== null && this.onScreen) {
      recording.send(words, recording.place ?? recording.takePlace(), true, true);
    } else this.deliver(recording, words, true);
  }

  private deliver(recording: Recording, words: string, final: boolean): void {
    if (words.trim() === '') return;
    recording.land(words, recording.place ?? recording.takePlace(), this.onScreen, final);
  }

  private end(notice: DictationNotice | null): void {
    const timer = this.recording?.timer ?? null;
    if (timer !== null) window.clearTimeout(timer);
    this.recording = null;
    this.publish({ view: IDLE, notice });
  }

  private show(view: DictationView): void {
    this.publish({ view, notice: null });
  }

  private publish(state: State): void {
    this.state = state;
    this.listeners.notify();
  }
}

/**
 * Dictation for one composer: idle, preparing, recording, finishing. Leaving the screen stops the recording
 * and keeps its words, and the shell does the same when the window is closed. A window another app covers
 * records on: the page counts as hidden then too, so its visibility can't tell the two apart.
 */
export function useDictation() {
  const [recorder] = useState(() => new Recorder());
  const { view, notice } = useSyncExternalStore(recorder.subscribe, recorder.snapshot);
  useEffect(() => recorder.attach(), [recorder]);
  const { start, done, cancel, putBack, forget, onLevel } = recorder;
  return { view, notice, start, done, cancel, putBack, forget, onLevel };
}
