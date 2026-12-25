import { AGENT_UPDATE_SWITCH, AgentCopyState, ToolName, type AgentCopy } from '@10db/contracts';
import { Alert, Badge, Box, Button, Group, Stack, Switch, Text } from '@mantine/core';
import { useId } from 'react';
import { useFetchAgentAgain, useSetAgentUpdates, useSystemCheck } from '../../daemon/queries';
import { fromNow, useNow } from '../../shell/relative';
import { HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';
import { SectionHeading } from './section-heading';
import { useDraft } from './settings-drafts';

const TITLE = 'Harnesses';

/** Where the running copy stands, when it is not simply ready. */
function stateNote(agent: AgentCopy): string | null {
  switch (agent.state) {
    case AgentCopyState.Ready:
      return null;
    case AgentCopyState.Fetching:
      return 'Being downloaded; sessions that need it start once it is ready.';
    case AgentCopyState.Refused:
      return `${agent.problem ?? 'This copy failed its check.'} No session runs on it until Fetch It Again downloads a fresh one.`;
  }
}

/** What happens to a newer release: adopted by itself within the major, or brought by a reviewed 10db update. */
function releaseNote(agent: AgentCopy, autoUpdate: boolean): string | null {
  if (agent.newerRelease !== null)
    return autoUpdate
      ? `${agent.label} ${agent.newerRelease} is out; 10db checks it and uses it for new sessions.`
      : `${agent.label} ${agent.newerRelease} is out; turn on "${AGENT_UPDATE_SWITCH}" to use it.`;
  if (agent.newerMajor !== null)
    return `${agent.label} ${agent.newerMajor} is out; it comes with a reviewed 10db update.`;
  return null;
}

/** A release 10db tried and put aside, and why. */
function setAsideNote(agent: AgentCopy): string | null {
  if (agent.setAside === null) return null;
  return `${agent.label} ${agent.setAside.version} was set aside: ${agent.setAside.reason}. Sessions run on ${agent.running}.`;
}

/**
 * Where the copy stands against upstream. A release that is out wins; a row with a refused copy or a
 * set-aside release is never shown as up to date beside its note.
 */
function versionBadge(agent: AgentCopy): { readonly label: string; readonly color: string } {
  const latest = agent.newerRelease ?? agent.newerMajor;
  if (latest !== null) return { label: `Latest: ${latest}`, color: 'gray' };
  if (agent.state === AgentCopyState.Refused) return { label: 'Refused', color: 'red' };
  if (agent.setAside !== null)
    return { label: `Set Aside: ${agent.setAside.version}`, color: 'yellow' };
  return { label: 'Up to Date', color: 'teal' };
}

function VersionBadge({ label, color }: { readonly label: string; readonly color: string }) {
  return (
    <Badge
      variant="light"
      color={color}
      style={{ minWidth: 'max-content' }}
      styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}
    >
      {label}
    </Badge>
  );
}

/**
 * The Claude Code and Codex releases 10db runs: the switch that lets it adopt newer releases of the same
 * major by itself, then one row per agent with the running version, when it last updated, and Fetch It
 * Again on a copy that was refused or a release that was set aside.
 */
export function AgentCopiesSection() {
  const check = useSystemCheck().data;
  const setUpdates = useSetAgentUpdates();
  const fetchAgain = useFetchAgentAgain();
  const now = useNow();
  const titleId = useId();
  const updates = check?.agentUpdates;
  const enabled = useDraft({
    saved: updates?.enabled,
    save: (on: boolean) => setUpdates.mutateAsync(on),
  });
  const agents = check?.agents ?? [];
  if (!check || agents.length === 0) return null;
  const autoUpdate = updates?.enabled ?? false;
  const warningOf = (agent: AgentCopy): string | null => {
    switch (agent.tool) {
      case ToolName.Claude:
        return check.claudeCode.warning;
      case ToolName.Codex:
        return check.codex.warning;
    }
  };
  return (
    <Stack gap="xs" role="region" aria-labelledby={titleId}>
      <SectionHeading
        id={titleId}
        title={TITLE}
        line="The Claude Code and Codex releases 10db runs your sessions on."
        help={
          <HelpText>
            10db runs its own copy of each agent. With the switch on, a newer release of the same
            major is downloaded, checked against npm&apos;s checksum, run once and put through your
            account check, then used for new sessions; sessions already running finish on their
            copy. A release that fails a check, or whose first sessions keep crashing, is set aside
            and 10db goes back to the last good copy. A new major comes only with a reviewed 10db
            update.
          </HelpText>
        }
      />
      <SettingsCard>
        {updates === undefined ? null : (
          <SettingRow
            label={AGENT_UPDATE_SWITCH}
            description="Uses a newer release of the same major once it passes 10db's checks."
          >
            <Switch
              aria-label={AGENT_UPDATE_SWITCH}
              checked={enabled.value ?? false}
              onChange={(event) => {
                enabled.set(event.currentTarget.checked);
              }}
            />
          </SettingRow>
        )}
        {agents.map((agent) => {
          const updated =
            agent.lastUpdatedAt === null
              ? null
              : `Updated ${fromNow(agent.lastUpdatedAt, now)} from ${agent.pinned}, the release this 10db was reviewed on.`;
          const notes = [
            stateNote(agent),
            updated,
            setAsideNote(agent),
            releaseNote(agent, autoUpdate),
            warningOf(agent),
          ].filter((line) => line !== null);
          const canFetchAgain = agent.state === AgentCopyState.Refused || agent.setAside !== null;
          return (
            <Box key={agent.tool} px="md" py="sm">
              <Group justify="space-between" wrap="nowrap" gap="md">
                <Text size="sm" fw={500}>
                  {agent.label}
                </Text>
                <Group gap="sm" wrap="nowrap" align="center">
                  <Text size="sm" c="dimmed" lh={1}>
                    Running
                  </Text>
                  <Text size="sm" ff="monospace" lh={1}>
                    {agent.running}
                  </Text>
                  <VersionBadge {...versionBadge(agent)} />
                </Group>
              </Group>
              {notes.length === 0 ? null : (
                <Text size="xs" c="dimmed">
                  {notes.join(' ')}
                </Text>
              )}
              {canFetchAgain ? (
                <Button
                  mt="xs"
                  size="xs"
                  variant="default"
                  loading={fetchAgain.isPending && fetchAgain.variables === agent.tool}
                  onClick={() => {
                    fetchAgain.mutate(agent.tool);
                  }}
                >
                  Fetch It Again
                </Button>
              ) : null}
            </Box>
          );
        })}
      </SettingsCard>
      {fetchAgain.isError ? <Alert color="red">{fetchAgain.error.message}</Alert> : null}
    </Stack>
  );
}
