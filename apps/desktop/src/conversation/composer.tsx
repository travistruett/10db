import type { AgentCapabilitiesDto } from '@10db/contracts';
import { ActionIcon, Box, Group, Stack, Text, Tooltip } from '@mantine/core';
import {
  IconArrowUp,
  IconCornerDownLeft,
  IconPaperclip,
  IconPlayerStopFilled,
} from '@tabler/icons-react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useFrameSlots } from '../shell/frame-slots';
import { AttachOverlay, AttachRefusals, AttachTarget, type AttachArea, FileChip } from '../attach';
import {
  walkAbandoned,
  walkBack,
  walkForward,
  type HistoryStep,
  type HistoryWalk,
} from './composer-history';
import { ComposerInput, MAX_ROWS, type ComposerMentions } from './composer-mentions';
import type { TidyAsk } from '../daemon/dictation-queries';
import { useDictation, type LandWords, type Place } from './dictation';
import { DictationBar, DictationNoticeLine } from './dictation-bar';
import { DictationButton } from './dictation-button';
import type { ComposerPhase } from './composer-phase';
import {
  afterFailedSend,
  afterSend,
  aroundSpan,
  aroundWords,
  caretAfterReplace,
  hasContent,
  replaceSpan,
  withWords,
  type Draft,
  type DraftChange,
} from './drafts';
import {
  escapeHasOwner,
  isComposing,
  isNestedSendKey,
  isSendKey,
  WAITING_CARD_ATTRIBUTE,
} from './escape';
import { mentionText } from './mention-text';
import { nameImage } from './dropped-files';
import { pickerAccept, takesAsPicture, withPictures } from './pictures';
import { SpokenMirror } from './spoken-mirror';
import { useTidy, type Swap } from './tidy';

// Sessions UI spec §7.9, §7.11: one frame holding the input and its bar, with the hint under it. Enter
// sends and Shift+Enter is a new line, never while an IME composes and never while an `@` or `/` list
// is open, where Enter picks; pictures paste, drop or attach through the shared attach kit (`src/attach`)
// and wait as its chips.

/**
 * Files that go to the conversation as they are added (Plan's documents), instead of waiting in the
 * draft as pictures. The screen uploads them and keeps the reasons it refused any.
 */
export interface ComposerUploads {
  /** Takes the files. A send pressed while the promise it returns is pending waits for it. */
  readonly onFiles: (files: File[]) => Promise<void> | void;
  /** Why files were refused, shown above the input until dismissed. */
  readonly refused: readonly string[];
  readonly onDismiss: () => void;
  /**
   * Where a picture the model takes goes: `plan` sends it with every other file to `onFiles`; `message` keeps
   * it in the draft as a picture, and only the other files go to `onFiles`.
   */
  readonly pictures?: 'plan' | 'message';
  /** What the content column says while files are dragged onto the window; a drop there goes into this composer. */
  readonly area?: AttachArea;
}

export interface ComposerProps {
  readonly draft: Draft;
  readonly onDraft: (change: DraftChange) => void;
  /** What the agent takes: Attach shows only with a picture format, `/` only with slash commands. */
  readonly capabilities: Pick<AgentCapabilitiesDto, 'images'> &
    Partial<Pick<AgentCapabilitiesDto, 'slashCommands'>>;
  /** What `@` and `/` list; without it the input is plain text with Enter to send, IME and pictures. */
  readonly mentions?: ComposerMentions;
  readonly phase: ComposerPhase;
  /** Why Send is off (reconnecting, a removed project); the input still takes text. */
  readonly disabledReason: string | null;
  /** Why the last send failed, from the screen that sent it: shown beside Send. */
  readonly error?: string | null;
  /**
   * The screen shows a failed send or Stop itself (Plan's alert): the composer hands the daemon's words
   * over instead of showing them beside Send, and puts the draft back.
   */
  readonly onFailure?: (message: string) => void;
  /** Nothing can be typed either: the account has no chat to offer. */
  readonly locked?: boolean;
  /**
   * Sends the draft, which left the input as Send was pressed; rejects with the daemon's words, and the
   * draft comes back ahead of what was typed since.
   */
  readonly onSend: (draft: Draft) => Promise<void> | void;
  /**
   * ⌥↩, or ⌥ with a press of Send: sends the draft to a new session nested in this one, as `onSend` sends it here.
   * Without it ⌥↩ is a new line.
   */
  readonly onSendNested?: (draft: Draft) => Promise<void> | void;
  /** A plain Stop: the turn ends and nothing is sent; a rejection's words show beside Send. */
  readonly onStop: () => Promise<void> | void;
  /** Stops the turn and sends the draft as the next one; needed only where the phase offers Stop and Redo. */
  readonly onRedo?: (draft: Draft) => Promise<void> | void;
  /** Files go to the screen as they are added; without it, pictures wait in the draft. */
  readonly uploads?: ComposerUploads;
  /** ⇧Tab in the input, when no suggestion list is open: the screen's own switch (Plan Tasks). */
  readonly onShiftTab?: () => void;
  /** The screen's own lines under the hint (Plan's files and what Propose needs). */
  readonly notes?: ReactNode;
  readonly inputRef?: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  /** The input's accessible name. */
  readonly label?: string;
  /** Attach's accessible name. */
  readonly attachLabel?: string;
  /** The screen's own buttons before Send (a page's Sign Off). */
  readonly actions?: ReactNode;
  /** The model chip and the screen's own choices for the next turn (a session's access), beside Attach. */
  readonly modelControl?: ReactNode;
  /** What the conversation has used (the context ring), before the buttons at the right. */
  readonly reading?: ReactNode;
  /** Asks the project's account to tidy dictated words; without a project there is none. */
  readonly tidy?: TidyAsk | undefined;
  /** The screen's own items waiting to go, drawn above the input (a page's picks). */
  readonly pending?: ReactNode;
  /** At rest it is the input's one line: the bar and the hint under it are left out until it is used. */
  readonly quiet?: boolean;
  /** What the builder sent here, newest first: ↑ in the input recalls it, ↓ walks forward, Esc leaves it. */
  readonly history?: readonly string[];
}

/** Whether the input's suggestion list is open: the list it controls is in the page only then. */
function suggestionsOpen(input: HTMLElement): boolean {
  const list = input.getAttribute('aria-controls');
  return list !== null && document.getElementById(list) !== null;
}

/** A layer over the screen that keeps Esc for itself. */
function layerIsOpen(): boolean {
  return (
    document.querySelector(
      '[role="dialog"]:not([aria-modal="false"]), [role="menu"], [aria-expanded="true"][aria-haspopup]',
    ) !== null || (document.activeElement?.closest(`[${WAITING_CARD_ATTRIBUTE}]`) ?? null) !== null
  );
}

/** The draft holding `text`, with the mentions worked out again. */
function withText(now: Draft, text: string): Draft {
  return { ...now, text, mentions: mentionText(text).mentions };
}

/** The draft with spoken words where they were spoken, or at its end once its text has changed. */
function spoken(now: Draft, words: string, place: Place) {
  if (words.trim() === '') return { draft: now, start: null, caret: null };
  const next = withWords(now.text, words, place.text === now.text ? place.selection : null);
  return { draft: withText(now, next.value), start: next.start, caret: next.caret };
}

/** Keys that only move the caret or select. */
function movesCaret(event: { key: string; metaKey: boolean }): boolean {
  return (
    /^(Arrow|Home$|End$|Page)/u.test(event.key) ||
    (event.metaKey && event.key.toLowerCase() === 'a')
  );
}

/** The draft as it goes: its text as the builder sees it, and the files its `@` mentions name. */
function outgoing(draft: Draft): Draft {
  const { text, mentions } = mentionText(draft.text);
  return { ...draft, text, mentions };
}

export function Composer({
  draft,
  onDraft,
  capabilities,
  phase,
  disabledReason,
  error = null,
  locked = false,
  onSend,
  onSendNested,
  onStop,
  onRedo,
  inputRef,
  mentions,
  label = 'Message',
  attachLabel = 'Attach',
  actions,
  modelControl,
  reading,
  uploads,
  onShiftTab,
  notes,
  onFailure,
  pending,
  quiet = false,
  history = [],
  tidy,
}: ComposerProps) {
  // A send and a Stop are on their way on their own: each clears only its own mark. The refs answer a
  // second press before the screen has drawn the first.
  const { listFirst } = useFrameSlots();
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState<'stop' | 'redo' | null>(null);
  const sendingNow = useRef(false);
  const stoppingNow = useRef<'stop' | 'redo' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [ownRefused, setOwnRefused] = useState<readonly string[]>([]);
  const refused = uploads === undefined ? ownRefused : [...uploads.refused, ...ownRefused];
  const openPicker = useRef<() => void>(null);
  const ownInput = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const field = inputRef ?? ownInput;
  const canAttach = uploads !== undefined || capabilities.images.length > 0;
  const filled = hasContent(draft);
  // The draft as it stands now, for work that finishes after the builder typed more.
  const current = useRef(draft);
  useEffect(() => {
    current.current = draft;
  });
  // A walk through `history` and where the caret goes once its text is in the input.
  const walk = useRef<HistoryWalk | null>(null);
  const caret = useRef<'start' | 'end' | number | readonly [number, number] | null>(null);
  // Where the mirror was scrolled, for the input to show the same lines once the words are its own.
  const scrolled = useRef<number | null>(null);
  const mirrorShown = useRef(false);
  const keepScroll = useCallback((top: number) => {
    scrolled.current = top;
  }, []);
  useLayoutEffect(() => {
    const input = field.current;
    const to = caret.current;
    if (to === null || input === null) return;
    const spokenAt = typeof to === 'string' ? null : scrolled.current;
    if (typeof to === 'object') input.setSelectionRange(to[0], to[1]);
    else {
      const at = to === 'start' ? 0 : to === 'end' ? input.value.length : to;
      input.setSelectionRange(at, at);
    }
    if (spokenAt !== null) input.scrollTo({ top: spokenAt });
    caret.current = null;
  });
  // A walk begins from an empty input or the caret at its very start, so a soft-wrapped paragraph keeps
  // its arrow keys; once walking, the first line is enough.
  const startsWalk = (input: HTMLTextAreaElement): boolean =>
    input.value === '' ||
    input.selectionStart === 0 ||
    (walk.current !== null && !input.value.slice(0, input.selectionStart).includes('\n'));
  const recall = (step: HistoryStep, place: 'start' | 'end'): void => {
    walk.current = step.walk;
    caret.current = place;
    forgetDictation();
    onDraft((now) => ({ ...now, text: step.text, mentions: mentionText(step.text).mentions }));
  };
  const dictation = useDictation();
  const dictating = dictation.view.phase !== 'idle';
  const tidying = useTidy(draft.text);
  const waiting = tidying.state.phase === 'waiting' ? tidying.state : null;
  const waits = waiting !== null;
  // An edit, a send or a new recording: what was said about the last one, and its tidy-up, are over.
  const forgetDictation = (): void => {
    dictation.forget();
    tidying.drop();
  };
  // Once the helper listens the input takes no typing, and the words are drawn where they will land.
  const heard =
    dictation.view.phase === 'recording' || dictation.view.phase === 'finishing'
      ? dictation.view
      : null;
  const takePlace = (): Place => {
    const input = field.current;
    const { text } = current.current;
    const shown = input !== null && input.value === mentionText(text).text;
    return { text, selection: shown ? [input.selectionStart ?? 0, input.selectionEnd ?? 0] : null };
  };
  // Puts the caret after words that are about to reach the input.
  const follow = (at: number | null): void => {
    walk.current = null;
    if (at !== null) caret.current = at;
  };
  // Words put in the draft on screen, and where they are in it for the tidy-up.
  const landNow = (words: string, place: Place) => {
    const before = current.current;
    const next = spoken(before, words, place);
    follow(next.caret);
    onDraft(next.draft);
    current.current = next.draft;
    const span =
      next.start === null
        ? null
        : { value: next.draft.text, start: next.start, words: words.trim() };
    return { draft: next.draft, was: before.text, span };
  };
  // Puts a tidied or an earlier version of the words in their place, if they are still there.
  const swap: Swap = (span, to) => {
    const next = replaceSpan(span, to);
    const input = field.current;
    if (input !== null && input.value === mentionText(span.value).text) {
      const move = (at: number): number => caretAfterReplace(span, to, at);
      caret.current = [move(input.selectionStart ?? 0), move(input.selectionEnd ?? 0)];
      // Under the mirror, the mirror's own scrolling is the one to keep.
      if (!mirrorShown.current) scrolled.current = input.scrollTop;
    }
    onDraft((now) => (now.text === span.value ? withText(now, next.value) : now));
    return next;
  };
  // `onDraft` and `tidy` are those of the conversation the words were spoken in.
  const landWords: LandWords = (words, place, onScreen, final) => {
    if (onScreen && final && tidy !== undefined) {
      const { span, was } = landNow(words, place);
      if (span !== null) tidying.start({ span, was, ask: tidy, swap });
      return;
    }
    onDraft((now) => {
      const next = spoken(now, words, place);
      if (onScreen) follow(next.caret);
      return next.draft;
    });
  };
  const startDictating = (): void => {
    setFailure(null);
    scrolled.current = null;
    tidying.drop();
    dictation.start({
      land: landWords,
      takePlace,
      onSystem: () => {
        field.current?.focus();
      },
      onError: setFailure,
    });
  };
  // While recording, Esc and ↩ are the recording's wherever focus is; in the input, its own handler takes
  // them, after an open list and a history walk.
  const onDictationKey = useEffectEvent((event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.target === field.current) return;
    if (event.key === 'Escape' && !escapeHasOwner(event) && !layerIsOpen()) {
      event.preventDefault();
      if (dictating) dictation.cancel();
      else tidying.drop();
    } else if (
      dictating &&
      event.key === 'Enter' &&
      !event.shiftKey &&
      event.target === document.body
    ) {
      event.preventDefault();
      dictation.done();
    }
  });
  useEffect(() => {
    if (!dictating && !waits) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      onDictationKey(event);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [dictating, waits]);
  // The screen's uploads still on their way.
  const uploading = useRef<Promise<unknown> | null>(null);

  // A dropped file is read before it gets here, by a callback from the render at the drop, so it joins
  // the draft as it stands now: words typed meanwhile stay.
  const addFiles = (files: readonly File[]): void => {
    if (files.length === 0 || locked) return;
    if (uploads !== undefined) {
      const named = files.map(nameImage);
      const pictures =
        uploads.pictures === 'message'
          ? named.filter((file) => takesAsPicture(file, capabilities.images))
          : [];
      const rest = named.filter((file) => !pictures.includes(file));
      if (pictures.length > 0) {
        setOwnRefused(
          withPictures(current.current.pictures, pictures, capabilities.images).refused,
        );
        onDraft((now) => ({
          ...now,
          pictures: withPictures(now.pictures, pictures, capabilities.images).pictures,
        }));
      }
      if (rest.length > 0)
        uploading.current = Promise.allSettled([uploading.current, uploads.onFiles(rest)]);
      return;
    }
    setOwnRefused(withPictures(current.current.pictures, files, capabilities.images).refused);
    onDraft((now) => ({
      ...now,
      pictures: withPictures(now.pictures, files, capabilities.images).pictures,
    }));
  };

  const run = async (
    action: () => Promise<void> | void,
    sent: Draft | null,
    done: () => void,
  ): Promise<void> => {
    setFailure(null);
    // What goes leaves the input as Send is pressed, so the message never shows in the list and the
    // input at once; a send that fails puts it back.
    if (sent !== null) {
      walk.current = null;
      onDraft(afterSend(current.current, sent));
    }
    try {
      // Files added before Send was pressed reach the conversation before the message does.
      if (sent !== null && uploading.current !== null) await uploading.current;
      await action();
    } catch (error) {
      // Against the draft as it stands when the failure lands: this composer may have been drawn again
      // since, with words typed into the new one.
      if (sent !== null) onDraft((now) => afterFailedSend(now, sent));
      const message = error instanceof Error ? error.message : String(error);
      if (onFailure === undefined) setFailure(message);
      else onFailure(message);
    } finally {
      done();
    }
  };
  const send = (
    to: (draft: Draft) => Promise<void> | void = onSend,
    message: Draft = draft,
  ): void => {
    if (locked || disabledReason !== null || !hasContent(message)) return;
    // A plain Stop on its way doesn't hold a message back: it goes, or queues, as the agent takes it.
    // Stop and Redo is already carrying this draft.
    if (sendingNow.current || stoppingNow.current === 'redo') return;
    // The send is taken out of the draft as it goes, which may not be drawn yet.
    current.current = message;
    startSend(() => to(outgoing(message)), message);
    // The keyboard goes down with the message, so the phone's screen is the answer's.
    if (listFirst) field.current?.blur();
  };
  const startSend = (action: () => Promise<void> | void, sent: Draft | null): void => {
    forgetDictation();
    sendingNow.current = true;
    setSending(true);
    void run(action, sent, () => {
      sendingNow.current = false;
      setSending(false);
    });
  };
  const startRedo = (action: () => Promise<void> | void): void => {
    forgetDictation();
    stoppingNow.current = 'redo';
    setStopping('redo');
    void run(action, draft, () => {
      stoppingNow.current = null;
      setStopping(null);
    });
  };
  const stop = (): void => {
    if (stoppingNow.current !== null) return;
    const redo = phase.stop === 'stop_and_redo' && onRedo !== undefined && !sendingNow.current;
    if (redo) {
      startRedo(() => onRedo(outgoing(draft)));
      return;
    }
    stoppingNow.current = 'stop';
    setStopping('stop');
    void run(onStop, null, () => {
      stoppingNow.current = null;
      setStopping(null);
    });
  };

  // A send pressed while recording goes when the final words are in, by the screen as it is drawn then.
  const sendAs = (nested: boolean, message: Draft): void => {
    send(nested ? onSendNested : onSend, message);
  };
  const latestSend = useRef(sendAs);
  useEffect(() => {
    latestSend.current = sendAs;
  });
  const sendWhenDone = (nested: boolean): void => {
    dictation.done((words, place) => {
      const { draft: landed, was, span } = landNow(words, place);
      if (span === null || tidy === undefined) {
        latestSend.current(nested, landed);
        return;
      }
      tidying.start({
        span,
        was,
        ask: tidy,
        swap,
        send: (after) => {
          latestSend.current(nested, withText(current.current, after.value));
        },
      });
    });
  };

  const notice = dictation.notice ?? (tidying.state.phase === 'done' ? tidying.state.notice : null);
  const controlsHidden = quiet && !dictating && notice === null;

  // What is drawn in the input's place: words being spoken, or landed ones being tidied.
  const mirrored =
    heard !== null
      ? aroundWords(
          draft.text,
          heard.words,
          heard.place.text === draft.text ? heard.place.selection : null,
        )
      : waiting?.italics === true && waiting.span.value === draft.text
        ? aroundSpan(waiting.span)
        : null;
  const mirroring = mirrored !== null;
  useEffect(() => {
    mirrorShown.current = mirroring;
  }, [mirroring]);

  const rows = quiet || listFirst ? 1 : 2;

  const frame = (
    <Stack gap={4} px={listFirst ? 'sm' : 'md'} pb={quiet || listFirst ? 'xs' : 'md'} pt="xs">
      <AttachRefusals
        reasons={refused}
        onDismiss={() => {
          setOwnRefused([]);
          uploads?.onDismiss();
        }}
      />
      <Box
        data-composer-frame
        bg="var(--tendb-color-panel)"
        px="xs"
        py={quiet ? 0 : 'xs'}
        pos="relative"
        style={{ borderRadius: 'var(--mantine-radius-md)' }}
      >
        {/* The frame turns into the drop target while files are over it, as the chat apps do. */}
        {canAttach && uploads?.area === undefined ? (
          <AttachOverlay>
            {uploads === undefined ? 'Drop Pictures to Attach' : 'Drop Files to Add'}
          </AttachOverlay>
        ) : null}
        {pending}
        <Box pos="relative">
          {mirrored === null ? null : (
            <SpokenMirror
              {...mirrored}
              size={listFirst ? 'md' : 'sm'}
              minRows={rows}
              maxRows={MAX_ROWS}
              onScrolled={keepScroll}
            />
          )}
          {/* The input stays where it is, focused and unseen, over the mirror. While the words are
              tidied a press or a scroll reaches it, which brings it back. */}
          <Box
            onMouseDown={tidying.look}
            onWheel={tidying.look}
            style={
              mirrored === null
                ? undefined
                : {
                    position: 'absolute',
                    inset: 0,
                    overflow: 'hidden',
                    opacity: 0,
                    pointerEvents: heard === null ? 'auto' : 'none',
                  }
            }
          >
            <ComposerInput
              value={draft.text}
              onValue={(text) => {
                walk.current = null;
                forgetDictation();
                onDraft((now) => ({ ...now, text, mentions: mentionText(text).mentions }));
              }}
              mentions={mentions}
              slashCommands={capabilities.slashCommands === true}
              label={label}
              describedBy={phase.hint === null || quiet ? undefined : 'composer-hint'}
              minRows={rows}
              placeholder={phase.placeholder}
              disabled={locked}
              readOnly={heard !== null}
              inputRef={field}
              onKeyDown={(event) => {
                if (isComposing(event)) return;
                if (movesCaret(event)) tidying.look();
                if (
                  event.key === 'Tab' &&
                  event.shiftKey &&
                  onShiftTab !== undefined &&
                  !suggestionsOpen(event.currentTarget)
                ) {
                  event.preventDefault();
                  onShiftTab();
                  return;
                }
                const input = event.currentTarget;
                const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
                // History is not walked under words being spoken; Esc still leaves a walk begun before.
                if (
                  plain &&
                  !suggestionsOpen(input) &&
                  (heard === null || event.key === 'Escape')
                ) {
                  const collapsed = input.selectionStart === input.selectionEnd;
                  const step =
                    event.key === 'Escape'
                      ? walkAbandoned(walk.current)
                      : event.key === 'ArrowUp' && collapsed && startsWalk(input)
                        ? walkBack(walk.current, history, current.current.text)
                        : event.key === 'ArrowDown' &&
                            collapsed &&
                            !input.value.slice(input.selectionEnd).includes('\n')
                          ? walkForward(walk.current, history)
                          : null;
                  if (step !== null) {
                    // Esc here is the walk's own: it must not also stop the turn.
                    event.preventDefault();
                    recall(step, event.key === 'ArrowUp' ? 'start' : 'end');
                    return;
                  }
                }
                // While preparing an open list keeps its keys; a list left open under read-only text can't use them.
                if (dictating && (heard !== null || !suggestionsOpen(input))) {
                  if (plain && event.key === 'Escape') {
                    // It must not also stop the turn.
                    event.preventDefault();
                    dictation.cancel();
                    return;
                  }
                  // ↩ is Done, and never a send.
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    dictation.done();
                    return;
                  }
                }
                if (waits && plain && event.key === 'Escape' && !suggestionsOpen(input)) {
                  // It must not also stop the turn.
                  event.preventDefault();
                  tidying.drop();
                  return;
                }
                const nests = onSendNested !== undefined && isNestedSendKey(event);
                if (!nests && !isSendKey(event)) return;
                // On the phone Return is a new line, as in its other chat apps, and Send is the button.
                if (!nests && listFirst && !event.metaKey && !event.ctrlKey) return;
                // With a suggestion list open Enter belongs to the list, which picks the highlighted one.
                if (suggestionsOpen(event.currentTarget)) return;
                event.preventDefault();
                send(nests ? onSendNested : onSend);
              }}
            />
          </Box>
        </Box>
        {draft.pictures.length === 0 ? null : (
          <Group component="ul" aria-label="Pictures to send" gap="xs" m={0} p={0} pt="xs">
            {draft.pictures.map((picture, index) => (
              <FileChip
                key={`${String(index)}-${picture.name}`}
                file={picture}
                onRemove={() => {
                  onDraft((now) => ({
                    ...now,
                    pictures: now.pictures.filter((held) => held !== picture),
                  }));
                }}
              />
            ))}
          </Group>
        )}
        {notice === null ? null : (
          <DictationNoticeLine
            notice={notice}
            onUndo={() => {
              tidying.undo(swap);
            }}
            onPutBack={() => {
              scrolled.current = null;
              tidying.drop();
              dictation.putBack(landWords, takePlace());
            }}
          />
        )}
        {controlsHidden ? null : (
          <Group
            justify="space-between"
            wrap="nowrap"
            gap="xs"
            pt={4}
            // The controls in the bar drop their words by its width, not the window's.
            style={{ containerType: 'inline-size' }}
          >
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
              {canAttach ? (
                <ActionIcon
                  variant="subtle"
                  size="lg"
                  aria-label={attachLabel}
                  disabled={locked}
                  onClick={() => {
                    openPicker.current?.();
                  }}
                >
                  <IconPaperclip size={18} stroke={1.5} />
                </ActionIcon>
              ) : null}
              {dictating ? null : (
                <>
                  <DictationButton inputRef={field} disabled={locked} onStart={startDictating} />
                  {modelControl}
                </>
              )}
            </Group>
            <Group
              gap="xs"
              wrap="nowrap"
              justify="flex-end"
              style={dictating ? { flex: 1, minWidth: 0 } : undefined}
            >
              {disabledReason !== null ? (
                <Text size="xs" c="dimmed" lineClamp={2}>
                  {disabledReason}
                </Text>
              ) : (failure ?? error) === null ? null : (
                <Text size="xs" c="red" lineClamp={2}>
                  {failure ?? error}
                </Text>
              )}
              {reading}
              {/* The turn's Stop looks like the recording's, so only one of them shows. */}
              {phase.stop === null || dictating ? null : (
                <ActionIcon
                  variant="default"
                  size="lg"
                  loading={stopping !== null}
                  disabled={locked}
                  aria-label={phase.stop === 'stop_and_redo' ? 'Stop and Redo' : 'Stop'}
                  onClick={stop}
                >
                  <IconPlayerStopFilled size={16} />
                </ActionIcon>
              )}
              {actions}
              {dictation.view.phase === 'idle' ? null : (
                <DictationBar
                  view={dictation.view}
                  onLevel={dictation.onLevel}
                  onStop={
                    dictation.view.phase === 'preparing'
                      ? dictation.cancel
                      : () => {
                          dictation.done();
                        }
                  }
                />
              )}
              {/* A send on its way keeps its button and spinner though the input emptied at once. */}
              {phase.send === 'hidden' && !sending && !dictating ? null : (
                <Tooltip
                  label="Send ↩, or ⌥↩ in a nested session"
                  openDelay={500}
                  disabled={onSendNested === undefined}
                  withinPortal
                >
                  <ActionIcon
                    variant={
                      dictating || phase.send === 'filled' || (listFirst && filled)
                        ? 'filled'
                        : 'default'
                    }
                    size="lg"
                    {...(listFirst ? { radius: 'xl' } : {})}
                    loading={sending || waiting?.sends === true}
                    disabled={
                      locked ||
                      disabledReason !== null ||
                      // While recording there is something to send once words are heard or typed.
                      (dictating
                        ? heard === null || (!filled && heard.words.trim() === '')
                        : !filled)
                    }
                    aria-label="Send"
                    onMouseDown={(event) => {
                      if (dictating) event.preventDefault();
                    }}
                    onClick={(event) => {
                      const nested = event.altKey && onSendNested !== undefined;
                      if (dictating) sendWhenDone(nested);
                      else send(nested ? onSendNested : onSend);
                    }}
                  >
                    {/* The return glyph names the key that sends, which on the phone is only a new line. */}
                    {listFirst ? (
                      <IconArrowUp size={18} stroke={2} />
                    ) : (
                      <IconCornerDownLeft size={18} stroke={1.5} />
                    )}
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          </Group>
        )}
      </Box>
      {phase.hint === null || quiet ? null : (
        <Text id="composer-hint" size="xs" c="dimmed">
          {phase.hint}
        </Text>
      )}
      {notes}
    </Stack>
  );
  // A composer that takes no files is no target: it has no file input and leaves a drag alone.
  if (!canAttach) return <Box style={{ flex: 'none' }}>{frame}</Box>;
  return (
    <AttachTarget
      onFiles={addFiles}
      openRef={openPicker}
      disabled={locked}
      inputLabel={uploads === undefined ? 'Choose pictures' : 'Choose files'}
      {...(uploads?.area === undefined
        ? {}
        : { area: uploads.area, pasteOnlyIn: '[data-composer-frame]' })}
      style={{ flex: 'none' }}
      {...(uploads === undefined ? { accept: pickerAccept(capabilities.images) } : {})}
    >
      {frame}
    </AttachTarget>
  );
}
