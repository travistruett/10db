import type { ProjectId } from '@10db/contracts';
import {
  ActionIcon,
  Group,
  Loader,
  Text,
  Textarea,
  TextInput,
  type TextareaProps,
  type TextInputProps,
} from '@mantine/core';
import { useMergedRef } from '@mantine/hooks';
import { IconPlayerStopFilled } from '@tabler/icons-react';
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { useDictationTidy } from '../daemon/dictation-queries';
import { isTauri } from '../desktop/tauri';
import { useDictation, type DictationView, type LandWords, type Place } from './dictation';
import { DictationNoticeLine, PREPARING } from './dictation-bar';
import { DictationButton } from './dictation-button';
import classes from './dictated-field.module.css';
import { caretAfterReplace, replaceSpan, withWords } from './drafts';
import { isComposing } from './escape';
import { createHeights } from './level-line';
import { useTidy, type Swap } from './tidy';

// A text box that takes sentences, with the composer's dictation in its corner. It types the words in as
// they are heard, through the field's own `onChange`, so a form needs to know nothing of it and a Save
// pressed while recording has them.

type FieldElement = HTMLTextAreaElement | HTMLInputElement;

/** Whose words and account dictation uses in the fields inside: the selected project's, which the app's layout gives,
 * unless what is around them shows another's. */
export const DictationProject = createContext<ProjectId | null>(null);

/** How wide the corner the button stands in is. */
const CORNER = 34;

/** What a click on `target` presses: the control around it, or the thing itself. */
function controlOf(target: EventTarget | null): EventTarget | null {
  return target instanceof Element
    ? (target.closest('button, a, label, input, [role]') ?? target)
    : target;
}

/** Writes a field's text as typing does, so its `onChange` hears it. */
function typeInto(field: FieldElement, text: string): void {
  const { prototype } =
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  // React puts a `value` of its own on the element, and would take a plain write for no change.
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The words that fit in the field with a space on either side, since only typing is held to `maxLength`. */
function fitting(field: FieldElement, { text, selection }: Place, words: string): string {
  if (field.maxLength < 0) return words.trim();
  const kept = text.length - (selection === null ? 0 : selection[1] - selection[0]);
  return words
    .trim()
    .slice(0, Math.max(0, field.maxLength - kept - 2))
    .trim();
}

interface DictatedFieldProps {
  /** Whose words and account dictation uses, where that isn't the project around the field. */
  readonly projectId?: ProjectId | undefined;
}

interface FieldDictationOptions extends DictatedFieldProps {
  readonly value: string;
  readonly disabled: boolean;
}

function useFieldDictation({ value, projectId, disabled }: FieldDictationOptions) {
  const field = useRef<FieldElement | null>(null);
  const corner = useRef<HTMLDivElement | null>(null);
  // What dictation last knew the field to hold: anything else was put there by the builder or the form.
  const known = useRef<string | null>(null);
  // Words were just typed in, so the form's next value is its answer to them, whatever it made of them.
  const answering = useRef(false);
  const wasFocused = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const around = use(DictationProject);
  const tidy = useDictationTidy(projectId ?? around);
  const dictation = useDictation();
  const tidying = useTidy(value);
  const { view, notice } = dictation;
  const dictating = view.phase !== 'idle';
  const heard = view.phase === 'recording' || view.phase === 'finishing' ? view : null;

  const write = (text: string, caret: number): void => {
    const input = field.current;
    if (input === null) return;
    known.current = text;
    if (input.value !== text) {
      answering.current = true;
      typeInto(input, text);
    }
    input.setSelectionRange(caret, caret);
    if (caret === text.length) input.scrollTop = input.scrollHeight;
  };
  // A form that saves a field as it is left has already done so by the time late words reach it.
  const leaveAgain = (): void => {
    const input = field.current;
    if (input !== null && document.activeElement !== input)
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };
  const takePlace = (): Place => {
    const input = field.current;
    const text = input?.value ?? '';
    known.current = text;
    return {
      text,
      selection: input === null ? null : [input.selectionStart ?? 0, input.selectionEnd ?? 0],
    };
  };
  const swap: Swap = (span, to) => {
    const input = field.current;
    const next = replaceSpan(span, to);
    if (input === null || input.value !== span.value) return span;
    if (input.maxLength >= 0 && next.value.length > input.maxLength) return span;
    write(next.value, caretAfterReplace(span, to, input.selectionStart ?? 0));
    leaveAgain();
    return next;
  };
  const land: LandWords = (words, place, onScreen, final) => {
    const input = field.current;
    // A form that has closed keeps the words it was given as they were heard.
    if (!onScreen || input === null) return;
    const said = fitting(input, place, words);
    if (said === '') return;
    const was = input.value;
    const next = withWords(place.text, said, place.selection);
    write(next.value, next.caret);
    leaveAgain();
    if (final && tidy !== undefined)
      tidying.start({
        span: { value: next.value, start: next.start, words: said },
        was,
        ask: tidy,
        swap,
      });
  };

  const words = heard?.words ?? '';
  const place = heard?.place ?? null;
  const showHeard = useEffectEvent((said: string, at: Place): void => {
    const input = field.current;
    if (input === null) return;
    const fits = fitting(input, at, said);
    if (fits === '') return;
    const next = withWords(at.text, fits, at.selection);
    write(next.value, next.caret);
  });
  useEffect(() => {
    if (place === null || words.trim() === '') return;
    // Typed in once React is done here: inside an effect it puts the old text back first, then the new
    // one with the cursor at its end.
    queueMicrotask(() => {
      showHeard(words, place);
    });
  }, [words, place]);

  // The form put something else in the field (it was sent, or reset): the recording was for what it held.
  const formChanged = useEffectEvent((now: string): void => {
    if (answering.current) {
      answering.current = false;
      known.current = now;
      return;
    }
    // One that only trimmed what it saved has put nothing else in.
    if (heard === null || known.current === null || now.trim() === known.current.trim()) return;
    dictation.cancel();
    dictation.forget();
  });
  useEffect(() => {
    formChanged(value);
  }, [value]);

  // A press anywhere else, or Tab out of the field, finishes the recording. What is clicked meanwhile waits
  // for the last words, which come a moment later, so a Save clicked then has them all. Another click on
  // the same thing right after is the builder wondering why nothing happened, and counts once.
  const waitingClicks = useRef<MouseEvent[]>([]);
  const listening = heard !== null;
  const { done } = dictation;
  useEffect(() => {
    if (!listening) return;
    const outside = (target: EventTarget | null): target is Element =>
      target instanceof Element &&
      target !== field.current &&
      corner.current?.contains(target) !== true;
    const onPress = ({ target }: PointerEvent): void => {
      if (outside(target)) done();
    };
    const onClick = (event: MouseEvent): void => {
      if (!outside(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const last = waitingClicks.current.at(-1);
      if (last === undefined || controlOf(last.target) !== controlOf(event.target))
        waitingClicks.current.push(event);
      done();
    };
    const onLeave = ({ target, relatedTarget }: FocusEvent): void => {
      // With nothing to go to, it is the window that was left.
      if (target === field.current && outside(relatedTarget)) done();
    };
    const stop = new AbortController();
    const first = { capture: true, signal: stop.signal };
    document.addEventListener('pointerdown', onPress, first);
    document.addEventListener('click', onClick, first);
    document.addEventListener('focusout', onLeave, first);
    return () => {
      stop.abort();
      const clicks = waitingClicks.current;
      waitingClicks.current = [];
      // The words land just after the recording ends. Each click is the same one, ⌘ and all, and has its
      // own turn, so what one changes is drawn before the next.
      for (const click of clicks)
        window.setTimeout(() => {
          click.target?.dispatchEvent(new MouseEvent('click', click));
        });
    };
  }, [listening, done]);

  const start = (): void => {
    const input = field.current;
    // A field nobody has been in yet has its cursor before the text.
    if (input !== null && !wasFocused.current && input.selectionEnd === 0)
      input.setSelectionRange(input.value.length, input.value.length);
    setFailure(null);
    tidying.drop();
    dictation.start({
      land,
      takePlace,
      onSystem: () => {
        field.current?.focus();
      },
      onError: setFailure,
    });
  };
  const cancel = (): void => {
    waitingClicks.current = [];
    dictation.cancel();
    if (heard !== null) write(heard.place.text, heard.place.selection?.[1] ?? 0);
  };

  /** Esc cancels the recording and ↩ finishes it; true when the key was the recording's. */
  const takesKey = (event: KeyboardEvent<FieldElement>): boolean => {
    if (!dictating || isComposing(event)) return false;
    if (event.key === 'Escape') cancel();
    else if (event.key === 'Enter' && !event.shiftKey && heard !== null) dictation.done();
    else return false;
    event.preventDefault();
    // Neither is also the form's.
    event.stopPropagation();
    return true;
  };
  const typed = (): void => {
    if (field.current?.value === known.current) return;
    setFailure(null);
    dictation.forget();
  };

  const tidyingUp = tidying.state.phase === 'waiting' && tidying.state.model;
  return {
    field,
    takesKey,
    typed,
    dictating,
    readOnly: heard !== null,
    control: disabled ? null : (
      <Group
        ref={corner}
        justify="center"
        align="center"
        w={CORNER}
        h={32}
        className={classes['corner']}
        onMouseDownCapture={() => {
          wasFocused.current = document.activeElement === field.current;
        }}
      >
        {view.phase !== 'idle' ? (
          <RecordingButton
            phase={view.phase}
            onLevel={dictation.onLevel}
            onPress={
              view.phase === 'preparing'
                ? cancel
                : () => {
                    dictation.done();
                  }
            }
          />
        ) : tidyingUp ? (
          <Loader size={14} color="dimmed" role="status" aria-label="Tidying up" />
        ) : (
          <DictationButton inputRef={field} size="sm" onStart={start} />
        )}
      </Group>
    ),
    status: (
      <FieldStatus
        view={view}
        failure={
          failure ?? (tidying.state.phase === 'failed' ? 'The words were not tidied up.' : null)
        }
      >
        {notice === null ? null : (
          <DictationNoticeLine
            notice={notice}
            onPutBack={() => {
              dictation.putBack(land, takePlace());
            }}
          />
        )}
      </FieldStatus>
    ),
  };
}

interface RecordingButtonProps {
  readonly phase: Exclude<DictationView['phase'], 'idle'>;
  readonly onLevel: (listener: (level: number) => void) => () => void;
  readonly onPress: () => void;
}

/** Cancels while preparing, and finishes the recording once it listens. */
function RecordingButton({ phase, onLevel, onPress }: RecordingButtonProps) {
  const button = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const heightOf = createHeights();
    return onLevel((level) => {
      button.current?.style.setProperty('--level', heightOf(level).toFixed(2));
    });
  }, [onLevel]);
  return (
    <ActionIcon
      ref={button}
      variant="default"
      size="sm"
      tabIndex={-1}
      className={phase === 'recording' ? classes['stop'] : undefined}
      aria-label={phase === 'preparing' ? 'Cancel Dictation' : 'Stop Recording'}
      loading={phase !== 'recording'}
      // It must not take the focus from the field.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onPress}
    >
      <IconPlayerStopFilled size={12} />
    </ActionIcon>
  );
}

/** The line under the field, there only when there is something to say. */
function FieldStatus({
  view,
  failure,
  children,
}: {
  readonly view: DictationView;
  readonly failure: string | null;
  readonly children: ReactNode;
}) {
  if (view.phase === 'preparing' && view.what !== null)
    return (
      <Text size="xs" c="dimmed" pt={4} role="status">
        {PREPARING[view.what]}
      </Text>
    );
  return (
    <>
      {children}
      {failure === null ? null : (
        <Text size="xs" c="dimmed" pt={4} role="status">
          {failure}
        </Text>
      )}
    </>
  );
}

export interface DictatedTextareaProps extends TextareaProps, DictatedFieldProps {
  readonly value: string;
  readonly ref?: Ref<HTMLTextAreaElement> | undefined;
}

/** Mantine's `Textarea` with dictation. A browser, which can't record through 10db, gets the plain field. */
export function DictatedTextarea({ projectId, ...field }: DictatedTextareaProps) {
  return isTauri() ? (
    <RecordingTextarea {...field} projectId={projectId} />
  ) : (
    <Textarea {...field} />
  );
}

function RecordingTextarea({
  projectId,
  ref,
  onChange,
  onKeyDown,
  readOnly = false,
  ...field
}: DictatedTextareaProps) {
  const dictated = useFieldDictation({
    value: field.value,
    projectId,
    disabled: field.disabled === true || readOnly,
  });
  return (
    <Textarea
      {...field}
      ref={useMergedRef(ref, dictated.field)}
      readOnly={readOnly || dictated.readOnly}
      // A dialog around the field closes on Esc from the window, before the field hears the key.
      data-mantine-stop-propagation={dictated.dictating || undefined}
      onChange={(event) => {
        dictated.typed();
        onChange?.(event);
      }}
      onKeyDown={(event) => {
        if (!dictated.takesKey(event)) onKeyDown?.(event);
      }}
      rightSection={dictated.control}
      rightSectionWidth={CORNER}
      // The corner's column is the field's own to click and scroll; only the button takes a press.
      rightSectionPointerEvents="none"
      rightSectionProps={{ style: { alignItems: 'flex-end' } }}
      inputContainer={(input) => (
        <>
          {input}
          {dictated.status}
        </>
      )}
    />
  );
}

export interface DictatedTextInputProps extends TextInputProps, DictatedFieldProps {
  readonly value: string;
  readonly ref?: Ref<HTMLInputElement> | undefined;
}

/** Mantine's `TextInput` with dictation, for one that takes a sentence; its own right section stays before the button. */
export function DictatedTextInput({ projectId, ...field }: DictatedTextInputProps) {
  return isTauri() ? (
    <RecordingTextInput {...field} projectId={projectId} />
  ) : (
    <TextInput {...field} />
  );
}

function RecordingTextInput({
  projectId,
  ref,
  onChange,
  onKeyDown,
  readOnly = false,
  rightSection,
  rightSectionWidth = 0,
  ...field
}: DictatedTextInputProps) {
  const dictated = useFieldDictation({
    value: field.value,
    projectId,
    disabled: field.disabled === true || readOnly,
  });
  return (
    <TextInput
      {...field}
      ref={useMergedRef(ref, dictated.field)}
      readOnly={readOnly || dictated.readOnly}
      data-mantine-stop-propagation={dictated.dictating || undefined}
      onChange={(event) => {
        dictated.typed();
        onChange?.(event);
      }}
      onKeyDown={(event) => {
        if (!dictated.takesKey(event)) onKeyDown?.(event);
      }}
      rightSection={
        <Group gap={0} wrap="nowrap">
          {rightSection}
          {dictated.control}
        </Group>
      }
      rightSectionWidth={Number(rightSectionWidth) + CORNER}
      rightSectionPointerEvents="all"
      inputContainer={(input) => (
        <>
          {input}
          {dictated.status}
        </>
      )}
    />
  );
}
