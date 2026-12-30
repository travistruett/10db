import { Button, Group, Text, Tooltip } from '@mantine/core';

/** Stops the running step so the message is read now: the agent's name, what runs, and the action. */
export interface SendNowAction {
  readonly label: string;
  readonly behind: string | undefined;
  readonly sending: boolean;
  readonly send: () => void;
}

/** The message box's own inset, so what stands below it starts where its words do. */
const INSET = 12;

/**
 * Below the box of the last message the agent has not read: what it waits for, or Send Now, which says by being
 * there that it waits. Both are dim words, so the thread stays quiet.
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
        <Text size="xs" c="dimmed" pt={6} px={INSET}>
          {waits}
        </Text>
      )}
      {sendNow === null ? null : (
        <Group pt={4} px={INSET}>
          <Tooltip
            multiline
            maw={320}
            openDelay={300}
            position="bottom-start"
            label={`${sendNow.label} reads this when the current step ends. Send Now stops ${sendNow.behind ?? 'the step'} so it reads it right away.`}
          >
            <Button
              size="compact-xs"
              variant="transparent"
              px={0}
              fw={500}
              // With no box, the words brightening under the pointer say it can be pressed.
              vars={() => ({
                root: {
                  '--button-color': 'var(--mantine-color-dimmed)',
                  '--button-hover-color': 'var(--mantine-color-bright)',
                },
              })}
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
