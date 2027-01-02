import { ActionIcon, Button, Group, Kbd, Menu, Stack, Text, Tooltip } from '@mantine/core';
import { DictatedTextarea } from '../../conversation/dictated-field';
import { IconDots } from '@tabler/icons-react';
import {
  Fragment,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import classes from './card-actions.module.css';
import { CardAskSlot } from './card-ask-slot';
import { CardInTask } from './card-surface';
import { ANSWERING_ATTRIBUTE } from './use-inbox-keys';

/** The key a primary button names: Enter where the Inbox keys answer the card, ⌘↵ where a field sends it. */
export const KeyHint = { Enter: '↵', CommandEnter: '⌘↵' } as const;
export type KeyHint = (typeof KeyHint)[keyof typeof KeyHint];

/** A button the bar draws: a default one among the answers, or the one filled primary. */
export interface BarButton {
  readonly label: string;
  readonly onClick: () => void;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  /** Why a disabled button is off, shown as its tooltip. */
  readonly reason?: string;
  /** Red for an answer that throws work away, such as Abandon. */
  readonly color?: 'red';
}

export interface BarPrimary extends BarButton {
  readonly hint?: KeyHint;
}

/** Something a card can do that is not its answer, kept in the bar's ⋯ menu. */
export interface BarMore {
  readonly label: string;
  readonly onClick: () => void;
}

/**
 * An answer's note, in the bar beside the primary, so it is in reach however long the card is. An optional one is
 * in the ⋯ menu until it is opened, and an answer that needs one shows its field at once.
 */
export interface BarNote {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** What ⌘↵ in the note does: the card's answer. */
  readonly onSubmit: () => void;
  /** The chosen answer needs the note, so the field says so before anything is sent. */
  readonly required?: boolean;
}

/** What a card's holder does with its note from outside, such as the Inbox's `n`. */
export interface NoteHandle {
  readonly open: () => void;
}

/**
 * Send Back: a default button that turns the bar into a composer for the required note. The draft is the
 * holder's, so it survives switching cards, and a kept draft opens the composer again.
 */
export interface BarSendBack {
  /** The composer's field label, such as "What Needs to Change". */
  readonly label: string;
  /** The button that opens the composer, named by what it does; Send Back by default. */
  readonly buttonLabel?: string;
  readonly description: string;
  readonly note: string;
  readonly onNote: (note: string) => void;
  /** Sends the trimmed note; never called with an empty one. */
  readonly onSend: (note: string) => void;
  readonly pending: boolean;
}

const NOTE_MAX_LENGTH = 4000;

const hint = (key: KeyHint | undefined): ReactNode =>
  key === undefined ? null : (
    <Kbd size="xs" aria-hidden>
      {key}
    </Kbd>
  );

const isSend = (event: KeyboardEvent<HTMLTextAreaElement>): boolean =>
  event.key === 'Enter' && (event.metaKey || event.ctrlKey);

/** A way out of the card at the bar's left, such as View Task or Open Session. */
export function CardLinkButton({
  label,
  onClick,
  loading = false,
  size = 'sm',
}: {
  readonly label: string;
  readonly onClick: () => void;
  /** Shown but not yet ready, such as View Task while its run is read, so the bar keeps its shape. */
  readonly loading?: boolean;
  /** Smaller inside a card's own body. */
  readonly size?: 'sm' | 'xs';
}) {
  return (
    <Button variant="default" size={size} loading={loading} onClick={onClick}>
      {label}
    </Button>
  );
}

/**
 * Every card's one action bar: the ways out on the left, the answers on the right with one filled primary, what is
 * neither in a ⋯ menu beside it, and the answer's error over them. Where the card stands alone it ends the card; in the Inbox's content it is held
 * at the pane's foot, so the answers stay in one place however long the card is. Send Back turns it into a
 * composer whose note grows up out of the bar. In the Inbox's content the box to ask about the card stands over the
 * answers, and what was asked ends the card's text just above the bar (`CardAskSlot`). With nothing to offer it draws
 * nothing; while the card's chat asks to give it an answer, that one question stands in place of them.
 */
export function CardActions({
  framed,
  start = [],
  note = null,
  noteRef,
  sendBack = null,
  extra = null,
  more = [],
  aroundMore = (menu) => menu,
  secondary = [],
  primary = null,
  error = null,
  decision = null,
  above = null,
}: {
  readonly framed: boolean;
  /** What of the card is held at the foot with the bar, over it. Drawn only where the card is unframed. */
  readonly above?: ReactNode;
  /** The ways out: View Task, Open Session, Open on GitHub, Full Diff. */
  readonly start?: readonly ReactNode[];
  readonly note?: BarNote | null;
  /** Opens and focuses the note, which the Inbox's `n` does. */
  readonly noteRef?: Ref<NoteHandle>;
  readonly sendBack?: BarSendBack | null;
  /** A control of its own before the buttons, such as Ask Someone's popover. */
  readonly extra?: ReactNode;
  /** What the ⋯ menu holds after Add a Note. */
  readonly more?: readonly BarMore[];
  /** Wraps the ⋯ button, so a popover one of its items opens can stand on it. */
  readonly aroundMore?: (menu: ReactNode) => ReactNode;
  /** Up to two default buttons. */
  readonly secondary?: readonly BarButton[];
  readonly primary?: BarPrimary | null;
  readonly error?: string | null;
  /** One short line over the buttons saying what each answer does for this card. */
  readonly decision?: string | null;
}) {
  const inTask = useContext(CardInTask);
  const slot = useContext(CardAskSlot);
  const asking = framed ? null : slot;
  const [composing, setComposing] = useState(sendBack !== null && sendBack.note !== '');
  // Once the note's field has been shown for the builder's words it stays, however the note or the answer changes:
  // a field that went while they typed would leave the next key to the Inbox's shortcuts.
  const [noting, setNoting] = useState(note !== null && note.value !== '');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const sendBackRef = useRef<HTMLButtonElement>(null);
  // Set when the builder opens or cancels a field, so a kept draft shown again never takes focus.
  const focusNext = useRef<'composer' | 'send-back' | 'note' | null>(null);
  useEffect(() => {
    if (focusNext.current === 'composer') composerRef.current?.focus();
    if (focusNext.current === 'send-back') sendBackRef.current?.focus();
    if (focusNext.current === 'note') noteField.current?.focus();
    focusNext.current = null;
  }, [composing, noting]);
  const openNote = (): void => {
    if (noteField.current !== null) {
      noteField.current.focus();
      return;
    }
    focusNext.current = 'note';
    setNoting(true);
  };
  useImperativeHandle(noteRef, () => ({ open: openNote }));

  // A way the card lacks is null and takes no room. A holder passes null, never an element that draws nothing,
  // so the bar can tell when it has nothing to show.
  const ways = start.filter((node) => node !== null && node !== undefined && node !== false);
  const answering = asking?.answering === true;
  if (
    answering ||
    (ways.length === 0 &&
      note === null &&
      sendBack === null &&
      extra === null &&
      more.length === 0 &&
      secondary.length === 0 &&
      primary === null &&
      error === null)
  )
    return asking === null ? null : (
      <>
        {asking.thread}
        <div className={classes['bar']} {...(answering ? { [ANSWERING_ATTRIBUTE]: true } : {})}>
          {asking.ask}
        </div>
      </>
    );

  const composer = composing ? sendBack : null;
  const trimmed = composer?.note.trim() ?? '';
  const send = (): void => {
    if (composer !== null && trimmed !== '' && !composer.pending) composer.onSend(trimmed);
  };
  const cancel = (): void => {
    // A kept note would open the composer again when the card is selected again.
    sendBack?.onNote('');
    focusNext.current = 'send-back';
    setComposing(false);
  };
  const noteOpen = note !== null && (noting || note.required === true);
  const busy = (sendBack?.pending ?? false) || (primary?.loading ?? false);
  const noteInMenu = note !== null && !noteOpen;
  const menu =
    !noteInMenu && more.length === 0 ? null : (
      // Focus goes where the item sends it (the note's field, a popover), not back to the ⋯ button.
      <Menu position="top-end" withinPortal returnFocus={false}>
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size="input-sm" aria-label="More">
            <IconDots size={16} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {noteInMenu ? <Menu.Item onClick={openNote}>Add a Note</Menu.Item> : null}
          {more.map((item) => (
            <Menu.Item key={item.label} onClick={item.onClick}>
              {item.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    );

  const answers =
    composer === null ? (
      <>
        {note === null || !noteOpen ? null : (
          <div style={{ flex: '1 1 14rem', minWidth: 0 }}>
            <DictatedTextarea
              ref={noteField}
              aria-label="Note"
              placeholder={
                note.required === true ? 'Add your note (required)' : 'Add a note (optional)'
              }
              {...(note.required === true ? { 'aria-required': true } : {})}
              autosize
              minRows={1}
              maxRows={4}
              value={note.value}
              onChange={(e) => {
                note.onChange(e.currentTarget.value);
              }}
              onFocus={() => {
                setNoting(true);
              }}
              onKeyDown={(event) => {
                if (!isSend(event)) return;
                event.preventDefault();
                note.onSubmit();
              }}
            />
          </div>
        )}
        {extra}
        {inTask || menu === null ? null : aroundMore(menu)}
        {sendBack === null ? null : (
          <Button
            ref={sendBackRef}
            variant="default"
            disabled={busy}
            title="Needs your note"
            onClick={() => {
              focusNext.current = 'composer';
              setComposing(true);
            }}
          >
            {sendBack.buttonLabel ?? 'Send Back'}
          </Button>
        )}
        {secondary.map((button) => (
          <Tooltip
            key={button.label}
            label={button.reason}
            disabled={button.reason === undefined || button.disabled !== true}
          >
            {/* A disabled button takes no pointer events, so the tooltip sits on a span around it. */}
            <span>
              <Button
                variant="default"
                {...(button.color === undefined ? {} : { color: button.color })}
                loading={button.loading ?? false}
                disabled={button.disabled ?? false}
                onClick={button.onClick}
              >
                {button.label}
              </Button>
            </span>
          </Tooltip>
        ))}
        {primary === null ? null : (
          <Button
            {...(primary.color === undefined ? {} : { color: primary.color })}
            loading={primary.loading ?? false}
            disabled={primary.disabled ?? false}
            onClick={primary.onClick}
            rightSection={hint(primary.hint)}
          >
            {primary.label}
          </Button>
        )}
        {inTask && menu !== null ? aroundMore(menu) : null}
      </>
    ) : (
      <>
        <Button variant="default" onClick={cancel}>
          Cancel
        </Button>
        <Button
          color="red"
          loading={composer.pending}
          disabled={trimmed === ''}
          onClick={send}
          rightSection={hint(KeyHint.CommandEnter)}
        >
          Send It Back
        </Button>
      </>
    );

  const bar = (
    <Stack gap="xs">
      {composer === null ? null : (
        <DictatedTextarea
          ref={composerRef}
          label={composer.label}
          description={composer.description}
          required
          autosize
          minRows={2}
          maxRows={8}
          maxLength={NOTE_MAX_LENGTH}
          value={composer.note}
          onChange={(e) => {
            composer.onNote(e.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (isSend(event)) {
              event.preventDefault();
              send();
            } else if (event.key === 'Escape') {
              // Esc cancels the composer only, not the drawer or sheet around the card.
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
        />
      )}
      {error === null ? null : (
        <Text size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
      {decision === null || composer !== null ? null : (
        <Stack gap={2}>
          {decision.split('\n').map((line) => {
            // A line per button reads "Name: what it does", the name in medium weight.
            const colon = decision.includes('\n') ? line.indexOf(': ') : -1;
            return (
              <Text key={line} size="sm" c="dimmed">
                {colon < 0 ? (
                  line
                ) : (
                  <>
                    <Text span fw={500} inherit>
                      {line.slice(0, colon)}
                    </Text>
                    {line.slice(colon)}
                  </>
                )}
              </Text>
            );
          })}
        </Stack>
      )}
      <Group justify={inTask ? 'flex-start' : 'space-between'} align="flex-end" gap="sm">
        {ways.length === 0 ? null : (
          <Group gap="sm">
            {ways.map((node, place) => (
              // Each card lists its ways in a fixed order, so a place names one.
              <Fragment key={place}>{node}</Fragment>
            ))}
          </Group>
        )}
        <Group
          justify={inTask ? 'flex-start' : 'flex-end'}
          align="flex-end"
          gap="sm"
          style={{ flex: '1 1 auto' }}
        >
          {answers}
        </Group>
      </Group>
    </Stack>
  );
  if (framed) return <div style={{ marginTop: 'var(--mantine-spacing-sm)' }}>{bar}</div>;
  return (
    <>
      {asking?.thread}
      <div className={classes['bar']}>
        {above === null ? null : <div className={classes['above']}>{above}</div>}
        {asking?.ask}
        {bar}
      </div>
    </>
  );
}
