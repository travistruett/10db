import { Center, Stack, Text } from '@mantine/core';
import { Dropzone, type DropzoneProps } from '@mantine/dropzone';
import { useWindowEvent } from '@mantine/hooks';
import { IconPaperclip } from '@tabler/icons-react';
import {
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import { useFrameSlots } from '../shell/frame-slots';
import classes from './attach-target.module.css';
import { pastedFiles } from './pasted-files';

// The one place the window takes files: a drop, a paste and the picker all end in `onFiles`. Mantine's
// Dropzone (react-dropzone) owns the drag events, the hidden file input and the picker; this adds paste,
// which it lacks, and the part of the target the files are over.

/** Marks an element inside a target as a place of its own to drop on; its value comes back with the files. */
export const ATTACH_KEY_ATTRIBUTE = 'data-attach-key';
const OVER_ATTRIBUTE = 'data-attach-over';

/** What a target that is more than its own box says while files are dragged, and how far it reaches. */
export interface AttachArea {
  readonly title: string;
  /** What becomes of the files, in a few words. */
  readonly detail: string;
  /** The whole window, for a modal, which the content column lies under. */
  readonly overWindow?: boolean;
}

export interface AttachTargetProps {
  /**
   * The files dropped, pasted or picked, unchecked: the surface's adapter says which it takes. `over` is the
   * `data-attach-key` of the part they were dropped on, null for the target itself, a paste or the picker.
   */
  readonly onFiles: (files: File[], over: string | null) => void;
  /** Set to the function that opens the picker. */
  readonly openRef?: Ref<() => void>;
  /** What the picker offers, as MIME types with their extensions; a drop or a paste of anything else still comes. */
  readonly accept?: DropzoneProps['accept'];
  /** Takes nothing: no drop, no paste, no picker. */
  readonly disabled?: boolean;
  /** The hidden file input's accessible name. */
  readonly inputLabel: string;
  /**
   * The content column is the target from the moment files are over the window, under these words; the children
   * are drawn as they are. Without it the children are the target, and say so with an `AttachOverlay` of their own.
   */
  readonly area?: AttachArea;
  /**
   * With `area`: a paste into a text field outside this selector is the field's own, not a file for the target;
   * and a drop while a modal is open is ignored.
   */
  readonly pasteOnlyIn?: string;
  /**
   * The target adds no box of its own: its children are laid out by its parent, as if it were not there
   * (a surface whose layout hands its children their height, like the Board's columns).
   */
  readonly boxless?: boolean;
  readonly style?: CSSProperties;
  readonly children?: ReactNode;
}

/** The words a target shows over itself while files are dragged over it. Drawn inside an `AttachTarget`. */
export function AttachOverlay({ children }: { readonly children: ReactNode }) {
  const words = (
    <Center className={classes['overlay']}>
      <Text size="sm" c="dimmed">
        {children}
      </Text>
    </Center>
  );
  return (
    <>
      <Dropzone.Accept>{words}</Dropzone.Accept>
      <Dropzone.Reject>{words}</Dropzone.Reject>
    </>
  );
}

export function AttachTarget({
  onFiles,
  openRef,
  accept,
  disabled = false,
  inputLabel,
  area,
  pasteOnlyIn,
  boxless = false,
  style,
  children,
}: AttachTargetProps) {
  const { drawerHost } = useFrameSlots();
  const card = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(0);
  // Dropzone counts the drag's enters and leaves, and a drop fires no leave: one that lands outside the area
  // would leave it standing over the content. A new key starts the count again. A drop inside keeps its key,
  // since its files are still being read.
  useWindowEvent('drop', (event) => {
    if (area === undefined) return;
    const own = card.current?.closest(`.${classes['area'] ?? ''}`);
    if (event.target instanceof Node && own?.contains(event.target) === true) return;
    setDrag((count) => count + 1);
  });
  const over = useRef<Element | null>(null);
  const mark = (next: Element | null): void => {
    if (over.current === next) return;
    over.current?.removeAttribute(OVER_ATTRIBUTE);
    next?.setAttribute(OVER_ATTRIBUTE, '');
    over.current = next;
  };
  const take = (files: readonly File[]): void => {
    const key = over.current?.getAttribute(ATTACH_KEY_ATTRIBUTE) ?? null;
    mark(null);
    // Mantine locks the page's scroll while a modal is open.
    const underModal =
      pasteOnlyIn !== undefined && document.body.hasAttribute('data-scroll-locked');
    if (!disabled && !underModal && files.length > 0) onFiles([...files], key);
  };
  const paste = (clipboard: DataTransfer | null, target: EventTarget | null = null): boolean => {
    if (disabled) return false;
    if (
      pasteOnlyIn !== undefined &&
      target instanceof Element &&
      target.closest('input, textarea, [contenteditable=""], [contenteditable="true"]') !== null &&
      target.closest(pasteOnlyIn) === null
    )
      return false;
    const files = pastedFiles(clipboard);
    if (files.length === 0) return false;
    onFiles(files, null);
    return true;
  };
  // An area takes a paste wherever the cursor is.
  useWindowEvent('paste', (event) => {
    if (area !== undefined && paste(event.clipboardData, event.target)) event.preventDefault();
  });

  const shared = {
    // A target that takes nothing ignores drags rather than being disabled: a disabled Dropzone marks
    // everything inside it disabled, and the Board's cards sit inside one.
    activateOnDrag: !disabled,
    multiple: true,
    // The picker is the file input's own, in every browser the window runs in.
    useFsAccessApi: false,
    activateOnKeyboard: false,
    onDrop: take,
    // A file the picker would not have offered is still the surface's to refuse, in its own words.
    onReject: (rejections: readonly { readonly file: File }[]) => {
      take(rejections.map((rejection) => rejection.file));
    },
    inputProps: { 'aria-label': inputLabel },
    ...(accept === undefined ? {} : { accept }),
    ...(openRef === undefined ? {} : { openRef }),
  } satisfies Partial<DropzoneProps>;

  if (area !== undefined) {
    // Outside a frame (a view rendered alone) there is no content column to cover, so the window is.
    const host = area.overWindow === true ? null : drawerHost;
    return (
      <>
        <Dropzone.FullScreen
          active={!disabled}
          key={drag}
          className={
            host === null
              ? `${classes['area'] ?? ''} ${classes['overWindow'] ?? ''}`
              : classes['area']
          }
          {...(host === null ? {} : { portalProps: { target: host } })}
          {...shared}
        >
          <Center h="100%">
            <div ref={card} className={classes['card']}>
              <span className={classes['tile']}>
                <IconPaperclip size={20} stroke={1.5} aria-hidden />
              </span>
              <Stack gap={0} style={{ minWidth: 0 }}>
                <Text size="sm" fw={600} c="bright">
                  {area.title}
                </Text>
                <Text size="xs" c="dimmed">
                  {area.detail}
                </Text>
              </Stack>
            </div>
          </Center>
        </Dropzone.FullScreen>
        {children}
      </>
    );
  }
  return (
    <Dropzone
      unstyled
      enablePointerEvents
      activateOnClick={false}
      className={
        boxless ? `${classes['target'] ?? ''} ${classes['boxless'] ?? ''}` : classes['target']
      }
      {...(style === undefined ? {} : { style })}
      onDragOver={(event) => {
        mark(
          event.target instanceof Element
            ? event.target.closest(`[${ATTACH_KEY_ATTRIBUTE}]`)
            : null,
        );
      }}
      onDragLeave={() => {
        mark(null);
      }}
      onPaste={(event: ClipboardEvent) => {
        if (paste(event.clipboardData)) event.preventDefault();
      }}
      {...shared}
    >
      {children}
    </Dropzone>
  );
}
