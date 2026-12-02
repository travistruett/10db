import type { ProjectViewDto } from '@10db/contracts';
import { Box, Button, Divider, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { BriefValues } from './brief-values';
import { TopicStep } from './topic-steps';
import { TopicOptions } from './topic-options';
import { rhythmWords } from './topic-words';
import type { TopicForm } from './use-topic-form';

/** One block of the summary: its name and Edit, then its lines. */
function Block({
  title,
  step,
  onEdit,
  children,
}: {
  readonly title: string;
  readonly step: TopicStep;
  readonly onEdit: (step: TopicStep) => void;
  readonly children: ReactNode;
}) {
  return (
    <Box component="section" aria-label={title}>
      <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text size="sm" fw={600} c="var(--mantine-color-bright)">
          {title}
        </Text>
        <Button
          variant="subtle"
          color="gray"
          size="compact-xs"
          aria-label={`Edit ${title}`}
          onClick={() => {
            onEdit(step);
          }}
        >
          Edit
        </Button>
      </Box>
      <Stack gap={6} mt={6}>
        {children}
      </Stack>
    </Box>
  );
}

/** A dim label over its value, the value on as many lines as it needs. */
function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <Box>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text component="div" size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {children}
      </Text>
    </Box>
  );
}

const NONE = (
  <Text span c="dimmed">
    None
  </Text>
);

function projectNames(values: BriefValues, projects: readonly ProjectViewDto[]): string {
  if ('all' in values.projects) return 'All projects';
  const ids = values.projects.ids;
  return projects
    .filter((p) => ids.includes(p.id))
    .map((p) => p.name)
    .join(', ');
}

/** The last step: a calm summary of the first three, each with an Edit that goes back, then the Options block. */
export function TopicReview({
  form,
  projects,
  onEdit,
}: {
  readonly form: TopicForm;
  readonly projects: readonly ProjectViewDto[];
  readonly onEdit: (step: TopicStep) => void;
}) {
  const { values } = form;
  const sources = values.sources.filter((s) => s.url.trim() !== '');
  const measures = values.measures.filter((m) => m.trim() !== '');
  return (
    <Stack gap="lg">
      <Stack gap="md" component="section" aria-label="Summary">
        <Block title="Topic" step={TopicStep.Topic} onEdit={onEdit}>
          <Line label="Name">{values.name.trim()}</Line>
          <Line label="Stay on top of">{values.objective.trim()}</Line>
          <Line label="Projects">{projectNames(values, projects)}</Line>
        </Block>
        <Divider />
        <Block title="When" step={TopicStep.When} onEdit={onEdit}>
          <Line label="Runs">{values.rhythm === null ? NONE : rhythmWords(values.rhythm)}</Line>
        </Block>
        <Divider />
        <Block title="Where to look" step={TopicStep.Where} onEdit={onEdit}>
          <Line label="Sources">
            {sources.length === 0
              ? NONE
              : sources.map((s) => `${s.url.trim()} (${s.kind})`).join('\n')}
          </Line>
          <Line label="Read first">
            {values.reads.length === 0 ? NONE : values.reads.join(', ')}
          </Line>
          <Line label="Leave alone">
            {values.exclusions.length === 0 ? NONE : values.exclusions.join(', ')}
          </Line>
          <Line label="Worth acting on">{measures.length === 0 ? NONE : measures.join('\n')}</Line>
        </Block>
      </Stack>
      <TopicOptions form={form} />
    </Stack>
  );
}
