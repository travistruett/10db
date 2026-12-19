import { Navigate, useSearch } from '@tanstack/react-router';
import { Stack } from '@mantine/core';
import { AaCard } from './sign-ins/aa-card';
import { GithubCard } from './sign-ins/github-card';
import { LinearCard } from './sign-ins/linear-card';
import { SlackCard } from './sign-ins/slack-card';
import { settingsSearch } from './focus-target';
import { SettingsSectionKey } from './sections';

/**
 * Settings › Integrations: one card per outside service 10db itself connects to. A service is signed in once for
 * every project; Slack and Linear then list the projects, each with its own switch. Model access is in
 * Accounts, and the servers an agent signs in to are on MCP Servers; an old link to Figma lands there.
 */
export function IntegrationsSection() {
  const focus = settingsSearch(useSearch({ strict: false })).focus;
  if (focus === 'figma')
    return (
      <Navigate
        to="/settings/$section"
        params={{ section: SettingsSectionKey.McpServers }}
        search={{ focus }}
        replace
      />
    );
  return (
    <Stack gap="sm">
      <GithubCard />
      <SlackCard />
      <LinearCard />
      <AaCard />
    </Stack>
  );
}
