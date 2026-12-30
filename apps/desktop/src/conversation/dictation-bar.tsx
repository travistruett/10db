import { MICROPHONE_SETTINGS_URL } from '@10db/contracts';
import { Box, Button, Group, Loader, Progress, Text } from '@mantine/core';
import { openInBrowser } from '../desktop/tauri';
import type { DictationNotice, DictationView } from './dictation';
import { Elapsed } from './elapsed';

export interface DictationBarProps {
  readonly view: Exclude<DictationView, { readonly phase: 'idle' }>;
  readonly onCancel: () => void;
  readonly onDone: () => void;
}

const PREPARING = {
  permission: 'Waiting for permission to use the microphone…',
  download: 'Downloading the speech model…',
} as const;

/** The buttons don't take focus, so the cursor stays where the words will go. */
function keepFocus(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

/** What stands where Attach, the mic and the model choice were while recording. */
export function DictationBar({ view, onCancel, onDone }: DictationBarProps) {
  return (
    <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
      {view.phase === 'recording' ? (
        <Box
          w={8}
          h={8}
          bg="var(--mantine-color-red-filled)"
          style={{ borderRadius: '50%', flex: 'none' }}
        />
      ) : (
        <Loader size="xs" style={{ flex: 'none' }} />
      )}
      {view.phase === 'preparing' ? (
        <Text size="xs" c="dimmed" truncate style={{ flex: 1 }}>
          {view.what === null ? 'Starting…' : PREPARING[view.what]}
        </Text>
      ) : (
        <>
          <Text size="xs" style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}>
            <Elapsed since={view.since} />
          </Text>
          <Progress
            value={view.phase === 'recording' ? view.level * 100 : 0}
            w={40}
            size="sm"
            transitionDuration={100}
            aria-label="Microphone level"
            style={{ flex: 'none' }}
          />
          {/* One line whose end stays in view: what overflows leaves at the start. */}
          <Box
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              justifyContent: 'flex-end',
              overflow: 'hidden',
            }}
          >
            <Text size="sm" style={{ whiteSpace: 'nowrap', flexShrink: 0, marginRight: 'auto' }}>
              {view.words}
            </Text>
          </Box>
        </>
      )}
      <Button
        variant="subtle"
        color="gray"
        size="compact-sm"
        onMouseDown={keepFocus}
        onClick={onCancel}
      >
        Cancel
      </Button>
      {view.phase === 'preparing' ? null : (
        <Button
          size="compact-sm"
          loading={view.phase === 'finishing'}
          onMouseDown={keepFocus}
          onClick={onDone}
        >
          Done
        </Button>
      )}
    </Group>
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
