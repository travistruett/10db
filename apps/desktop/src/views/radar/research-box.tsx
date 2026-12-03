import {
  RESEARCH_INPUT_MAX,
  type Effort,
  type ProjectViewDto,
  type ResearchRunDto,
} from '@10db/contracts';
import { Box, Button, Group, Text, Textarea, Tooltip } from '@mantine/core';
import { useState, type ReactNode, type Ref } from 'react';
import { useStartResearchRun } from '../../daemon/radar-queries';
import { ProjectsField } from '../../shell/project-picker';
import { projectsOf, type CheckedAgainst } from './check-against';
import { RadarModelChip } from './radar-model-chip';
import { useRunAccount } from './run-account';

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
  secondary,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly checked: CheckedAgainst;
  readonly onChecked: (checked: CheckedAgainst) => void;
  readonly fieldRef: Ref<HTMLTextAreaElement>;
  readonly onStarted: (run: ResearchRunDto) => void;
  /** A control beside Research It. */
  readonly secondary?: ReactNode;
}) {
  const start = useStartResearchRun();
  const length = text.trim().length;
  const tooLong = length > RESEARCH_INPUT_MAX;
  const body = projectsOf(checked, projects);
  const canStart = length > 0 && !tooLong && body !== null;
  // Models belong to an account, so a pick is kept only for the account it was made under.
  const ids = body === null || 'all' in body ? [] : body.ids;
  const { projectId: modelProject, accountId } = useRunAccount(ids, projects, null);
  const [pick, setPick] = useState<{
    readonly accountId: string;
    readonly model: string | null;
    readonly effort: Effort | null;
  } | null>(null);
  const picked = pick !== null && pick.accountId === accountId ? pick : null;
  const submit = (): void => {
    if (!canStart || start.isPending) return;
    start.mutate(
      {
        text: text.trim(),
        projects: body,
        ...(picked === null ? {} : { model: picked.model, effort: picked.effort }),
      },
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
        placeholder="Paste a link or a release note, or ask a question about your project"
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
      <Group justify="space-between" align="center" wrap="wrap" gap="sm" mt="xs">
        <ProjectsField
          projects={projects}
          value={checked}
          onChange={onChecked}
          onCard
          ariaLabel="Project to check against"
        />
        <Group gap="sm" wrap="nowrap" style={{ flex: 'none' }}>
          {start.isError ? (
            <Text size="xs" c="red" role="alert" maw={320}>
              {start.error.message}
            </Text>
          ) : null}
          <RadarModelChip
            projectId={modelProject}
            accountId={accountId}
            model={picked?.model ?? null}
            effort={picked?.effort ?? null}
            onPick={(model, effort) => {
              if (accountId !== null) setPick({ accountId, model, effort });
            }}
          />
          {secondary}
          <Tooltip label="⌘↵" openDelay={500}>
            <Button
              size="sm"
              disabled={!canStart}
              loading={start.isPending}
              onClick={submit}
              // The disabled tone is the panel's own, so the button is set apart from the box it sits on.
              {...(canStart ? {} : { style: { background: 'var(--mantine-color-default-hover)' } })}
            >
              Research It
            </Button>
          </Tooltip>
        </Group>
      </Group>
    </Box>
  );
}
