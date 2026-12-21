import { ActionIcon, Group, Modal, Text, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';

/** How long ago the list was read, said the way a person would. */
function updatedText(updatedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  if (minutes < 1) return 'Updated just now';
  return `Updated ${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`;
}

/**
 * The import form's window. Every step keeps its size, and the title, body and footer share one left and one
 * right edge, so moving between the list, the question and the result changes the content and nothing else.
 */
export function ImportFrame({
  opened,
  onClose,
  title,
  refresh,
  summary,
  error,
  actions,
  children,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly title: string;
  /** The refresh button, shown beside the title on the list. */
  readonly refresh: {
    readonly busy: boolean;
    readonly updatedAt: number;
    readonly run: () => void;
  } | null;
  readonly summary: ReactNode;
  readonly error: string | null;
  /** The footer's buttons; null leaves the footer out, for a screen whose body carries its one action. */
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  // Read when the pointer arrives, so the text is fresh without a timer.
  const [now, setNow] = useState(0);
  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      size={960}
      centered
      styles={{
        content: {
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          height: 'min(680px, calc(100vh - 64px))',
        },
      }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header style={{ flex: 'none' }}>
          <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
            <Modal.Title>{title}</Modal.Title>
            {refresh === null ? null : (
              <Tooltip label={updatedText(refresh.updatedAt, now)}>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label="Refresh"
                  loading={refresh.busy}
                  onClick={refresh.run}
                  onMouseEnter={() => {
                    setNow(Date.now());
                  }}
                >
                  <IconRefresh size={15} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
          <Modal.CloseButton aria-label="Close" />
        </Modal.Header>
        <Modal.Body
          p={0}
          style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        >
          {children}
        </Modal.Body>
        {actions === null ? null : (
          <Group
            justify="space-between"
            px="md"
            py="sm"
            wrap="nowrap"
            style={{ flex: 'none', borderTop: '1px solid var(--mantine-color-default-border)' }}
          >
            <Group gap="xs" wrap="nowrap" role="alert" style={{ minWidth: 0 }}>
              {error === null ? (
                summary
              ) : (
                <>
                  <IconAlertTriangle
                    size={18}
                    stroke={1.5}
                    color="var(--mantine-color-red-filled)"
                    style={{ flex: 'none' }}
                  />
                  <Text size="sm" c="red" style={{ overflowWrap: 'anywhere' }}>
                    {error}
                  </Text>
                </>
              )}
            </Group>
            <Group gap="sm" wrap="nowrap" style={{ flex: 'none' }}>
              {actions}
            </Group>
          </Group>
        )}
      </Modal.Content>
    </Modal.Root>
  );
}
