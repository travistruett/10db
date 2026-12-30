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
      /** When the helper began to listen, in epoch milliseconds. */
      readonly since: number;
      /** 0 to 1. */
      readonly level: number;
      readonly words: string;
    };

/** Puts words in the draft they were spoken in; `onScreen` while its composer is still drawn. */
export type LandWords = (words: string, onScreen: boolean) => void;

export interface DictationStart {
  readonly land: LandWords;
  /** macOS Dictation was started instead. */
  readonly onSystem: () => void;
  readonly onError: (message: string) => void;
}

interface Recording {
  readonly land: LandWords;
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

  readonly subscribe = this.listeners.subscribe;
  readonly snapshot = (): State => this.state;

  readonly start = ({ land, onSystem, onError }: DictationStart): void => {
    if (this.recording !== null) return;
    const recording: Recording = { land, words: '', timer: null };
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

  readonly done = (): void => {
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

  readonly putBack = (land: LandWords): void => {
    const { notice } = this.state;
    if (notice?.kind !== 'cancelled') return;
    this.forget();
    land(notice.words, this.onScreen);
  };

  /** An edit or a send: what was left to say is dropped. */
  readonly forget = (): void => {
    if (this.state.notice !== null) this.publish({ view: this.state.view, notice: null });
  };

  /** The screen was left or the window hid: the words are kept, and one not yet listening is dropped. */
  private readonly leave = (): void => {
    if (this.state.view.phase === 'preparing') this.cancel();
    else this.done();
  };

  /** Another composer started: the shell stops this recording, whose `done` still arrives. */
  private readonly overtaken = (): void => {
    if (this.state.view.phase === 'preparing') this.end(null);
    else if (this.state.view.phase === 'recording') this.finish();
  };

  /** The composer is drawn, until the returned call: leaving the screen or hiding the window ends it. */
  readonly attach = (): (() => void) => {
    this.onScreen = true;
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') this.leave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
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
      this.deliver(recording, recording.words);
    }, FINISH_WITHIN_MS);
  }

  private hear(recording: Recording, event: DictationEvent): void {
    if (this.recording !== recording) return;
    switch (event.type) {
      case 'preparing':
        this.show({ phase: 'preparing', what: event.what });
        return;
      case 'listening':
        this.listening({});
        return;
      case 'level':
        this.listening({ level: event.value });
        return;
      case 'words':
        recording.words = event.text;
        this.listening({ words: event.text });
        return;
      case 'done':
        this.end(null);
        this.deliver(recording, event.text);
        return;
      case 'failed': {
        const kind = event.code === 'engine' || event.code === 'helper' ? 'stopped' : event.code;
        this.end({ kind });
        this.deliver(recording, recording.words);
        return;
      }
    }
  }

  private listening(change: { readonly level?: number; readonly words?: string }): void {
    const { view } = this.state;
    const now =
      view.phase === 'recording' || view.phase === 'finishing'
        ? view
        : { phase: 'recording' as const, since: Date.now(), level: 0, words: '' };
    this.show({ ...now, ...change });
  }

  private deliver(recording: Recording, words: string): void {
    if (words.trim() !== '') recording.land(words, this.onScreen);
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
 * Dictation for one composer: idle, preparing, recording, finishing. Leaving the screen or hiding the
 * window stops the recording and keeps its words.
 */
export function useDictation() {
  const [recorder] = useState(() => new Recorder());
  const { view, notice } = useSyncExternalStore(recorder.subscribe, recorder.snapshot);
  useEffect(() => recorder.attach(), [recorder]);
  const { start, done, cancel, putBack, forget } = recorder;
  return { view, notice, start, done, cancel, putBack, forget };
}
