import { CloseButton, Group } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { useEffect, useEffectEvent, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFrameSlots } from './frame-slots';
import { EdgeShadows } from './scroll-edges';
import classes from './surface-drawer.module.css';
import { useHiddenEdges } from './use-hidden-edges';

/** The drawer's smallest and largest width, and the share of the surface it takes between them. */
const MIN_PX = 480;
const MAX_PX = 760;
/** A surface narrower than this gives the drawer all of its width. */
const FULL_UNDER_PX = 640;

/**
 * How much of the surface the drawer covers from the right, for a view that keeps clear of it: a CSS length to use
 * inside a container (`container-type: inline-size`) as wide as the surface.
 */
export const SURFACE_DRAWER_COVERS = `clamp(${String(MIN_PX)}px, 50cqw, ${String(MAX_PX)}px)`;

/**
 * A slide-out drawer from the content surface's right edge: half the surface (480 to 760 px, all of it
 * when the surface is under 640), in the surface's own tone with a hairline left edge. It is not modal:
 * the view beside it stays usable. A press on the content beside it closes it, except on an element
 * marked `data-keeps-drawer` (a card that opens its own drawer, the button that toggles this one) or
 * anything outside the content (menus, dialogs, the sidebar). A drawer used together with what is beside
 * it, or one that would lose work, turns that off with `closeOnClickOutside={false}`. Esc while focus is
 * inside it or has fallen to the page, or its close button, closes it. It slides in over 150 ms, or
 * appears at once with reduced motion.
 */
export function SurfaceDrawer({
  opened,
  onClose,
  label,
  closeLabel = 'Close',
  widthPx,
  actions,
  closeOnClickOutside = true,
  showing,
  title,
  pinned,
  footer,
  fill = false,
  children,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
  /** Names the drawer for assistive tech and heads it. */
  readonly label: string;
  /** The close button's name, when it says more than Close ("Close Plan"). */
  readonly closeLabel?: string;
  /** The width it asks for in a surface that has the room, where the default is half the surface. */
  readonly widthPx?: number;
  /** Icon buttons for what the drawer shows (links out, copy), on its top edge before the close button. */
  readonly actions?: ReactNode;
  /** A press on the content beside the drawer closes it; false for one used beside a chat, or that holds unsaved work. */
  readonly closeOnClickOutside?: boolean;
  /** What it shows, such as a record's id: when it changes while open, focus that was lost comes back in. */
  readonly showing?: string;
  /** A heading on the top edge, at the left; absent, the top edge holds only the buttons. */
  readonly title?: ReactNode;
  /** What stays under the top edge while the body scrolls, such as the shown thing's title and its tabs. */
  readonly pinned?: ReactNode;
  /** The drawer's actions, in a bar pinned to its bottom edge below the scrolling body. */
  readonly footer?: ReactNode;
  /** The body holds panes that scroll on their own (a split): it is not padded or scrolled itself. */
  readonly fill?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { drawerHost } = useFrameSlots();
  const { ref: layerRef, width } = useElementSize();
  const drawer = useRef<HTMLElement | null>(null);
  const { ref: bodyRef, edges, onScroll } = useHiddenEdges();

  // Focus moves in, so Esc works at once, and goes back to where it was when the drawer closes.
  useEffect(() => {
    if (!opened) return;
    const before = document.activeElement;
    drawer.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
    // The drawer's element is drawn again once the frame's layer is there, so focus follows it.
  }, [opened, drawerHost]);

  // A link inside that opens something else redraws the body under the focus, which falls to the page,
  // where Esc no longer reaches the drawer: focus comes back to the drawer.
  useEffect(() => {
    if (!opened || showing === undefined) return;
    if (!drawer.current?.contains(document.activeElement)) drawer.current?.focus();
  }, [opened, showing]);

  // A pick that saves at once can redraw the control under the focus, which then falls to the page: Esc there
  // still belongs to the open drawer. Focus anywhere else (a field, a menu) keeps its own Esc, and a modal open
  // over the drawer (a run window it opened) takes Esc for itself whatever holds the focus. Mantine closes a modal
  // from a window listener in the capture phase; this one is added there once, when the drawer opens, so it runs
  // before that of any modal opened over it and still finds the modal open.
  const closeFromPage = useEffectEvent(onClose);
  useEffect(() => {
    if (!opened) return;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const focused = document.activeElement;
      if (focused !== null && focused !== document.body) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
      closeFromPage();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [opened]);

  useEffect(() => {
    if (!opened || !closeOnClickOutside) return;
    const onPointerDown = (event: PointerEvent): void => {
      // The drawer sits in its layer, in the frame's drawer host, beside the view in the content box.
      const content = drawer.current?.parentElement?.parentElement?.parentElement;
      const target = event.target;
      if (!(target instanceof Element) || !content?.contains(target)) return;
      if (drawer.current?.contains(target) || target.closest('[data-keeps-drawer]')) return;
      // A press in a drawer opened over this one is for that drawer.
      if (target.closest('[data-surface-drawer]')) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [opened, closeOnClickOutside, onClose]);

  if (!opened) return null;

  // Esc from a dialog the drawer opened (a confirm, a picture) belongs to that dialog: it sits outside
  // the drawer in the page, though React lets its events bubble through.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.stopPropagation();
    onClose();
  };

  const full = width > 0 && width < FULL_UNDER_PX;
  const drawerWidth = full
    ? '100%'
    : widthPx === undefined
      ? `clamp(${String(MIN_PX)}px, 50%, ${String(MAX_PX)}px)`
      : `min(${String(widthPx)}px, 100%)`;
  const layer = (
    <div ref={layerRef} className={classes['layer']}>
      {/* A dialog's own key handling: Esc closes it, while focus is inside. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <aside
        ref={drawer}
        className={classes['drawer']}
        data-surface-drawer
        data-full={full ? '' : undefined}
        style={{ width: drawerWidth }}
        role="dialog"
        aria-modal="false"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className={classes['head']}>
          {title === undefined ? null : <div className={classes['title']}>{title}</div>}
          {actions === undefined ? null : (
            <Group gap={4} wrap="nowrap">
              {actions}
            </Group>
          )}
          <CloseButton aria-label={closeLabel} onClick={onClose} />
        </div>
        {pinned === undefined ? null : <div className={classes['pinned']}>{pinned}</div>}
        <div className={classes['scroll']}>
          <div
            ref={bodyRef}
            onScroll={onScroll}
            className={classes['body']}
            data-fill={fill ? '' : undefined}
          >
            {children}
          </div>
          {fill ? null : <EdgeShadows edges={edges} />}
        </div>
        {footer === undefined ? null : <div className={classes['footer']}>{footer}</div>}
      </aside>
    </div>
  );
  // Outside a frame (a screen drawn alone) the drawer covers the nearest positioned ancestor instead.
  return drawerHost === null ? layer : createPortal(layer, drawerHost);
}
