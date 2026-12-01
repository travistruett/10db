import {
  TopicEvery,
  type ProjectViewDto,
  type ResearchTopicDto,
  type ResearchTopicPatch,
} from '@10db/contracts';
import { Badge, Box, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { Markdown } from '../../conversation';
import { useAccounts } from '../../daemon/account-queries';
import {
  AccountEditor,
  CapEditor,
  NameEditor,
  ObjectiveEditor,
  ProjectsEditor,
  RhythmEditor,
  SourcesEditor,
  TagsEditor,
  TellMeEditor,
} from './brief-editors';
import { BriefFieldRow, CommitOn } from './brief-field';
import {
  patchBetween,
  rhythmFor,
  TELL_ME_LABEL,
  valuesOf,
  type BriefField,
  type BriefValues,
} from './brief-values';
import { rhythmWords, topicScope } from './topic-words';

/** The brief's sections, which are the steps of New Topic. */
export const BriefSection = {
  Objective: 'objective',
  Setup: 'setup',
  Sources: 'sources',
  Rhythm: 'rhythm',
  FirstRun: 'first-run',
} as const;
export type BriefSection = (typeof BriefSection)[keyof typeof BriefSection];

const bullets = (items: readonly string[]): string => items.map((item) => `- ${item}`).join('\n');

function Section({
  title,
  asking,
  children,
}: {
  readonly title: string;
  readonly asking: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Stack gap="sm" component="section" aria-label={title}>
      <Group justify="space-between" wrap="nowrap">
        <Text fz={12} fw={600} c="dimmed" component="h3" m={0}>
          {title}
        </Text>
        {asking ? (
          <Text fz={12} c="dimmed">
            Asking now
          </Text>
        ) : null}
      </Group>
      <Stack gap="md">{children}</Stack>
    </Stack>
  );
}

/**
 * A topic's brief, section by section. Editable, each value opens in place and saves as it is left, and the
 * conversation reads the brief as it stands; read only, it is the topic page's brief.
 */
export function TopicBrief({
  topic,
  projects,
  asking = null,
  readOnly = false,
  firstRun,
  onPatch,
}: {
  readonly topic: ResearchTopicDto;
  readonly projects: readonly ProjectViewDto[];
  /** The section the conversation is on now. */
  readonly asking?: BriefSection | null;
  readonly readOnly?: boolean;
  /** The First run section's content; absent leaves the section out. */
  readonly firstRun?: ReactNode;
  readonly onPatch: (patch: ResearchTopicPatch) => Promise<unknown>;
}) {
  const accounts = useAccounts().data ?? [];
  const values = valuesOf(topic);
  const save = <K extends BriefField>(field: K, value: BriefValues[K]): Promise<unknown> => {
    const patch = patchBetween(values, { ...values, [field]: value });
    return Object.keys(patch).length === 0 ? Promise.resolve() : onPatch(patch);
  };
  const common = { values, onSave: save, readOnly } as const;
  return (
    <Stack gap="xl">
      <Section title="Topic" asking={asking === BriefSection.Objective}>
        <BriefFieldRow
          {...common}
          label="Name"
          field="name"
          empty={(v) => v.trim() === ''}
          display={(v) => <Text size="sm">{v}</Text>}
          editor={(p) => <NameEditor {...p} />}
        />
        <BriefFieldRow
          {...common}
          label="Objective"
          field="objective"
          empty={(v) => v.trim() === ''}
          display={(v) => <Markdown text={v} />}
          editor={(p) => <ObjectiveEditor {...p} />}
        />
      </Section>
      <Section title="Your setup" asking={asking === BriefSection.Setup}>
        <BriefFieldRow
          {...common}
          label="Projects"
          field="projects"
          empty={() => false}
          display={() => (
            <Text size="sm" component="span">
              {topicScope(topic, projects)}
            </Text>
          )}
          editor={(p) => <ProjectsEditor {...p} projects={projects} />}
        />
        <BriefFieldRow
          {...common}
          label="Measures"
          field="measures"
          empty={(v) => v.length === 0}
          display={(v) => <Markdown text={bullets(v)} />}
          editor={(p) => (
            <TagsEditor {...p} placeholder="How you will know it is true" maxLength={300} />
          )}
        />
        <BriefFieldRow
          {...common}
          label="Read first"
          field="reads"
          empty={(v) => v.length === 0}
          display={(v) => <Markdown text={bullets(v)} />}
          editor={(p) => <TagsEditor {...p} placeholder="A file in the project" maxLength={500} />}
        />
        <BriefFieldRow
          {...common}
          label="Leave alone"
          field="exclusions"
          empty={(v) => v.length === 0}
          display={(v) => <Markdown text={bullets(v)} />}
          editor={(p) => <TagsEditor {...p} placeholder="Something not to raise" maxLength={300} />}
        />
      </Section>
      {readOnly && values.sources.length === 0 ? null : (
        <Section title="Sources" asking={asking === BriefSection.Sources}>
          <BriefFieldRow
            {...common}
            label="Where to look"
            field="sources"
            commit={CommitOn.Done}
            empty={(v) => v.length === 0}
            display={(v) => (
              <Stack gap={4}>
                {v.map((source) => (
                  <Group key={source.url} gap="xs" wrap="nowrap">
                    <Badge size="xs" variant="light" color="gray" style={{ flex: 'none' }}>
                      {source.kind === 'primary' ? 'Primary' : 'Lead'}
                    </Badge>
                    <Text
                      size="sm"
                      truncate
                      c="var(--mantine-color-bright)"
                      title={source.url}
                      style={{ minWidth: 0 }}
                    >
                      {source.url}
                    </Text>
                  </Group>
                ))}
              </Stack>
            )}
            editor={(p) => <SourcesEditor {...p} />}
          />
        </Section>
      )}
      <Section title="Rhythm" asking={asking === BriefSection.Rhythm}>
        <BriefFieldRow
          {...common}
          label="Schedule"
          field="rhythm"
          commit={CommitOn.Done}
          startFrom={(v) => v ?? rhythmFor(TopicEvery.Weekly, null)}
          empty={(v) => v === null}
          display={(v) => <Text size="sm">{rhythmWords(v)}</Text>}
          editor={(p) => <RhythmEditor {...p} />}
        />
        <BriefFieldRow
          {...common}
          label="Account"
          field="accountId"
          commit={CommitOn.Done}
          empty={(v) => v === null}
          display={(v) => (
            <Text size="sm">{accounts.find((a) => a.id === v)?.label ?? 'An account'}</Text>
          )}
          editor={(p) => <AccountEditor {...p} accounts={accounts} />}
        />
        <BriefFieldRow
          {...common}
          label="Cap per run"
          field="capTokens"
          empty={(v) => v === null}
          display={(v) => <Text size="sm">{`${String(Math.round((v ?? 0) / 1000))}k tokens`}</Text>}
          editor={(p) => <CapEditor {...p} />}
        />
        <BriefFieldRow
          {...common}
          label="Tell me"
          field="tellMe"
          commit={CommitOn.Done}
          empty={(v) => v === null}
          display={(v) => <Text size="sm">{v === null ? '' : TELL_ME_LABEL[v]}</Text>}
          editor={(p) => <TellMeEditor {...p} />}
        />
      </Section>
      {firstRun === undefined ? null : (
        <Section title="First run" asking={asking === BriefSection.FirstRun}>
          <Box>{firstRun}</Box>
        </Section>
      )}
    </Stack>
  );
}
