import { Box, Group, Modal, Text, type ModalRootProps } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { SCROLL_EDGE_SHADE } from './scroll-edges';
import { useHiddenEdges } from './use-hidden-edges';

/**
 * A faint shadow cast by the header or footer onto the content scrolled under it, in the `edge` shade as
 * `EdgeShadows`.
 */
const scrollShadow = (shown: boolean, direction: 1 | -1) =>
  shown ? `0 ${String(3 * direction)}px 4px -2px ${SCROLL_EDGE_SHADE}` : 'none';

export interface FormModalProps {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly size?: ModalRootProps['size'];
  /** The actions, right-aligned in a footer that never scrolls away. */
  readonly actions: ReactNode;
  /**
   * Why the last submit failed, always in full: beside the actions that caused it, or on its own
   * line above them when it doesn't fit there.
   */
  readonly error?: string | null;
  /** A quiet line at the footer's left, such as what the next step still needs; an error takes its place. */
  readonly note?: string | null;
  /** Which step of a wizard the body shows, so each opens at its top and not where the last was scrolled to. */
  readonly step?: number;
  readonly children: ReactNode;
}

/**
 * A modal whose body scrolls under a fixed header and footer, so its actions are always on screen.
 * The header or footer casts a shadow while content is hidden past it.
 */
export function FormModal({
  opened,
  onClose,
  title,
  size = 'lg',
  actions,
  error = null,
  note = null,
  step,
  children,
}: FormModalProps) {
  const { ref, edges, onScroll } = useHiddenEdges();

  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      size={size}
      centered
      // `style` on Modal.Content lands on the positioning wrapper; the panel is styled through `content`.
      styles={{ content: { display: 'flex', flexDirection: 'column', overflow: 'hidden' } }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header
          style={{
            flex: 'none',
            boxShadow: scrollShadow(edges.top, 1),
            transition: 'box-shadow 200ms ease',
          }}
        >
          <Modal.Title>{title}</Modal.Title>
          <Modal.CloseButton aria-label="Close" />
        </Modal.Header>
        <Box style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          <Modal.Body
            key={step}
            ref={ref}
            onScroll={onScroll}
            // With the footer's own padding, the distance `ModalActions` keeps.
            pb={24}
            style={{ flex: 1, overflowY: 'auto' }}
          >
            {children}
          </Modal.Body>
        </Box>
        <Group
          justify="space-between"
          p="md"
          style={{
            flex: 'none',
            // Positioned so its shadow paints over the scrolled content.
            position: 'relative',
            borderTop: '1px solid var(--mantine-color-default-border)',
            boxShadow: scrollShadow(edges.bottom, -1),
            transition: 'box-shadow 200ms ease',
          }}
        >
          <Box style={{ minWidth: 0, maxWidth: '100%' }}>
            <Group gap="xs" wrap="nowrap" align="flex-start" role="alert">
              {error ? (
                <>
                  <IconAlertTriangle
                    size={20}
                    stroke={1.5}
                    color="var(--mantine-color-red-filled)"
                    style={{ flex: 'none' }}
                  />
                  <Text size="sm" c="red" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {error}
                  </Text>
                </>
              ) : null}
            </Group>
            {note === null || error ? null : (
              <Text size="xs" c="dimmed">
                {note}
              </Text>
            )}
          </Box>
          {/* Kept right when a long error takes the line above them. */}
          <Group gap="sm" wrap="nowrap" style={{ flex: 'none', marginLeft: 'auto' }}>
            {actions}
          </Group>
        </Group>
      </Modal.Content>
    </Modal.Root>
  );
}
