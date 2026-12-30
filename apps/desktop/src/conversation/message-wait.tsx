import { Button, Group, Text, Tooltip } from '@mantine/core';

/** Stops the running step so the message is read now: the agent's name, what runs, and the action. */
export interface SendNowAction {
  readonly label: string;
  readonly behind: string | undefined;
  readonly sending: boolean;
  readonly send: () => void;
}

/**
 * Below the box of the last message the agent has not read, at its left edge: what it waits for, or Send Now, which
 * says by being there that it waits.
 */
export function MessageWait({
  waits,
  sendNow,
}: {
  /** What the message waits for where only the builder can end the wait: Hand Back, or a card's answer. */
  readonly waits: string | null;
  readonly sendNow: SendNowAction | null;
}) {
  return (
    <>
      {waits === null ? null : (
        <Text size="xs" c="dimmed" pt={6}>
          {waits}
        </Text>
      )}
      {sendNow === null ? null : (
        <Group pt={6}>
          <Tooltip
            multiline
            maw={320}
            openDelay={300}
            position="bottom-start"
            label={`${sendNow.label} reads this when the current step ends. Send Now stops ${sendNow.behind ?? 'the step'} so it reads it right away.`}
          >
            <Button
              size="compact-xs"
              variant="default"
              // An outline alone: the fill is a message box's own.
              vars={() => ({ root: { '--button-bg': 'transparent' } })}
              loading={sendNow.sending}
              onClick={sendNow.send}
            >
              Send Now
            </Button>
          </Tooltip>
        </Group>
      )}
    </>
  );
}
