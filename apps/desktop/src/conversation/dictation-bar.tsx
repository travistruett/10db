import { MICROPHONE_SETTINGS_URL } from '@10db/contracts';
import { ActionIcon, Box, Button, Group, Loader, Text } from '@mantine/core';
import { IconPlayerStopFilled } from '@tabler/icons-react';
import { openInBrowser } from '../desktop/tauri';
import type { DictationNotice, DictationView } from './dictation';
import type { TidyNotice } from './tidy';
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
  tidied: 'Tidied up',
  not_tidied: 'Not tidied up',
} as const;

export interface DictationNoticeLineProps {
  readonly notice: DictationNotice | TidyNotice;
  readonly onPutBack: () => void;
  readonly onUndo: () => void;
}

/** Notices that report nothing wrong. */
const CALM: ReadonlySet<keyof typeof NOTICE> = new Set(['cancelled', 'tidied', 'not_tidied']);

/** Why a recording ended without being asked to, what the tidy-up did, or the way back from either. */
export function DictationNoticeLine({ notice, onPutBack, onUndo }: DictationNoticeLineProps) {
  return (
    <Group gap="xs" pt={4} role="status">
      <Text size="xs" c={CALM.has(notice.kind) ? 'dimmed' : 'red'}>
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
      {'heard' in notice && notice.heard !== null ? (
        <Button variant="subtle" size="compact-xs" onMouseDown={keepFocus} onClick={onUndo}>
          Undo
        </Button>
      ) : null}
    </Group>
  );
}
