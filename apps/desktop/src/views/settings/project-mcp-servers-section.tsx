import { YourMcpServerState, type ProjectDto } from '@10db/contracts';
import { Alert, SegmentedControl, Stack } from '@mantine/core';
import { useAccounts } from '../../daemon/account-queries';
import { useProjectTrust, useSetProjectTrust, useTrust } from '../../daemon/trust-queries';
import { SettingRow, SettingsCard } from './setting-row';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { MCP_ROW } from './trust-rows';
import { TrustRowText } from './trust-row-text';
import { CONNECTORS_OFF_BY_REPO, trustFactsOf } from './trust/account-facts';
import { ItemSwitches } from './trust/item-switches';
import {
  boolOf,
  choiceOf,
  choices,
  isChoice,
  ItemRecord,
  withItem,
  withSwitch,
} from './trust/overrides';
import { previewItems } from './trust/preview-items';
import { RepoMcpServers } from './trust/repo-mcp-servers';
import { SwitchItems } from './trust/switch-items';

/** A project's MCP Servers: the master switch as All Projects has it or on or off here, then each server and connector. */
export function ProjectMcpServersSection({ project }: { readonly project: ProjectDto }) {
  const trust = useProjectTrust(project.id);
  const app = useTrust();
  const set = useSetProjectTrust(project.id);
  const accounts = useAccounts();
  const accountKind = accounts.data?.find((a) => a.id === project.accountId)?.kind;
  const { claudeAiConnectors: onClaudePlan, connectorsLine } = trustFactsOf(accountKind);
  const overrides = trust.data?.overrides;
  const connectors = trust.data?.connectors ?? [];
  const offInClaude = new Set(trust.data?.connectorsOffInClaude);
  const offByRepo = trust.data?.connectorsOffByRepo === true;
  const items = previewItems(trust.data?.preview);
  const mcpServers = (app.data?.mcpServers ?? []).filter(
    (server) => server.state === YourMcpServerState.Approved,
  );
  const onSet = (field: ItemRecord, key: string, value: boolean | undefined) => {
    set.mutate((saved) => withItem(saved, field, key, value));
  };
  const header = (
    <SettingsPageHeader sectionKey={SettingsSectionKey.ProjectMcpServers} project={project} />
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
      <Stack gap="lg">
        {set.isError ? <Alert color="red">{set.error.message}</Alert> : null}
        <SettingsCard>
          <SettingRow
            label={MCP_ROW.label}
            searchTerms={['Your MCP Servers']}
            description="MCP servers you have approved."
            below={
              <SwitchItems label={MCP_ROW.label} items={items.bySwitch.get(MCP_ROW.key) ?? []} />
            }
            help={
              <TrustRowText
                label={MCP_ROW.label}
                description={MCP_ROW.description}
                providers={MCP_ROW.providers}
                whileOn={
                  (overrides?.[MCP_ROW.key] ?? app.data?.switches[MCP_ROW.key]) === true
                    ? MCP_ROW.whileOn
                    : null
                }
              />
            }
          >
            <SegmentedControl
              aria-label={MCP_ROW.label}
              size="xs"
              fullWidth
              disabled={overrides === undefined}
              value={choiceOf(overrides?.[MCP_ROW.key])}
              data={choices(app.data?.switches[MCP_ROW.key])}
              onChange={(value) => {
                if (isChoice(value))
                  set.mutate((saved) => withSwitch(saved, MCP_ROW.key, boolOf(value)));
              }}
            />
          </SettingRow>
        </SettingsCard>
        {mcpServers.length === 0 ? null : (
          <ItemSwitches
            title="Servers"
            field={ItemRecord.McpServers}
            items={mcpServers.map((server) => ({ key: server.key, label: server.name }))}
            overrides={overrides}
            onSet={onSet}
          />
        )}
        <ItemSwitches
          title="Your claude.ai Connectors"
          description={offByRepo ? CONNECTORS_OFF_BY_REPO : connectorsLine}
          field={ItemRecord.Connectors}
          items={connectors.map((name) => ({
            key: name,
            label: name,
            ...(offInClaude.has(name) ? { line: 'Off in Claude Code.', on: false } : {}),
          }))}
          overrides={overrides}
          disabled={!onClaudePlan || offByRepo}
          onSet={onSet}
        />
        <RepoMcpServers projectId={project.id} />
      </Stack>
    </>
  );
}
