import {
  AgentServerState,
  AgentSkillLinkState,
  AgentSkillNotInstallable,
  AgentSkillTool,
  BUILDER_MCP_SERVER,
  RULES_FILE,
  type AgentServer,
  type AgentSkillStatus,
} from '@10db/contracts';
import { Alert, Box, Group, Stack, Switch, Text } from '@mantine/core';
import { IconAdjustments, IconBulb, IconListCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useAgentSkill, useSetAgentSkill } from '../../daemon/queries';
import { HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';
import { StateBadge } from './table-cells';

const LABEL = 'Agents in any repo can use 10db';
const DESCRIPTION =
  "Adds 10db's tools, its 10db-task skill and your rules for every project to Claude Code and Codex.";
const HELP = `10db adds its MCP server, ${BUILDER_MCP_SERVER}, to Claude Code's and Codex's own settings and links its 10db-task skill, kept in ~/.10db/skills. It keeps your All Projects principles in ~/${RULES_FILE}, which Claude Code loads in every session and Codex is told to read. Turning this off takes all of them out. It leaves anything of yours alone.`;

type Rules = NonNullable<AgentSkillStatus['rules']>;
/** A link of 10db's: the skill's folder, or the rules file. */
type Link = Omit<AgentSkillStatus['links'][number], 'tool'> & { readonly to: 'Folder' | 'File' };

const TOOL_NAME: Readonly<Record<AgentSkillTool, string>> = {
  [AgentSkillTool.ClaudeCode]: 'Claude Code',
  [AgentSkillTool.Codex]: 'Codex',
};

function notInstallableLine(reason: AgentSkillNotInstallable): string {
  switch (reason) {
    case AgentSkillNotInstallable.OtherDataDir:
      return 'This 10db uses another data folder, so it installs nothing';
    case AgentSkillNotInstallable.FromSource:
      return 'This 10db runs from source, so it installs nothing';
  }
}

/** A link's state as a badge: its words and its color. */
function linkBadge(link: Link): { readonly label: string; readonly color: string } {
  switch (link.state) {
    case AgentSkillLinkState.Linked:
      return { label: 'Linked', color: 'teal' };
    case AgentSkillLinkState.Missing:
      return { label: 'Not Linked', color: 'gray' };
    case AgentSkillLinkState.PointsElsewhere:
      return { label: 'Points Elsewhere', color: 'yellow' };
    case AgentSkillLinkState.InTheWay:
      return { label: `${link.to} in the Way`, color: 'yellow' };
  }
}

/** Why a link was left alone, when it was. */
function leftAloneNote(link: Link): string | null {
  switch (link.state) {
    case AgentSkillLinkState.PointsElsewhere:
      return `Points at ${link.target ?? 'somewhere else'}; left as it is.`;
    case AgentSkillLinkState.InTheWay:
      return `A ${link.to.toLowerCase()} of yours is there; left as it is.`;
    case AgentSkillLinkState.Linked:
    case AgentSkillLinkState.Missing:
      return null;
  }
}

/** Where a link's folder really leads, when it is a symlink; only a Linked link is said to be 10db's. */
function parentNote(link: Link): string | null {
  if (link.parentLink === null) return null;
  const folder = link.path.slice(0, link.path.lastIndexOf('/'));
  return link.state === AgentSkillLinkState.Linked
    ? `10db wrote this link through ${folder}, a link to ${link.parentLink}.`
    : `${folder} is a link to ${link.parentLink}.`;
}

/** The note under a link: why it was left alone, then where the folder it sits in really leads. */
function linkNote(link: Link): string | null {
  const parts = [leftAloneNote(link), parentNote(link)].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' ');
}

function installBadge(status: AgentSkillStatus): {
  readonly label: string;
  readonly color: string;
} {
  if (status.installedVersion === null) return { label: 'Not Installed', color: 'gray' };
  return status.installedVersion === status.version
    ? { label: 'Current', color: 'teal' }
    : { label: 'Out of Date', color: 'yellow' };
}

/** The rules' link, or that there is no rule to link yet. */
function RulesRow({ rules, enabled }: { readonly rules: Rules; readonly enabled: boolean }) {
  const link: Link = { ...rules, to: 'File' };
  const none = enabled && !rules.written;
  return (
    <StatusRow
      name="Your Rules for Every Project"
      detail={rules.path}
      badge={
        <StateBadge {...(none ? { label: 'No Rules Yet', color: 'gray' } : linkBadge(link))} />
      }
      note={
        none
          ? 'Write one in Knowledge, under All Projects, and your own sessions get it.'
          : linkNote(link)
      }
    />
  );
}

/** What 10db did about its MCP server in one tool, as a badge. */
function serverBadge(state: AgentServerState): { readonly label: string; readonly color: string } {
  switch (state) {
    case AgentServerState.Checking:
      return { label: 'Checking', color: 'gray' };
    case AgentServerState.Added:
      return { label: 'Added', color: 'teal' };
    case AgentServerState.NotAdded:
      return { label: 'Not Added', color: 'gray' };
    case AgentServerState.LeftAsIs:
      return { label: 'Left As Is', color: 'gray' };
    case AgentServerState.NotInstalled:
      return { label: 'Not Installed', color: 'gray' };
    case AgentServerState.Failed:
      return { label: 'Failed', color: 'red' };
  }
}

/** Why a tool has no server of 10db's, when it isn't plain from the badge. */
function serverNote({ state, reason }: AgentServer): string | null {
  switch (state) {
    case AgentServerState.LeftAsIs:
      return `An entry named ${BUILDER_MCP_SERVER} is already there, with settings that aren't 10db's; left as it is.`;
    case AgentServerState.Failed:
      return `${reason ?? 'It could not be changed'}. 10db tries again the next time it opens.`;
    case AgentServerState.Checking:
    case AgentServerState.Added:
    case AgentServerState.NotAdded:
    case AgentServerState.NotInstalled:
      return null;
  }
}

/** What an agent can ask of 10db once the skill is linked, in the words a builder would type. */
const USES: readonly { readonly icon: typeof IconListCheck; readonly text: string }[] = [
  { icon: IconListCheck, text: 'File, edit and start tasks: "put this on the 10db board"' },
  { icon: IconBulb, text: 'Record and read Knowledge: the principles and decisions to keep' },
  { icon: IconAdjustments, text: "Check a project's settings, areas and hazards" },
];

/** One status line: what it is on the left, its badge on the right, an optional dimmed line under. */
function StatusRow({
  name,
  detail,
  badge,
  note,
}: {
  readonly name: string;
  readonly detail?: string;
  readonly badge: ReactNode;
  readonly note?: string | null;
}) {
  return (
    <Box px="md" py="sm">
      <Group justify="space-between" wrap="nowrap" gap="md">
        <Stack gap={0} miw={0}>
          <Text size="sm" fw={500}>
            {name}
          </Text>
          {detail === undefined ? null : (
            <Text size="xs" c="dimmed" ff="monospace" truncate>
              {detail}
            </Text>
          )}
        </Stack>
        {badge}
      </Group>
      {note ? (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      ) : null}
    </Box>
  );
}

/** Settings › Agent Skill: the switch, what it lets an agent do in its help, where the skill is linked and which tools have 10db's server. */
export function AgentSkillSection() {
  const query = useAgentSkill();
  const set = useSetAgentSkill();
  const status = query.data;
  const installable = status?.installable === true;
  return (
    <Stack gap="xl">
      <SettingsCard>
        <SettingRow
          label={LABEL}
          description={DESCRIPTION}
          help={
            <>
              <HelpText>With it, a session can:</HelpText>
              {USES.map(({ icon: Icon, text }) => (
                <Group key={text} gap="xs" wrap="nowrap">
                  <Icon size={14} stroke={1.5} aria-hidden style={{ flex: 'none' }} />
                  <HelpText>{text}</HelpText>
                </Group>
              ))}
              <HelpText>{HELP}</HelpText>
            </>
          }
        >
          <Group justify="flex-end">
            <Switch
              aria-label={LABEL}
              checked={status?.enabled ?? false}
              disabled={!installable}
              onChange={(e) => {
                set.mutate(e.currentTarget.checked);
              }}
            />
          </Group>
        </SettingRow>
      </SettingsCard>
      {set.isError ? <Alert color="red">{set.error.message}</Alert> : null}
      {status ? (
        <SettingsCard title="Status">
          {status.installable === true ? (
            <StatusRow name="Skill" badge={<StateBadge {...installBadge(status)} />} />
          ) : (
            <StatusRow
              name="Skill"
              badge={<StateBadge label="Not Installed" color="gray" />}
              note={notInstallableLine(status.installable.reason)}
            />
          )}
          {status.installable === true
            ? status.links.map(({ tool, ...at }) => {
                const link: Link = { ...at, to: 'Folder' };
                return (
                  <StatusRow
                    key={tool}
                    name={TOOL_NAME[tool]}
                    detail={link.path}
                    badge={<StateBadge {...linkBadge(link)} />}
                    note={linkNote(link)}
                  />
                );
              })
            : null}
          {status.rules === null ? null : (
            <RulesRow rules={status.rules} enabled={status.enabled} />
          )}
          {status.error ? (
            <Text size="xs" c="red" px="md" py="sm">
              {status.error}
            </Text>
          ) : null}
        </SettingsCard>
      ) : null}
      {status && status.servers.length > 0 ? (
        <SettingsCard title="Tools">
          {status.servers.map((server) => (
            <StatusRow
              key={server.tool}
              name={TOOL_NAME[server.tool]}
              badge={<StateBadge {...serverBadge(server.state)} />}
              note={serverNote(server)}
            />
          ))}
        </SettingsCard>
      ) : null}
    </Stack>
  );
}
