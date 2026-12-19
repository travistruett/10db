import type { CodexFeatureDto } from '@10db/contracts';
import {
  Alert,
  Button,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import { useCodexFeatures } from '../../daemon/codex-features-queries';
import { HelpHint, HelpText } from './help-hint';
import { SettingsCardHeading } from './setting-row';

const CODEX_HELP =
  "The features the Codex 10db runs lists, as codex features list prints them: each with Codex's own word for how finished it is. A switch you change is given to every Codex lane of this project when its session starts. 10db keeps its own value for the features its sandbox and guard depend on; those are marked and can't be switched here.";

/**
 * A stripe is a breath of the text color, so a switched-off track, which is the color of Mantine's own stripe,
 * still shows on it in both schemes.
 */
const STRIPE = 'color-mix(in srgb, var(--mantine-color-text) 3%, transparent)';
const HOVER = 'color-mix(in srgb, var(--mantine-color-text) 7%, transparent)';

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

/** Codex's stages in the order the table lists them: the ones Codex means people to switch come first. */
const STAGE_ORDER = ['experimental', 'stable', 'under development', 'deprecated', 'removed'];

function stageRank(stage: string): number {
  const rank = STAGE_ORDER.indexOf(stage);
  return rank === -1 ? STAGE_ORDER.length : rank;
}

/** The features by stage, then by name. */
function byStageThenName(a: CodexFeatureDto, b: CodexFeatureDto): number {
  return stageRank(a.stage) - stageRank(b.stage) || a.name.localeCompare(b.name);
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
    <Table.Tr>
      <Table.Td w="100%">
        <Group gap="xs" wrap="nowrap">
          <Text size="sm" ff="monospace">
            {feature.name}
          </Text>
          {feature.description === null ? null : (
            <HelpHint
              label={feature.name}
              {...(feature.title === null ? {} : { title: feature.title })}
            >
              <HelpText>{feature.description}</HelpText>
            </HelpHint>
          )}
          {kept ? (
            <Text size="xs" c="dimmed">
              Set by 10db
            </Text>
          ) : null}
        </Group>
      </Table.Td>
      <Table.Td miw={140} style={{ whiteSpace: 'nowrap' }}>
        <Text size="xs" c="dimmed" tt="capitalize">
          {feature.stage}
        </Text>
      </Table.Td>
      <Table.Td w={1}>
        <Switch
          aria-label={feature.name}
          checked={feature.tendb ?? switches[feature.name] ?? feature.enabled}
          disabled={kept}
          onChange={(event) => {
            onChange(withSwitch(switches, feature, event.currentTarget.checked));
          }}
        />
      </Table.Td>
    </Table.Tr>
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
  const matching = features.filter(
    (feature) =>
      feature.name.includes(wanted) ||
      feature.stage.includes(wanted) ||
      (feature.title?.toLowerCase().includes(wanted) ?? false),
  );
  // A removed feature does nothing, so it is left out unless the builder switched it or searched for it.
  const shown = matching
    .filter(
      (feature) =>
        feature.stage !== 'removed' || wanted !== '' || switches[feature.name] !== undefined,
    )
    .toSorted(byStageThenName);
  const hidden = matching.length - shown.length;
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
        // The sticky header would square off the box's rounded corners.
        <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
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
              <Table
                striped="odd"
                stripedColor={STRIPE}
                highlightOnHover
                highlightOnHoverColor={HOVER}
                stickyHeader
                verticalSpacing={6}
                horizontalSpacing="md"
              >
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Feature</Table.Th>
                    <Table.Th>Stage</Table.Th>
                    <Table.Th>On</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {shown.map((feature) => (
                    <FeatureRow
                      key={feature.name}
                      feature={feature}
                      switches={switches}
                      onChange={onChange}
                    />
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </ScrollArea.Autosize>
        </Paper>
      )}
      {hidden > 0 && !problem ? (
        <Text size="xs" c="dimmed">
          {`${String(hidden)} removed ${hidden === 1 ? 'feature' : 'features'} hidden.`}
        </Text>
      ) : null}
    </Stack>
  );
}
