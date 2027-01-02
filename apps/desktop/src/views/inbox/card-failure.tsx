import {
  readRetryNote,
  RETRY_NOTE_DETAIL,
  RetryNote,
  type InboxItemDto,
  type RetryNoteParts,
} from '@10db/contracts';
import { Stack, Text } from '@mantine/core';
import { CardSection, Printed } from './card-section';

/** How many failing tests a card names before it counts the rest. */
const TESTS_NAMED = 3;

/** What a failed check said, read from 10db's note for the next run; null for a card whose note quotes no check. */
export function failedCheckOf(item: InboxItemDto): RetryNoteParts | null {
  const retry = RetryNote.safeParse(item.detail?.[RETRY_NOTE_DETAIL]);
  if (!retry.success) return null;
  const parts = readRetryNote(retry.data.note);
  return parts.tests.length === 0 && parts.printed === null ? null : parts;
}

/** What failed, by name, with the lines the check printed about it. */
export function FailedCheck({ failed }: { readonly failed: RetryNoteParts }) {
  const more = failed.tests.length - TESTS_NAMED;
  return (
    <CardSection label="What failed" testId="card-failure">
      <Stack gap="xs">
        {failed.tests.slice(0, TESTS_NAMED).map((test) => {
          // The note writes a test as its file, then its name when the output gave one.
          const [file = test, ...name] = test.split(' > ');
          return (
            <div key={test} style={{ overflowWrap: 'anywhere' }}>
              <Text size="sm">{name.length === 0 ? file : name.join(' > ')}</Text>
              {name.length === 0 ? null : (
                <Text size="xs" ff="monospace" c="dimmed">
                  {file}
                </Text>
              )}
            </div>
          );
        })}
        {more > 0 ? <Text size="sm" c="dimmed">{`and ${String(more)} more`}</Text> : null}
        {failed.printed === null ? null : (
          <Printed text={failed.printed} label="What the check printed" />
        )}
      </Stack>
    </CardSection>
  );
}
