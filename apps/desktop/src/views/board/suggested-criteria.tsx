import { Button, Checkbox, Group, ScrollArea, Stack, Text } from '@mantine/core';
import { DictatedTextarea } from '../../conversation/dictated-field';
import classes from './suggested-criteria.module.css';
import type { SuggestedCriteria } from './use-suggested-criteria';

/**
 * The acceptance criteria the task's chat suggests, as a list to work on: untick what doesn't fit, change the words
 * in place, and add the rest. Nothing for a chat that suggests none.
 */
export function SuggestedCriteriaList({
  suggested,
  title = null,
  room = null,
  primary = false,
}: {
  readonly suggested: SuggestedCriteria;
  /** What the list is, where nothing above it says so. */
  readonly title?: string | null;
  /** The most height the lines may take, as a CSS length; past it they scroll and the buttons stay in sight. */
  readonly room?: string | null;
  /** Adding them is the one thing to press here. */
  readonly primary?: boolean;
}) {
  const { lines } = suggested;
  if (lines.length === 0) return null;
  const kept = lines.filter((line) => line.kept && line.text.trim() !== '').length;
  return (
    <Stack gap="sm" data-testid="suggested-criteria">
      <Stack gap={2}>
        {title === null ? null : (
          <Text size="sm" fw={500}>
            {title}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          Suggested from your code. Untick what doesn’t fit, or click a line to change it.
        </Text>
      </Stack>
      <ScrollArea.Autosize
        type="never"
        scrollFade="y"
        {...(room === null ? {} : { mah: room })}
        className={classes['scroll']}
      >
        <Stack component="ul" gap={8} p={4} m={0} aria-label="Suggested acceptance criteria">
          {lines.map((line, at) => (
            // The list keeps its order and its length while it stands.
            <li key={at} className={classes['line']} data-kept={line.kept || undefined}>
              <span className={classes['tick']}>
                <Checkbox
                  size="xs"
                  checked={line.kept}
                  aria-label={`Keep suggestion ${String(at + 1)}`}
                  onChange={(event) => {
                    suggested.change(at, { kept: event.currentTarget.checked });
                  }}
                />
              </span>
              <DictatedTextarea
                variant="unstyled"
                size="sm"
                autosize
                minRows={1}
                value={line.text}
                aria-label={`Suggestion ${String(at + 1)}`}
                className={classes['words']}
                classNames={{ input: classes['input'] ?? '' }}
                onChange={(event) => {
                  suggested.change(at, { text: event.currentTarget.value });
                }}
              />
            </li>
          ))}
        </Stack>
      </ScrollArea.Autosize>
      <Group gap="xs">
        <Button
          size="xs"
          variant={primary ? 'filled' : 'default'}
          disabled={kept === 0}
          loading={suggested.adding}
          onClick={suggested.add}
        >
          {`Add ${String(kept)} ${kept === 1 ? 'Criterion' : 'Criteria'}`}
        </Button>
        <Button size="xs" variant="subtle" color="gray" onClick={suggested.dismiss}>
          Dismiss
        </Button>
      </Group>
      {suggested.error === null ? null : (
        <Text size="sm" c="red" role="alert">
          {`Couldn’t add them: ${suggested.error}`}
        </Text>
      )}
    </Stack>
  );
}
