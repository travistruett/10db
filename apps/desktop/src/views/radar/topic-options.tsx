import { TellMe, type ProjectId } from '@10db/contracts';
import { Box, Input, NumberInput, Paper, SegmentedControl, Stack, Text } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { useRadarSettings } from '../../daemon/radar-topic-queries';
import { AccountSelect } from '../settings/account-select';
import { useProjects } from '../../daemon/queries';
import { RadarModelChip } from './radar-model-chip';
import { useRunAccount } from './run-account';
import { Field } from './topic-field';
import type { BriefValues } from './brief-values';
import type { TopicForm } from './use-topic-form';

/** What an empty cap means: Settings › Radar's, said with its number once it is known. */
function capDescription(capTokens: number | undefined): string {
  return capTokens === undefined
    ? 'Leave empty to use Radar’s cap.'
    : `Leave empty to use Radar’s cap of ${String(Math.round(capTokens / 1000))}k tokens.`;
}

/** The projects a topic's model is picked through; none when it reads every project. */
function idsOf(projects: BriefValues['projects']): readonly ProjectId[] {
  return 'all' in projects ? [] : projects.ids;
}

/** The account a topic runs on, what a run may spend and who is told: one bordered block, never folded. */
export function TopicOptions({ form }: { readonly form: TopicForm }) {
  const accounts = useAccounts().data ?? [];
  const radar = useRadarSettings().data;
  const { values } = form;
  const projects = useProjects().data ?? [];
  const run = useRunAccount(idsOf(values.projects), projects, values.accountId);
  // A pick belongs to the account it was made on: when the run's account moves, the pick would
  // silently fall back to the default, so it is cleared and the chip says so.
  const pickedOn = useRef(run.accountId);
  useEffect(() => {
    const before = pickedOn.current;
    pickedOn.current = run.accountId;
    if (before === null || run.accountId === null || before === run.accountId) return;
    if (values.model === null && values.effort === null) return;
    form.update('model', null, true);
    form.update('effort', null, true);
  }, [run.accountId, values.model, values.effort, form]);
  return (
    <Paper withBorder radius="md" p="md" aria-label="Options" component="section">
      <Stack gap="md">
        <Text size="sm" fw={600} c="var(--mantine-color-bright)">
          Options
        </Text>
        <Field form={form} name="accountId">
          <AccountSelect
            label="Account"
            size="sm"
            w={360}
            maw="100%"
            accounts={accounts}
            clearable
            placeholder="The account its project uses"
            value={values.accountId}
            onChange={(next) => {
              form.update('accountId', accounts.find((a) => a.id === next)?.id ?? null, true);
            }}
          />
        </Field>
        <Field form={form} name="model">
          <Input.Wrapper
            label="Model"
            description="What each run thinks with. Leave it on the default for the account's Balanced model."
          >
            <Box mt={4}>
              <RadarModelChip
                projectId={run.projectId}
                accountId={run.accountId}
                model={values.model}
                effort={values.effort}
                onPick={(model, effort) => {
                  form.update('model', model, true);
                  form.update('effort', effort, true);
                }}
              />
            </Box>
          </Input.Wrapper>
        </Field>
        <Field form={form} name="capTokens">
          <NumberInput
            label="Cap per run"
            description={capDescription(radar?.capTokens)}
            size="sm"
            w={200}
            min={1}
            max={5000}
            allowDecimal={false}
            allowNegative={false}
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
            <Box mt={4}>
              <SegmentedControl
                size="sm"
                aria-label="Tell me"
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
            </Box>
          </Input.Wrapper>
        </Field>
      </Stack>
    </Paper>
  );
}
