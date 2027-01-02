import { useHotkeys, type HotkeyItem } from '@mantine/hooks';

export interface InboxKeys {
  readonly count: number;
  readonly optionCount: number;
  /** False when there is no card that way, so the key keeps its default action. */
  readonly onMove: (delta: 1 | -1) => boolean;
  readonly onChoose: (index: number) => void;
  readonly onNote: () => void;
  /** Takes the cursor to the box that asks about the card. */
  readonly onAsk: () => void;
  readonly onSubmit: () => void;
  /** Dismisses the selected row when it is a flag. */
  readonly onDismiss: () => void;
  readonly onHelp: () => void;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/** Marks the selected card, so keys pressed inside it still count. */
export const SELECTED_CARD_ATTRIBUTE = 'data-inbox-selected';

/** Marks a region that handles its own keys, such as a scrolling diff; the Inbox keys skip it. */
export const KEYS_IGNORE_ATTRIBUTE = 'data-inbox-keys-ignore';

/** Marks a card whose chat asks to give it an answer: its own answers are out of view, so no key gives one. */
export const ANSWERING_ATTRIBUTE = 'data-inbox-answering';

/** Marks the panel's list of rows, which the keys move between. */
export const LIST_ATTRIBUTE = 'data-inbox-list';

/** A focused link or button, which keeps its own keys; an option (a `Radio.Card`, a button too) is the card's. */
function onControl(target: Element): boolean {
  return target.closest('button, a[href]') !== null && target.closest('[role="radio"]') === null;
}

/**
 * Keys count on the page itself, inside the selected card or inside the panel's list. A focused link or
 * button keeps its own key anywhere: a row's own Dismiss, or a button in the card's bar, whose Enter presses
 * it rather than answering the card.
 */
function inScope(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(`[${KEYS_IGNORE_ATTRIBUTE}]`) !== null) return false;
  if (target.closest(`[${LIST_ATTRIBUTE}]`) !== null) return !onControl(target);
  return (
    target === document.body ||
    target === document.documentElement ||
    (target.closest(`[${SELECTED_CARD_ATTRIBUTE}]`) !== null && !onControl(target))
  );
}

/** True for a focused option, whose arrow keys move between the options. */
function onOption(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="radio"]') !== null;
}

/**
 * ↑/↓ and j/k move, 1–5 choose, n focuses the note, a the box to ask in, e dismisses a flag, Enter sends, ? lists the shortcuts. Ignored
 * while typing in a field.
 */
export function useInboxKeys(keys: InboxKeys): void {
  // The default action is cancelled only for a key the inbox handles, never for one left to its target.
  const scoped =
    (act: () => void) =>
    (event: KeyboardEvent): void => {
      if (!inScope(event.target)) return;
      event.preventDefault();
      act();
    };
  const answers = (act: () => void) =>
    scoped(() => {
      if (document.querySelector(`[${ANSWERING_ATTRIBUTE}]`) === null) act();
    });
  const move = (delta: 1 | -1) =>
    scoped(() => {
      if (keys.count > 0) keys.onMove(delta);
    });
  // An arrow cancels its default (scrolling) only when it moves to another card.
  const arrow =
    (delta: 1 | -1) =>
    (event: KeyboardEvent): void => {
      if (!inScope(event.target) || onOption(event.target) || keys.count === 0) return;
      if (keys.onMove(delta)) event.preventDefault();
    };
  const hotkeys: HotkeyItem[] = [
    ['j', move(1), { preventDefault: false }],
    ['k', move(-1), { preventDefault: false }],
    ['ArrowDown', arrow(1), { preventDefault: false }],
    ['ArrowUp', arrow(-1), { preventDefault: false }],
    ['shift+?', scoped(keys.onHelp), { preventDefault: false }],
    ...DIGITS.map((digit, index): HotkeyItem => [
      digit,
      answers(() => {
        if (index < keys.optionCount) keys.onChoose(index);
      }),
      { preventDefault: false },
    ]),
    [
      'n',
      answers(() => {
        if (keys.count > 0) keys.onNote();
      }),
      { preventDefault: false },
    ],
    [
      'a',
      scoped(() => {
        if (keys.count > 0) keys.onAsk();
      }),
      { preventDefault: false },
    ],
    [
      'e',
      answers(() => {
        if (keys.count > 0) keys.onDismiss();
      }),
      { preventDefault: false },
    ],
    [
      'Enter',
      answers(() => {
        if (keys.count > 0) keys.onSubmit();
      }),
      { preventDefault: false },
    ],
  ];
  useHotkeys(hotkeys);
}
