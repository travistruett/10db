import {
  effectiveClaudeSettings,
  effectiveCodexSettings,
  TENDB_CLAUDE_DEFAULT_SETTINGS,
  withClaudeSetting,
  type ClaudeSettingChoice,
  type EffectiveCodexSetting,
  type EffectiveSetting,
} from '@10db/contracts';
import { Badge, Button, Group, Paper, SegmentedControl, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { SettingsCardHeading } from './setting-row';

const CLAUDE_EFFECTIVE_HELP =
  "What a Claude lane of this project runs with, whichever Claude account it uses (plan, Bedrock or API key): 10db's defaults, your own settings over them, and the keys 10db keeps. A default can be changed here, which adds it to your Claude Settings above; Reset takes it back out. A key 10db keeps can't be changed.";

const CODEX_EFFECTIVE_HELP =
  "What 10db passes to a Codex lane's session beyond Codex's own settings: the features you switched above, and the keys 10db keeps for the sandbox, permissions and guard. The features 10db pins are marked in the list above.";

const SOURCE_LABEL = {
  'tendb-default': "10db's default",
  builder: 'Yours',
  'tendb-kept': 'Kept by 10db',
} as const;

const SOURCE_COLOR = {
  'tendb-default': 'blue',
  builder: 'green',
  'tendb-kept': 'gray',
} as const;

function SourceBadge({ source }: { readonly source: keyof typeof SOURCE_LABEL }) {
  return (
    <Badge variant="light" color={SOURCE_COLOR[source]} size="sm">
      {SOURCE_LABEL[source]}
    </Badge>
  );
}

const choiceLabel = (choice: ClaudeSettingChoice) => String(choice);

function RowShell({
  name,
  badge,
  detail,
  control,
}: {
  readonly name: string;
  readonly badge: ReactNode;
  readonly detail: ReactNode;
  readonly control?: ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-start" px="md" py={8}>
      <Stack gap={2} flex="1 1 200px" miw={0}>
        <Group gap="xs">
          <Text size="sm" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
            {name}
          </Text>
          {badge}
        </Group>
        {detail}
      </Stack>
      {control}
    </Group>
  );
}

function DefaultControl({
  row,
  text,
  onChange,
}: {
  readonly row: EffectiveSetting;
  readonly text: string;
  readonly onChange: (text: string) => void;
}) {
  const setting = TENDB_CLAUDE_DEFAULT_SETTINGS.find((candidate) => candidate.key === row.key);
  if (setting === undefined) return null;
  const parsed: unknown = row.value === null ? null : JSON.parse(row.value);
  // A value of the builder's that is none of the choices leaves the control unselected.
  const current = typeof parsed === 'string' || typeof parsed === 'boolean' ? String(parsed) : '';
  return (
    <Group gap="xs" wrap="nowrap">
      <SegmentedControl
        aria-label={row.key}
        size="xs"
        data={setting.choices.map((choice) => ({
          value: choiceLabel(choice),
          label: choiceLabel(choice),
        }))}
        value={current}
        onChange={(picked) => {
          const choice = setting.choices.find((candidate) => choiceLabel(candidate) === picked);
          if (choice !== undefined) onChange(withClaudeSetting(text, row.key, choice));
        }}
      />
      {row.source === 'builder' ? (
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            onChange(withClaudeSetting(text, row.key, undefined));
          }}
        >
          Reset
        </Button>
      ) : null}
    </Group>
  );
}

function ClaudeRow({
  row,
  text,
  onChange,
}: {
  readonly row: EffectiveSetting;
  readonly text: string;
  readonly onChange: (text: string) => void;
}) {
  const detail =
    row.source === 'tendb-kept' ? (
      <Text size="xs" c="dimmed">
        {row.why}
      </Text>
    ) : row.source === 'builder' && row.tendbDefault !== null ? (
      <Text size="xs" c="dimmed">
        Your value {row.value} is in effect; 10db's default is {row.tendbDefault}.
      </Text>
    ) : row.why === null ? (
      <Text size="xs" c="dimmed">
        {row.value}
      </Text>
    ) : (
      <Text size="xs" c="dimmed">
        {row.value}. {row.why}
      </Text>
    );
  const changeable = row.source !== 'tendb-kept' && row.why !== null;
  return (
    <RowShell
      name={row.key}
      badge={<SourceBadge source={row.source} />}
      detail={detail}
      control={changeable ? <DefaultControl row={row} text={text} onChange={onChange} /> : null}
    />
  );
}

/**
 * The Claude settings a lane runs with: 10db's defaults the builder may change, their own keys, and the keys
 * 10db keeps with the reason. A change is written into the Claude Settings text above.
 */
export function ClaudeEffectiveCard({
  text,
  onChange,
  note,
}: {
  readonly note?: string;
  readonly text: string;
  readonly onChange: (text: string) => void;
}) {
  const rows = effectiveClaudeSettings(text);
  return (
    <Stack gap="xs">
      <SettingsCardHeading
        title="Claude Lanes Run With"
        {...(note === undefined ? {} : { note })}
        description="Each setting, and who set it."
        help={CLAUDE_EFFECTIVE_HELP}
      />
      <Paper withBorder radius="md" aria-label="Claude Lanes Run With">
        {rows.map((row) => (
          <ClaudeRow key={row.key} row={row} text={text} onChange={onChange} />
        ))}
      </Paper>
    </Stack>
  );
}

function CodexRow({ row }: { readonly row: EffectiveCodexSetting }) {
  return (
    <RowShell
      name={row.key}
      badge={<SourceBadge source={row.source} />}
      detail={
        <Text size="xs" c="dimmed">
          {row.value}
          {row.why === null ? '' : `. ${row.why}`}
        </Text>
      }
    />
  );
}

/** The config 10db passes to a Codex lane: the builder's feature switches and the keys 10db keeps. */
export function CodexEffectiveCard({
  switches,
  note,
}: {
  readonly note?: string;
  readonly switches: Readonly<Record<string, boolean>>;
}) {
  const rows = effectiveCodexSettings(switches);
  return (
    <Stack gap="xs">
      <SettingsCardHeading
        title="Codex Lanes Run With"
        {...(note === undefined ? {} : { note })}
        description="Each setting 10db passes, and who set it."
        help={CODEX_EFFECTIVE_HELP}
      />
      <Paper withBorder radius="md" aria-label="Codex Lanes Run With">
        {rows.map((row) => (
          <CodexRow key={row.key} row={row} />
        ))}
      </Paper>
    </Stack>
  );
}
