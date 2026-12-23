import { NestedKnows, type ChatDto } from '@10db/contracts';
import { Radio, Stack, Text, Title } from '@mantine/core';

/** The top of a fresh tab that is to be nested: what the session starts with of its parent's conversation. */
export function NestedStart({
  parent,
  knows,
  disabled,
  onKnows,
}: {
  /** The session it is nested in; undefined until it is read. */
  readonly parent: ChatDto | undefined;
  readonly knows: NestedKnows;
  readonly disabled: boolean;
  readonly onKnows: (knows: NestedKnows) => void;
}) {
  const full = parent?.conversation.contextPct ?? null;
  return (
    <>
      <Title order={2} size={20} fw={600} mb={4}>
        What should it know?
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        It starts under {parent?.title ?? 'its parent'}, and the two run on their own from here.
      </Text>
      <Radio.Group
        aria-label="What it knows"
        value={knows}
        onChange={(value) => {
          onKnows(value === NestedKnows.Nothing ? NestedKnows.Nothing : NestedKnows.Conversation);
        }}
        mb="md"
      >
        <Stack gap="xs">
          <Radio
            value={NestedKnows.Conversation}
            disabled={disabled}
            label="This Conversation"
            description={`A copy of everything said so far${full === null ? '' : `, ${String(Math.round(full))}% of the context`}`}
          />
          <Radio
            value={NestedKnows.Nothing}
            disabled={disabled}
            label="Nothing"
            description="Only your message and the project"
          />
        </Stack>
      </Radio.Group>
    </>
  );
}
