import { TellMe, type ProjectViewDto } from '@10db/contracts';
import {
  Box,
  Button,
  Collapse,
  Input,
  NumberInput,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { ProjectsField } from '../../shell/project-picker';
import { SectionLabel } from '../../shell/section-label';
import { AccountSelect } from '../settings/account-select';
import type { BriefField } from './brief-values';
import { checkedOf, projectsOf } from './check-against';
import { RhythmFields } from './rhythm-fields';
import classes from './topic-form.module.css';
import type { TopicForm } from './use-topic-form';
import { MeasuresField, SourcesField, TagsField } from './where-to-look-fields';

const OBJECTIVE_PLACEHOLDER =
  'Say what you want to be true, not what to search for. For example: “My agent setup stays at current good practice, and I hear about a change only when it would make lanes cheaper or faster.”';

/** A field that is outlined for a moment when the assistant writes it. */
function Field({
  form,
  name,
  children,
}: {
  readonly form: TopicForm;
  readonly name: BriefField;
  readonly children: ReactNode;
}) {
  return (
    <Box className={classes['field']} data-changed={form.changed.has(name) ? '' : undefined}>
      {children}
      {form.problems[name] === undefined ? null : (
        <Text size="xs" c="red" mt={4} role="alert">
          {form.problems[name]}
        </Text>
      )}
    </Box>
  );
}

/**
 * A topic's brief as a form of real inputs: What, When, Where to look, How to judge it, and a folded part for the
 * account, the cap and who is told. The same form is New Topic's page and a saved topic's Settings tab.
 */
export function TopicFormFields({
  form,
  projects,
}: {
  readonly form: TopicForm;
  readonly projects: readonly ProjectViewDto[];
}) {
  const accounts = useAccounts().data ?? [];
  const [more, setMore] = useState(false);
  const { values } = form;
  return (
    <Stack gap="xl" aria-label="Topic">
      <Stack gap="md" component="section" aria-label="What">
        <SectionLabel>What</SectionLabel>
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
        <Field form={form} name="objective">
          <Textarea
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
      <Stack gap="md" component="section" aria-label="When">
        <SectionLabel>When</SectionLabel>
        <Field form={form} name="rhythm">
          <RhythmFields
            rhythm={values.rhythm}
            onChange={(next, commit) => {
              form.update('rhythm', next, commit);
            }}
            onLeave={() => {
              form.leave('rhythm');
            }}
          />
        </Field>
      </Stack>
      <Stack gap="md" component="section" aria-label="Where to look">
        <SectionLabel>Where to look</SectionLabel>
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
      <Stack gap="md" component="section" aria-label="How to judge it">
        <SectionLabel>How to judge it</SectionLabel>
        <Field form={form} name="measures">
          <MeasuresField
            measures={values.measures}
            onChange={(next, commit) => {
              form.update('measures', next, commit);
            }}
            onLeave={() => {
              form.leave('measures');
            }}
          />
        </Field>
      </Stack>
      <Stack gap="md" component="section" aria-label="Account, spend and notifications">
        <Button
          variant="subtle"
          color="gray"
          size="compact-sm"
          style={{ alignSelf: 'flex-start' }}
          aria-expanded={more}
          leftSection={
            more ? (
              <IconChevronDown size={14} stroke={1.5} />
            ) : (
              <IconChevronRight size={14} stroke={1.5} />
            )
          }
          onClick={() => {
            setMore(!more);
          }}
        >
          Account, spend and notifications
        </Button>
        <Collapse expanded={more}>
          <Stack gap="md">
            <Field form={form} name="accountId">
              <AccountSelect
                label="Account"
                size="sm"
                w={360}
                accounts={accounts}
                clearable
                placeholder="The account its project uses"
                value={values.accountId}
                onChange={(next) => {
                  form.update('accountId', accounts.find((a) => a.id === next)?.id ?? null, true);
                }}
              />
            </Field>
            <Field form={form} name="capTokens">
              <NumberInput
                label="Cap per run"
                size="sm"
                w={200}
                min={1}
                max={5000}
                allowDecimal={false}
                allowNegative={false}
                placeholder="Radar’s cap"
                suffix="k tokens"
                value={values.capTokens === null ? '' : Math.round(values.capTokens / 1000)}
                onChange={(next) => {
                  form.update('capTokens', typeof next === 'number' ? next * 1000 : null);
                }}
                onBlur={() => {
                  form.leave('capTokens');
                }}
              />
            </Field>
            <Field form={form} name="tellMe">
              <Input.Wrapper label="Tell me">
                <SegmentedControl
                  mt={4}
                  size="sm"
                  aria-label="Tell me"
                  style={{ display: 'flex' }}
                  value={values.tellMe ?? TellMe.Actionable}
                  data={[
                    { value: TellMe.Actionable, label: 'When there’s something to act on' },
                    { value: TellMe.Every, label: 'Every report' },
                  ]}
                  onChange={(next) => {
                    form.update(
                      'tellMe',
                      next === TellMe.Every ? TellMe.Every : TellMe.Actionable,
                      true,
                    );
                  }}
                />
              </Input.Wrapper>
            </Field>
          </Stack>
        </Collapse>
      </Stack>
    </Stack>
  );
}
