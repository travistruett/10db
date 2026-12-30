import { MICROPHONE_SETTINGS_URL } from '@10db/contracts';
import { ActionIcon, Box, Button, Group, Loader, Text } from '@mantine/core';
import { IconPlayerStopFilled } from '@tabler/icons-react';
import { openInBrowser } from '../desktop/tauri';
import type { DictationNotice, DictationView } from './dictation';
import { LevelLine, type LevelLineProps } from './level-line';

/** The widest the line of levels grows. */
const LINE_WIDTH = 320;

export interface DictationBarProps {
  readonly view: Exclude<DictationView, { readonly phase: 'idle' }>;
  readonly onLevel: LevelLineProps['onLevel'];
  /** Cancels while preparing, and finishes the recording once it listens. */
  readonly onStop: () => void;
}

const PREPARING = {
  permission: 'Waiting for permission to use the microphone…',
  download: 'Downloading the speech model…',
} as const;

/** The buttons don't take focus, so the cursor stays in the input. */
function keepFocus(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

/** The line of levels and the recording's own Stop, which stand before Send. */
export function DictationBar({ view, onLevel, onStop }: DictationBarProps) {
  return (
    <>
      <Box style={{ flex: '1 1 0', minWidth: 0, maxWidth: LINE_WIDTH }}>
        {view.phase === 'preparing' ? (
          <Group gap="xs" wrap="nowrap" justify="flex-end">
            <Loader size="xs" style={{ flex: 'none' }} />
            <Text size="xs" c="dimmed" truncate>
              {view.what === null ? 'Starting…' : PREPARING[view.what]}
            </Text>
          </Group>
        ) : (
          <LevelLine onLevel={onLevel} flat={view.phase === 'finishing'} />
        )}
      </Box>
      <ActionIcon
        variant="default"
        size="lg"
        aria-label="Stop Recording"
        loading={view.phase === 'finishing'}
        onMouseDown={keepFocus}
        onClick={onStop}
      >
        <IconPlayerStopFilled size={16} />
      </ActionIcon>
    </>
  );
}

const NOTICE = {
  denied: "10db Dictation can't use the microphone.",
  no_microphone: 'No microphone found.',
  stopped: 'Dictation stopped.',
  cancelled: 'Dictation cancelled.',
} as const;

export interface DictationNoticeLineProps {
  readonly notice: DictationNotice;
  readonly onPutBack: () => void;
}

/** Why a recording ended without being asked to, or the way back from a Cancel. */
export function DictationNoticeLine({ notice, onPutBack }: DictationNoticeLineProps) {
  return (
    <Group gap="xs" pt={4} role="status">
      <Text size="xs" c={notice.kind === 'cancelled' ? 'dimmed' : 'red'}>
        {NOTICE[notice.kind]}
      </Text>
      {notice.kind === 'denied' ? (
        <Button
          variant="subtle"
          size="compact-xs"
          onClick={() => {
            void openInBrowser(MICROPHONE_SETTINGS_URL);
          }}
        >
          Open System Settings
        </Button>
      ) : null}
      {notice.kind === 'cancelled' ? (
        <Button variant="subtle" size="compact-xs" onMouseDown={keepFocus} onClick={onPutBack}>
          Put Back
        </Button>
      ) : null}
    </Group>
  );
}
