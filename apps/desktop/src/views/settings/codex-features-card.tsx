import type { CodexFeatureDto } from '@10db/contracts';
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import { useCodexFeatures } from '../../daemon/codex-features-queries';
import { SettingsCardHeading } from './setting-row';

const CODEX_HELP =
  "The features the Codex 10db runs lists, as codex features list prints them: each with Codex's own word for how finished it is. A switch you change is given to every Codex lane of this project when its session starts. 10db keeps its own value for the features its sandbox and guard depend on; those are marked and can't be switched here.";

/** The tallest the list grows before it scrolls, so the page keeps its Claude card in reach. */
const LIST_MAX_HEIGHT = 480;

type Switches = Readonly<Record<string, boolean>>;

/** The switches after `feature` is set to `on`: a feature back at Codex's own state is no longer named. */
function withSwitch(switches: Switches, feature: CodexFeatureDto, on: boolean): Switches {
  const rest = Object.fromEntries(
    Object.entries(switches).filter(([name]) => name !== feature.name),
  );
  return on === feature.enabled ? rest : { ...rest, [feature.name]: on };
}

function FeatureRow({
  feature,
  switches,
  onChange,
}: {
  readonly feature: CodexFeatureDto;
  readonly switches: Switches;
  readonly onChange: (switches: Switches) => void;
}) {
  const kept = feature.tendb !== null;
  return (
    <Group justify="space-between" wrap="nowrap" px="md" py={6}>
      <Group gap="xs" wrap="wrap">
        <Text size="sm" ff="monospace">
          {feature.name}
        </Text>
        <Badge variant="light" color="gray" size="sm">
          {feature.stage}
        </Badge>
        {kept ? (
          <Text size="xs" c="dimmed">
            Set by 10db
          </Text>
        ) : null}
      </Group>
      <Switch
        aria-label={feature.name}
        checked={feature.tendb ?? switches[feature.name] ?? feature.enabled}
        disabled={kept}
        onChange={(event) => {
          onChange(withSwitch(switches, feature, event.currentTarget.checked));
        }}
      />
    </Group>
  );
}

/** The installed Codex's features as switches; the ones the builder changed are saved with the page. */
export function CodexFeaturesCard({
  switches,
  onChange,
  note,
}: {
  readonly note?: string;
  readonly switches: Switches;
  readonly onChange: (switches: Switches) => void;
}) {
  const list = useCodexFeatures();
  const [filter, setFilter] = useState('');
  const features = list.data?.features ?? [];
  const wanted = filter.trim().toLowerCase();
  const shown = features.filter(
    (feature) => feature.name.includes(wanted) || feature.stage.includes(wanted),
  );
  const problem = list.isError ? "10db couldn't read Codex's features." : list.data?.problem;
  return (
    <Stack gap="xs">
      <SettingsCardHeading
        title="Codex"
        {...(note === undefined ? {} : { note })}
        description={`${String(Object.keys(switches).length)} switched for this project's Codex lanes.`}
        help={CODEX_HELP}
        action={
          <TextInput
            aria-label="Filter Codex Features"
            placeholder="Filter by name or stage"
            size="xs"
            value={filter}
            onChange={(event) => {
              setFilter(event.currentTarget.value);
            }}
          />
        }
      />
      {problem ? (
        <Alert color="yellow" title="Codex's features aren't listed yet">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{problem}</Text>
            <Button
              size="xs"
              variant="default"
              loading={list.isFetching}
              onClick={() => void list.refetch()}
            >
              Try Again
            </Button>
          </Stack>
        </Alert>
      ) : (
        <Paper withBorder radius="md">
          <ScrollArea.Autosize mah={LIST_MAX_HEIGHT}>
            {list.isPending ? (
              <Text size="sm" c="dimmed" p="md">
                Reading Codex's features…
              </Text>
            ) : shown.length === 0 ? (
              <Text size="sm" c="dimmed" p="md">
                No feature matches.
              </Text>
            ) : (
              shown.map((feature) => (
                <FeatureRow
                  key={feature.name}
                  feature={feature}
                  switches={switches}
                  onChange={onChange}
                />
              ))
            )}
          </ScrollArea.Autosize>
        </Paper>
      )}
    </Stack>
  );
}
