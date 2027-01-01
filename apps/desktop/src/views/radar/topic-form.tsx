import type { ProjectViewDto } from '@10db/contracts';
import { Box, Input, Stack, TextInput } from '@mantine/core';
import { ProjectsField } from '../../shell/project-picker';
import { SectionLabel } from '../../shell/section-label';
import type { ReactNode } from 'react';
import { checkedOf, projectsOf } from './check-against';
import { useRunAccount } from './run-account';
import { RhythmFields } from './rhythm-fields';
import { Field } from './topic-field';
import { TopicOptions } from './topic-options';
import type { TopicForm } from './use-topic-form';
import { MeasuresField, SourcesField, TagsField } from './where-to-look-fields';
import { DictatedTextarea, DictationProject } from '../../conversation/dictated-field';

const OBJECTIVE_PLACEHOLDER =
  'Say what you want to be true, not what to search for. For example: “My agent setup stays at current good practice, and I hear about a change only when it would make lanes cheaper or faster.”';

interface SectionProps {
  readonly form: TopicForm;
}

/** Dictation in a topic is on the project its runs are, which the rail's may not be. */
function OnTopicsProject({ form, children }: SectionProps & { readonly children: ReactNode }) {
  const { projects, accountId } = form.values;
  return (
    <DictationProject value={useRunAccount(projects, accountId).projectId}>
      {children}
    </DictationProject>
  );
}

/** The topic's name, what it is for and the projects it reads. */
export function WhatFields({
  form,
  projects,
}: SectionProps & { readonly projects: readonly ProjectViewDto[] }) {
  const { values } = form;
  return (
    <Stack gap="md">
      <Field form={form} name="name">
        <TextInput
          label="Name"
          size="sm"
          placeholder="Short lane prompts"
          maxLength={80}
          value={values.name}
          onChange={(event) => {
            form.update('name', event.currentTarget.value);
          }}
          onBlur={() => {
            form.leave('name');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') form.leave('name');
          }}
        />
      </Field>
      <OnTopicsProject form={form}>
        <Field form={form} name="objective">
          <DictatedTextarea
            label="What do you want to stay on top of?"
            size="sm"
            autosize
            minRows={3}
            maxRows={12}
            maxLength={2000}
            placeholder={OBJECTIVE_PLACEHOLDER}
            value={values.objective}
            onChange={(event) => {
              form.update('objective', event.currentTarget.value);
            }}
            onBlur={() => {
              form.leave('objective');
            }}
          />
        </Field>
      </OnTopicsProject>
      <Field form={form} name="projects">
        <Input.Wrapper
          label="Projects"
          description="Each run reads these projects’ code, instructions, goals and open tasks."
        >
          <Box mt={4}>
            <ProjectsField
              projects={projects}
              value={checkedOf(values.projects)}
              onChange={(next) => {
                const picked = projectsOf(next, projects);
                if (picked !== null) form.update('projects', picked, true);
              }}
            />
          </Box>
        </Input.Wrapper>
      </Field>
    </Stack>
  );
}

export function WhenFields({ form }: SectionProps) {
  return (
    <Field form={form} name="rhythm">
      <RhythmFields
        rhythm={form.values.rhythm}
        onChange={(next, commit) => {
          form.update('rhythm', next, commit);
        }}
        onLeave={() => {
          form.leave('rhythm');
        }}
      />
    </Field>
  );
}

/** Where a run looks: its sources, the files to read first and what to leave alone. */
export function WhereFields({ form }: SectionProps) {
  const { values } = form;
  return (
    <Stack gap="md">
      <Field form={form} name="sources">
        <SourcesField
          sources={values.sources}
          onChange={(next, commit) => {
            form.update('sources', next, commit);
          }}
          onLeave={() => {
            form.leave('sources');
          }}
        />
      </Field>
      <Field form={form} name="reads">
        <TagsField
          label="Read first"
          placeholder="A file or folder in the project"
          maxLength={500}
          maxTags={30}
          value={values.reads}
          onChange={(next) => {
            form.update('reads', next, true);
          }}
        />
      </Field>
      <Field form={form} name="exclusions">
        <TagsField
          label="Leave alone"
          placeholder="Anything the run should not report on"
          maxLength={300}
          maxTags={20}
          value={values.exclusions}
          onChange={(next) => {
            form.update('exclusions', next, true);
          }}
        />
      </Field>
    </Stack>
  );
}

/** What makes a finding worth acting on. */
export function JudgeFields({ form }: SectionProps) {
  return (
    <OnTopicsProject form={form}>
      <Field form={form} name="measures">
        <MeasuresField
          measures={form.values.measures}
          onChange={(next, commit) => {
            form.update('measures', next, commit);
          }}
          onLeave={() => {
            form.leave('measures');
          }}
        />
      </Field>
    </OnTopicsProject>
  );
}

/**
 * A saved topic's Settings tab: What, When, Where to look and How to judge it as one form, then the Options
 * block. New Topic draws the same fields one step at a time.
 */
export function TopicFormFields({
  form,
  projects,
}: {
  readonly form: TopicForm;
  readonly projects: readonly ProjectViewDto[];
}) {
  return (
    <Stack gap="xl" aria-label="Topic">
      <Stack gap="md" component="section" aria-label="What">
        <SectionLabel>What</SectionLabel>
        <WhatFields form={form} projects={projects} />
      </Stack>
      <Stack gap="md" component="section" aria-label="When">
        <SectionLabel>When</SectionLabel>
        <WhenFields form={form} />
      </Stack>
      <Stack gap="md" component="section" aria-label="Where to look">
        <SectionLabel>Where to look</SectionLabel>
        <WhereFields form={form} />
      </Stack>
      <Stack gap="md" component="section" aria-label="How to judge it">
        <SectionLabel>How to judge it</SectionLabel>
        <JudgeFields form={form} />
      </Stack>
      <TopicOptions form={form} />
    </Stack>
  );
}
