import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { AgentCopyState, type AgentCopy } from '@10db/contracts';
import { useFetchAgentAgain, useRecheckSystem } from '../../daemon/queries';
import { SettingsSectionKey } from '../settings/sections';
import { SystemCardKind, type SystemCard } from './system-cards';
import { CardSurface } from './card-surface';

/** A refused copy stops its sessions; a set-aside release only leaves new sessions on the last good copy. */
function refusedCopyText(agent: AgentCopy): { readonly title: string; readonly body: string } {
  if (agent.state === AgentCopyState.Refused)
    return {
      title: `${agent.label} ${agent.running} can't be used`,
      body: `${agent.problem ?? 'Its copy failed the check.'} No session runs on it. Fetch It Again removes this copy and downloads a fresh one, checked against the same recorded checksum.`,
    };
  const version = agent.setAside?.version ?? agent.running;
  const reason = agent.setAside?.reason ?? 'it failed a check';
  return {
    title: `${agent.label} ${version} was set aside`,
    body: `10db set it aside: ${reason}. Sessions run on ${agent.label} ${agent.running}, the last good copy. Fetch It Again downloads ${version} and checks it once more.`,
  };
}

/** What a 10db card says: what is wrong, and what the builder does about it. */
export function cardText(card: SystemCard): { readonly title: string; readonly body: string } {
  switch (card.kind) {
    case SystemCardKind.MissingTool:
      return {
        title: `${card.tool} was not found where 10db looks for it`,
        body: '10db runs it only from /opt/homebrew/bin, /usr/local/bin or /usr/bin, never from your PATH, where a lane could put one. Install it there, then restart 10db. Sessions can’t start until it is found.',
      };
    case SystemCardKind.RefusedCopy:
      return refusedCopyText(card.agent);
    case SystemCardKind.LoginShell:
      if (card.needsRestart)
        return { title: "Restart 10db to use your login shell's sign-in", body: card.warning };
      return {
        title: "10db couldn't read your login shell's environment",
        body: `${card.warning}. New sessions may miss tools and settings your terminal has. If a new terminal window opens slowly or with an error, fix what it names in your shell's startup files, then try again here.`,
      };
    case SystemCardKind.BenchmarkKey:
      return {
        title: card.message,
        body: 'Replace the key in Settings › Integrations. The next sync reads it. Routing uses the last good scores until a sync succeeds.',
      };
    case SystemCardKind.SlackRefused:
      return {
        title: `Slack refused 10db's token for ${card.teamName}`,
        body: 'Reconnect it in Settings › Integrations. Questions already sent there stay in your Open tab until it works again, so you can answer them yourself.',
      };
  }
}

/** The Integrations card a connection card is fixed on, or null when the card has no such place. */
function integrationsFocus(card: SystemCard): string | null {
  switch (card.kind) {
    case SystemCardKind.BenchmarkKey:
      return 'artificial-analysis';
    case SystemCardKind.SlackRefused:
      return 'slack';
    case SystemCardKind.MissingTool:
    case SystemCardKind.RefusedCopy:
    case SystemCardKind.LoginShell:
      return null;
  }
}

/**
 * One of 10db's own cards: what stops or degrades work until the builder fixes it. They come from the system
 * check and leave once it no longer finds them, so nothing answers or resolves them.
 */
export function SystemCardView({
  card,
  framed = true,
}: {
  readonly card: SystemCard;
  /** Whether the card draws its own border; false in the Inbox's content area, which frames it. */
  readonly framed?: boolean;
}) {
  const fetchAgain = useFetchAgentAgain();
  const recheck = useRecheckSystem();
  const { title, body } = cardText(card);
  let action: ReactNode = null;
  if (card.kind === SystemCardKind.RefusedCopy)
    action = (
      <Button
        size="xs"
        variant="default"
        loading={fetchAgain.isPending}
        onClick={() => {
          fetchAgain.mutate(card.agent.tool);
        }}
      >
        Fetch It Again
      </Button>
    );
  if (card.kind === SystemCardKind.LoginShell && !card.needsRestart)
    action = (
      <Button
        size="xs"
        variant="default"
        loading={recheck.isPending}
        onClick={() => {
          recheck.mutate();
        }}
      >
        Try Again
      </Button>
    );
  const integrations = integrationsFocus(card);
  if (integrations)
    action = (
      <Button
        size="xs"
        variant="default"
        renderRoot={(props) => (
          <Link
            {...props}
            to="/settings/$section"
            params={{ section: SettingsSectionKey.Integrations }}
            search={{ focus: integrations }}
          />
        )}
      >
        Open Integrations
      </Button>
    );
  return (
    <CardSurface framed={framed}>
      <Stack gap="sm" align="flex-start">
        <Group gap="sm" wrap="nowrap">
          {/* Every card waits on the builder: yellow, as a lane's cards are. */}
          <Badge size="sm" variant="light" color="yellow" style={{ flexShrink: 0 }}>
            10db
          </Badge>
          <Text fw={600} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {title}
          </Text>
        </Group>
        <Text size="sm">{body}</Text>
        {action}
      </Stack>
    </CardSurface>
  );
}
