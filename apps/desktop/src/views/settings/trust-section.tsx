import {
  JudgeKind,
  type AccountJudgeDto,
  type InstalledPluginDto,
  type TrustSwitches,
} from '@10db/contracts';
import { Alert, Button, Divider, Group, Paper, Stack, Switch, Text } from '@mantine/core';
import { Fragment, useId } from 'react';
import { useSetTrust, useTrust } from '../../daemon/trust-queries';
import { HelpHint, HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';
import { YourMcpServers } from './your-mcp-servers';
import {
  JUDGE_LABELS,
  JUDGE_LIST_NOTE,
  NATIVE_JUDGE_NOTE,
  TENDB_NOT_READY_LABEL,
  TRUST_ROWS,
} from './trust-rows';
import { usePageGuide } from '../../shell/page-guide';
import { SectionHeading } from './section-heading';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { TrustGuide, TRUST_GUIDE } from './trust-guide';

/** A row's one-line description, with the note on each agent behind an info button. */
export function TrustRowText({
  description,
  providers,
  whileOn,
  label,
}: {
  readonly description: string;
  readonly providers: string;
  /** Shown while the switch is on: what a provider still lacks. */
  readonly whileOn: string | null;
  /** The row's name, which names the info button. */
  readonly label: string;
}) {
  return (
    <Group gap={4} wrap="nowrap" component="span">
      <span>{description}</span>
      <HelpHint label={label}>
        <HelpText>{providers}</HelpText>
        {whileOn === null ? null : <HelpText>{whileOn}</HelpText>}
      </HelpHint>
    </Group>
  );
}

/** How 10db's sessions list the plugins' skills and the synced ones, and what Codex lacks. */
const SKILLS_BY_NAME_LINE =
  "10db's Claude sessions list plugin skills and skills synced from claude.ai by name only, so they cost a fraction of the tokens and stay usable; your own Claude Code lists them in full. Codex lists them in full: it has no name-only setting.";

/** A plugin's version, and that Claude Code has it off until the builder switches it here. */
function PluginText({
  plugin,
  switches,
}: {
  readonly plugin: InstalledPluginDto;
  readonly switches: TrustSwitches;
}) {
  const offInClaude = !plugin.enabledInClaude && switches.plugins[plugin.id] === undefined;
  return (
    <>
      <span>{plugin.version}</span>
      {offInClaude ? (
        <>
          <span> · </span>
          <span>Off in Claude Code</span>
        </>
      ) : null}
    </>
  );
}

/** The plugin switches without `id`'s, so it follows Claude Code again. */
function without(plugins: Readonly<Record<string, boolean>>, id: string): Record<string, boolean> {
  return Object.fromEntries(Object.entries(plugins).filter(([key]) => key !== id));
}

/** What a judge row adds under its model: the fallback a native judge has, or why the rules judge. */
function judgeNote(row: AccountJudgeDto): string | null {
  switch (row.judge) {
    case JudgeKind.Native:
      return null;
    case JudgeKind.Rules:
      return row.why;
    case JudgeKind.Tendb:
      return null;
  }
}

/** Who judges a new task's calls on each account, on the model it would run; read-only. */
function JudgeList({
  judges,
  tendbReady,
}: {
  readonly judges: readonly AccountJudgeDto[];
  readonly tendbReady: boolean;
}) {
  const headingId = useId();
  return (
    <Stack gap="xs" role="region" aria-labelledby={headingId}>
      <SectionHeading
        id={headingId}
        title="Judge"
        line="What decides a new task's routine calls on each account."
        help={
          <>
            <HelpText>{JUDGE_LIST_NOTE}</HelpText>
            <HelpText>{NATIVE_JUDGE_NOTE}</HelpText>
          </>
        }
      />
      <Paper withBorder radius="md" component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        {judges.map((row, i) => (
          <Fragment key={row.accountId}>
            {i > 0 ? <Divider component="li" aria-hidden /> : null}
            <JudgeRow row={row} tendbReady={tendbReady} />
          </Fragment>
        ))}
      </Paper>
    </Stack>
  );
}

function JudgeRow({
  row,
  tendbReady,
}: {
  readonly row: AccountJudgeDto;
  readonly tendbReady: boolean;
}) {
  const labelId = useId();
  const note = judgeNote(row);
  return (
    <Group
      component="li"
      aria-labelledby={labelId}
      justify="space-between"
      align="flex-start"
      wrap="nowrap"
      gap="md"
      px="md"
      py="sm"
    >
      <Stack gap={2} miw={0}>
        <Text size="sm" fw={500} id={labelId}>
          {row.label}
        </Text>
        <Text size="sm" c="dimmed">
          {row.model ?? 'No model offered'}
        </Text>
        {note === null ? null : (
          <Text size="xs" c="dimmed">
            {note}
          </Text>
        )}
      </Stack>
      <Text size="sm" ta="right" maw={280}>
        {row.judge === JudgeKind.Tendb && !tendbReady
          ? TENDB_NOT_READY_LABEL
          : JUDGE_LABELS[row.judge]}
      </Text>
    </Group>
  );
}

/** Settings › Trust: what comes along into every session, app-wide, and the builder's plugins. */
export function TrustSection() {
  const trust = useTrust();
  const set = useSetTrust();
  const switches = trust.data?.switches;
  const plugins = trust.data?.plugins ?? [];
  const guide = usePageGuide(TRUST_GUIDE);
  const header = (
    <>
      <SettingsPageHeader sectionKey={SettingsSectionKey.Trust} guide={guide.opener} />
      <TrustGuide guide={guide} project={null} />
    </>
  );
  if (trust.isError)
    return (
      <>
        {header}
        <Alert color="red">{trust.error.message}</Alert>
      </>
    );
  return (
    <>
      {header}
      <Stack gap="xl">
        <SettingsCard>
          {TRUST_ROWS.map((row) => (
            <SettingRow
              key={row.key}
              label={row.label}
              searchTerms="Web, Project Instructions, Your Instructions, Your Skills, Your Plugins, Your MCP Servers"
              description={
                <TrustRowText
                  label={row.label}
                  description={row.description}
                  providers={row.providers}
                  whileOn={switches?.[row.key] === true ? row.whileOn : null}
                />
              }
            >
              <Group justify="flex-end">
                <Switch
                  aria-label={row.label}
                  checked={switches?.[row.key] ?? false}
                  disabled={switches === undefined}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    set.mutate((saved) => ({ ...saved, [row.key]: on }));
                  }}
                />
              </Group>
            </SettingRow>
          ))}
        </SettingsCard>
        <SettingsCard
          title="Your Plugins"
          description="Each follows Claude Code until you switch it here."
        >
          <Text size="sm" c="dimmed" px="md" py="sm">
            {SKILLS_BY_NAME_LINE}
          </Text>
          {switches !== undefined && plugins.length === 0 ? (
            <Text size="sm" c="dimmed" px="md" py="sm">
              Claude Code lists no plugins installed or synced for you.
            </Text>
          ) : null}
          {switches === undefined
            ? null
            : plugins.map((plugin) => (
                <SettingRow
                  key={plugin.id}
                  label={plugin.id}
                  description={<PluginText plugin={plugin} switches={switches} />}
                >
                  <Group justify="flex-end" gap="xs" wrap="nowrap">
                    {switches.plugins[plugin.id] === undefined ? null : (
                      <Button
                        variant="subtle"
                        size="compact-xs"
                        aria-label={`Follow Claude Code: ${plugin.id}`}
                        disabled={!switches.yourPlugins}
                        onClick={() => {
                          set.mutate((saved) => ({
                            ...saved,
                            plugins: without(saved.plugins, plugin.id),
                          }));
                        }}
                      >
                        Follow Claude Code
                      </Button>
                    )}
                    <Switch
                      aria-label={plugin.id}
                      checked={plugin.on}
                      // With Your plugins off no plugin comes along, whatever its own switch says.
                      disabled={!switches.yourPlugins}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        set.mutate((saved) => ({
                          ...saved,
                          plugins: { ...saved.plugins, [plugin.id]: on },
                        }));
                      }}
                    />
                  </Group>
                </SettingRow>
              ))}
        </SettingsCard>
        <YourMcpServers />
        {trust.data === undefined ? null : (
          <JudgeList judges={trust.data.judges} tendbReady={trust.data.tendbReady} />
        )}
      </Stack>
    </>
  );
}
