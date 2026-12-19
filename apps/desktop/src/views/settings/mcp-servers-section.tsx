import { Alert, Group, Skeleton, Stack, Switch, Text } from '@mantine/core';
import { IconBrandFigma, IconListDetails } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useProjects } from '../../daemon/queries';
import { useFigmaSignIns, useLinearSignIns } from '../../daemon/sign-in-queries';
import { useSetTrust, useTrust } from '../../daemon/trust-queries';
import { useFocusTarget } from './focus-target';
import { SettingRow, SettingsCard } from './setting-row';
import { FigmaProjectRow, LinearSignInRow } from './sign-ins/project-rows';
import { MCP_ROW } from './trust-rows';
import { TrustRowText } from './trust-row-text';
import { YourMcpServers } from './your-mcp-servers';

/** One service of the sign-in card: its mark and name, then a row per project. */
function ServiceBlock({
  name,
  focusName,
  mark,
  children,
}: {
  readonly name: string;
  readonly focusName: string;
  readonly mark: ReactNode;
  readonly children: ReactNode;
}) {
  const { ref } = useFocusTarget<HTMLDivElement>(focusName);
  return (
    <Stack ref={ref} gap={2} px="md" py="sm" role="group" aria-label={name}>
      <Group gap="sm" wrap="nowrap">
        {mark}
        <Text size="sm" fw={600}>
          {name}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}

/** Linear and Figma, per project: Connect signs the project's agent account in, once. */
function AgentSignIns() {
  const linear = useLinearSignIns();
  const figma = useFigmaSignIns();
  const projects = useProjects();
  const list = projects.data ?? [];
  if (list.length === 0) return null;
  if (linear.isPending || figma.isPending)
    return <Skeleton height={120} radius="md" role="status" aria-label="Loading sign-ins" />;
  return (
    <SettingsCard
      title="Sign In for Your Agents"
      description="Each project's agent account signs in once."
    >
      <ServiceBlock
        name="Linear"
        focusName="linear"
        mark={<IconListDetails size={18} stroke={1.5} aria-hidden />}
      >
        {linear.isError ? (
          <Alert color="red">{linear.error.message}</Alert>
        ) : (
          list.map((project) => (
            <LinearSignInRow
              key={project.id}
              project={project}
              row={linear.data.rows.find((r) => r.accountId === project.accountId)}
            />
          ))
        )}
      </ServiceBlock>
      <ServiceBlock
        name="Figma"
        focusName="figma"
        mark={<IconBrandFigma size={18} stroke={1.5} aria-hidden />}
      >
        {figma.isError ? (
          <Alert color="red">{figma.error.message}</Alert>
        ) : (
          list.map((project) => (
            <FigmaProjectRow
              key={project.id}
              project={project}
              row={figma.data.rows.find((r) => r.accountId === project.accountId)}
            />
          ))
        )}
      </ServiceBlock>
    </SettingsCard>
  );
}

/** Settings › MCP Servers: the master switch, the builder's own servers, and the agents' Linear and Figma sign-ins. */
export function McpServersSection() {
  const trust = useTrust();
  const set = useSetTrust();
  const switches = trust.data?.switches;
  if (trust.isError) return <Alert color="red">{trust.error.message}</Alert>;
  return (
    <Stack gap="xl">
      <SettingsCard>
        <SettingRow
          label={MCP_ROW.label}
          searchTerms={['Your MCP Servers']}
          description={
            <TrustRowText
              label={MCP_ROW.label}
              description={MCP_ROW.description}
              providers={MCP_ROW.providers}
              whileOn={switches?.[MCP_ROW.key] === true ? MCP_ROW.whileOn : null}
            />
          }
        >
          <Group justify="flex-end">
            <Switch
              aria-label={MCP_ROW.label}
              checked={switches?.[MCP_ROW.key] ?? false}
              disabled={switches === undefined}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                set.mutate((saved) => ({ ...saved, [MCP_ROW.key]: on }));
              }}
            />
          </Group>
        </SettingRow>
      </SettingsCard>
      <YourMcpServers />
      <AgentSignIns />
    </Stack>
  );
}
