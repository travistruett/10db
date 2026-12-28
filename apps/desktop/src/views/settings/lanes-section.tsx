import type { BandTrialArmView } from '@10db/contracts';
import { Badge, Group, Text } from '@mantine/core';
import { useBandTrial } from '../../daemon/queries';
import { SettingRow, SettingsCard } from './setting-row';
import { formatTokens } from './accounts/usage-text';

const ARM_LABEL: Readonly<Record<BandTrialArmView['arm'], string>> = {
  control: 'Handoff at 300k to 400k',
  a: 'Handoff at 200k to 400k',
  c: 'Handoff at 400k to 500k',
};

const ARM_NOTE: Readonly<Record<BandTrialArmView['arm'], string>> = {
  control: 'The band lanes use today.',
  a: 'An earlier band.',
  c: 'A later band.',
};

const VERDICT_LABEL: Readonly<Record<BandTrialArmView['verdict'], string>> = {
  cant_tell: "Can't tell",
  harm: 'Harm: 5% of new tasks',
  declared: 'Declared',
};

function percent(value: number): string {
  return `${String(Math.round(value * 100))}%`;
}

function tokens(value: number | null): string {
  return value === null ? 'none yet' : `${formatTokens(value)} tokens`;
}

function ArmRow({ arm }: { readonly arm: BandTrialArmView }) {
  return (
    <SettingRow
      label={ARM_LABEL[arm.arm]}
      description={`${ARM_NOTE[arm.arm]} ${percent(arm.share)} of new tasks.`}
    >
      <Group justify="flex-end" gap="xs">
        <Text size="xs" c="dimmed" flex="1 1 200px">
          {`${tokens(arm.costPerTask)} after the crossing per finished task, first pass ${
            arm.firstPassRate === null ? 'none yet' : percent(arm.firstPassRate)
          } (${String(arm.crossed)} crossed)`}
        </Text>
        <Badge variant="light" flex="none" color={arm.verdict === 'harm' ? 'red' : 'gray'}>
          {VERDICT_LABEL[arm.verdict]}
        </Badge>
      </Group>
    </SettingRow>
  );
}

export function LanesSection() {
  const trial = useBandTrial();
  return (
    <SettingsCard
      title="Handoff Band"
      description="New tasks on a learning project draw a band at random. 10db compares them at fixed looks and says so here only once one is decided."
    >
      {(trial.data?.arms ?? []).map((arm) => (
        <ArmRow key={arm.arm} arm={arm} />
      ))}
    </SettingsCard>
  );
}
