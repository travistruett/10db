import { Box, CloseButton, Container, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { ContentWidth } from '../../shell/content-width';
import { ScrollPane } from '../../shell/scroll-edges';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { DiscussionSplit } from './discussion';

/** The page is at least this wide for a side panel to sit beside the form; narrower, it overlays as a drawer. */
const DOCK_FROM_PX = 700;
const ASIDE_PX = 360;

/** The page's own gutter, which the frame's scroll area pads its content with. */
const BLEED = {
  marginBlock: 'calc(-1 * var(--shell-content-padding-block, 20px))',
  marginInline: 'calc(-1 * var(--shell-content-padding-inline, 24px))',
} as const;

/**
 * A page whose form scrolls above a bar pinned to the bottom edge (an opaque strip with a hairline on top, so no
 * field shows through it), with an optional side panel docked beside it. Docked, the form reflows narrower; on a
 * page too narrow to hold both the panel is a drawer over it.
 */
export function PinnedBarPage({
  children,
  bar,
  thread,
  aside,
}: {
  readonly children: ReactNode;
  /** The pinned bar; absent leaves the page without one. */
  readonly bar?: ReactNode;
  /** A discussion under the page: the page and the thread split between them, each scrolling on its own. */
  readonly thread?: ReactNode;
  readonly aside?: {
    readonly title: string;
    readonly closeLabel: string;
    readonly opened: boolean;
    readonly onClose: () => void;
    readonly content: ReactNode;
  };
}) {
  const { ref, width } = useElementSize();
  const docked = width >= DOCK_FROM_PX;
  const page = (
    <ScrollPane padding="var(--shell-content-padding-block, 20px) var(--shell-content-padding-inline, 24px)">
      <Container size={ContentWidth.Reading} w="100%" p={0}>
        {children}
      </Container>
    </ScrollPane>
  );
  return (
    <Box ref={ref} style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', ...BLEED }}>
      <Box style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {thread === undefined ? page : <DiscussionSplit bare item={page} thread={thread} />}
        {bar === undefined ? null : (
          <Box
            style={{
              flex: 'none',
              background: 'var(--mantine-color-body)',
              borderTop: '1px solid var(--mantine-color-default-border)',
              padding: 'var(--mantine-spacing-sm) var(--shell-content-padding-inline, 24px)',
            }}
          >
            <Container size={ContentWidth.Reading} w="100%" p={0}>
              {bar}
            </Container>
          </Box>
        )}
      </Box>
      {aside === undefined ? null : docked ? (
        aside.opened ? (
          <Box
            component="aside"
            aria-label={aside.title}
            style={{
              flex: 'none',
              width: ASIDE_PX,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              borderLeft: '1px solid var(--mantine-color-default-border)',
              background: 'var(--mantine-color-body)',
            }}
          >
            <Box
              style={{
                flex: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px 8px 20px',
                borderBottom: '1px solid var(--mantine-color-default-border)',
              }}
            >
              <Text fz={14} fw={600} c="var(--mantine-color-bright)">
                {aside.title}
              </Text>
              <CloseButton aria-label={aside.closeLabel} onClick={aside.onClose} />
            </Box>
            <Box style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {aside.content}
            </Box>
          </Box>
        ) : null
      ) : (
        <SurfaceDrawer
          opened={aside.opened}
          onClose={aside.onClose}
          label={aside.title}
          title={aside.title}
          closeLabel={aside.closeLabel}
          widthPx={ASIDE_PX}
          // Its chat fills in the form beside it.
          closeOnClickOutside={false}
        >
          {aside.content}
        </SurfaceDrawer>
      )}
    </Box>
  );
}
