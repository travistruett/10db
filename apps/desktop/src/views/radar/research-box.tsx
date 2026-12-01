import { RESEARCH_INPUT_MAX, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Box, Button, Group, MultiSelect, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import type { Ref } from 'react';
import { useStartResearchRun } from '../../daemon/radar-queries';
import {
  ALL_PROJECTS,
  pickChecked,
  projectsOf,
  whereFindingsGo,
  type CheckedAgainst,
} from './check-against';

/** Past this many characters a count shows under the field. */
const COUNT_FROM = 80_000;

const TOO_LONG = `That's more than ${RESEARCH_INPUT_MAX.toLocaleString('en-US')} characters. Paste the part that matters, or a link to it.`;

/**
 * The Research It box: one flat block on the panel tone, as the composer is. Enter is a new line and ⌘↵
 * submits, since a pasted report is a form's input and not a chat message.
 */
export function ResearchBox({
  projects,
  text,
  onText,
  checked,
  onChecked,
  fieldRef,
  onStarted,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly checked: CheckedAgainst;
  readonly onChecked: (checked: CheckedAgainst) => void;
  readonly fieldRef: Ref<HTMLTextAreaElement>;
  readonly onStarted: (run: ResearchRunDto) => void;
}) {
  const start = useStartResearchRun();
  const length = text.trim().length;
  const tooLong = length > RESEARCH_INPUT_MAX;
  const body = projectsOf(checked, projects);
  const canStart = length > 0 && !tooLong && body !== null;
  const submit = (): void => {
    if (!canStart || start.isPending) return;
    start.mutate(
      { text: text.trim(), projects: body },
      {
        onSuccess: (run) => {
          onText('');
          onStarted(run);
        },
      },
    );
  };
  return (
    <Box
      bg="var(--tendb-color-panel)"
      p="sm"
      style={{ borderRadius: 'var(--mantine-radius-md)' }}
      component="section"
      aria-label="Research It"
    >
      <Textarea
        ref={fieldRef}
        variant="unstyled"
        aria-label="What to research"
        placeholder="Paste a link, a research report, or just ask a question"
        autosize
        minRows={3}
        maxRows={12}
        data-autofocus
        value={text}
        error={tooLong ? TOO_LONG : undefined}
        onChange={(event) => {
          onText(event.currentTarget.value);
          if (start.isError) start.reset();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
        styles={{ input: { padding: 8 } }}
      />
      {length > COUNT_FROM && !tooLong ? (
        <Text size="xs" c="dimmed" px={8} aria-live="polite">
          {`${length.toLocaleString('en-US')} of ${RESEARCH_INPUT_MAX.toLocaleString('en-US')} characters`}
        </Text>
      ) : null}
      <Stack gap="xs" mt="xs">
        <Group justify="flex-end" align="center" wrap="wrap" gap="sm">
          <Group gap="sm" wrap="wrap" style={{ flex: '1 1 320px', minWidth: 0 }}>
            <MultiSelect
              size="sm"
              miw={220}
              maw="50%"
              style={{ flex: '0 1 auto' }}
              styles={{
                pillsList: { flexWrap: 'wrap' },
                inputField: { flex: '1 1 24px', minWidth: 24, width: 'auto' },
              }}
              aria-label="Check against"
              placeholder={checked.length === 0 ? 'Check against' : undefined}
              searchable
              hidePickedOptions={false}
              data={[
                { value: ALL_PROJECTS, label: 'All projects' },
                ...projects.map((p) => ({ value: p.id, label: p.name })),
              ]}
              value={[...checked]}
              onChange={(next) => {
                onChecked(pickChecked(checked, next));
              }}
            />
            <Text size="xs" c="dimmed" lineClamp={2} style={{ flex: '1 1 0', minWidth: 0 }}>
              {whereFindingsGo(checked, projects)}
            </Text>
          </Group>
          <Group gap="sm" wrap="nowrap" style={{ flex: 'none' }}>
            {start.isError ? (
              <Text size="xs" c="red" role="alert" maw={320}>
                {start.error.message}
              </Text>
            ) : null}
            <Tooltip label="⌘↵" openDelay={500}>
              <Button
                disabled={!canStart}
                loading={start.isPending}
                onClick={submit}
                // The disabled tone is the panel's own, so the button is set apart from the box it sits on.
                {...(canStart
                  ? {}
                  : { style: { background: 'var(--mantine-color-default-hover)' } })}
              >
                Research It
              </Button>
            </Tooltip>
          </Group>
        </Group>
      </Stack>
    </Box>
  );
}
