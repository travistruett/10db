import {
  AccountKind,
  TrustOverrides,
  type AccountDto,
  type ProjectDto,
  YourMcpServerState,
  type TrustSwitchKey,
} from '@10db/contracts';
import { Alert, Button, SegmentedControl, Stack, Text } from '@mantine/core';
import { useId } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import {
  useProjectTrust,
  useRemoveTrustGrant,
  useSetProjectTrust,
  useTrust,
  useTrustGrants,
} from '../../daemon/trust-queries';
import { HelpHint } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';
import { StandingApprovals } from './standing-approvals';
import { TrustRowText } from './trust-section';
import { GRANTS_DESCRIPTION, GRANTS_EMPTY, grantDescription, TRUST_ROWS } from './trust-rows';
import { ApprovedHooks } from './trust/approved-hooks';
import { KeptOffHooks } from './trust/kept-off-hooks';
import { previewItems } from './trust/preview-items';
import { ProductionSystems } from './trust/production-systems';
import { RepoMcpServers } from './trust/repo-mcp-servers';
import { OtherAndExpected, SwitchItems } from './trust/switch-items';
import { usePageGuide } from '../../shell/page-guide';
import { SectionHeading } from './section-heading';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { TrustGuide, TRUST_GUIDE } from './trust-guide';

/** The one line under each switch; the full account sits behind its info button. */
const SHORT: Readonly<Record<TrustSwitchKey, string>> = {
  web: 'Lets sessions search and fetch the web.',
  projectInstructions: 'AGENTS.md, CLAUDE.md and rules.',
  yourInstructions: 'Your ~/.claude/CLAUDE.md.',
  yourSkills: 'Skills from your home folder.',
  yourPlugins: 'Plugins installed in Claude Code.',
  yourMcpServers: 'MCP servers you have approved.',
  projectSkills: "The project's skills, commands and agents.",
};

const Choice = { App: 'app', On: 'on', Off: 'off' } as const;
type Choice = (typeof Choice)[keyof typeof Choice];

/** Default follows All Projects › Trust and says what that is now, when it is known. */
function choices(appValue: boolean | undefined) {
  return [
    {
      value: Choice.App,
      label: appValue === undefined ? 'Default' : `Default · ${appValue ? 'On' : 'Off'}`,
    },
    { value: Choice.On, label: 'On' },
    { value: Choice.Off, label: 'Off' },
  ];
}

function isChoice(value: string): value is Choice {
  return value === Choice.App || value === Choice.On || value === Choice.Off;
}

function choiceOf(value: boolean | undefined): Choice {
  if (value === undefined) return Choice.App;
  return value ? Choice.On : Choice.Off;
}

/** `record` with `key` set to `value`, or without it when `value` is undefined (Default). */
function setOrClear<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T | undefined,
): Record<string, T> {
  const rest = Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** The overrides with one switch set, or removed for As app; parsed, so only known keys go. */
function withSwitch(
  overrides: TrustOverrides,
  key: TrustSwitchKey,
  value: boolean | undefined,
): TrustOverrides {
  const { plugins, ...switches } = overrides;
  return TrustOverrides.parse({
    ...setOrClear(switches, key, value),
    ...(plugins === undefined ? {} : { plugins }),
  });
}

/** The per-item records of the overrides: one plugin, MCP server, skill or connector each. */
const ItemRecord = {
  Plugins: 'plugins',
  McpServers: 'mcpServers',
  Skills: 'skills',
  Connectors: 'connectors',
} as const;
type ItemRecord = (typeof ItemRecord)[keyof typeof ItemRecord];

/** The overrides with one item set, or removed for Default; no record key once none is left in it. */
function withItem(
  overrides: TrustOverrides,
  field: ItemRecord,
  key: string,
  value: boolean | undefined,
): TrustOverrides {
  const { [field]: record, ...rest } = overrides;
  const next = setOrClear(record ?? {}, key, value);
  return TrustOverrides.parse(Object.keys(next).length === 0 ? rest : { ...rest, [field]: next });
}

/** How one item is switched in this project's overrides; undefined is Default. */
function itemValue(
  overrides: TrustOverrides | undefined,
  field: ItemRecord,
  key: string,
): boolean | undefined {
  const record: Readonly<Record<string, boolean>> | undefined = overrides?.[field];
  return record?.[key];
}

/** Who has connectors, and when the list shows. */
const CONNECTORS_LINE =
  'Only Claude plan accounts have claude.ai connectors. The list shows once a Claude plan session has read it.';

/** How any account reaches a service whose connector it can't have. */
const CONNECTORS_INSTEAD = "Use the service's MCP server instead (All Projects › Trust).";

/** Why a repo's own setting leaves the switches with nothing to do. */
const CONNECTORS_OFF_BY_REPO =
  'Off in this project: its .claude/settings.json sets disableClaudeAiConnectors, so sessions here take no claude.ai connectors. Linear updates still use your Linear connector.';

/** One card of Default/On/Off switches, one row per item of the builder's, all on unless turned off. */
function ItemSwitches({
  title,
  description,
  field,
  items,
  overrides,
  disabled,
  onSet,
}: {
  readonly title: string;
  readonly description?: string;
  readonly field: ItemRecord;
  readonly items: readonly {
    readonly key: string;
    readonly label: string;
    readonly line?: string;
    readonly on?: boolean;
  }[];
  readonly overrides: TrustOverrides | undefined;
  readonly disabled?: boolean;
  readonly onSet: (field: ItemRecord, key: string, value: boolean | undefined) => void;
}) {
  return (
    <SettingsCard title={title} {...(description === undefined ? {} : { description })}>
      {items.map((item) => (
        <SettingRow
          key={item.key}
          label={item.label}
          {...(item.line === undefined ? {} : { description: item.line })}
        >
          <SegmentedControl
            aria-label={item.label}
            size="xs"
            fullWidth
            disabled={overrides === undefined || disabled === true}
            value={choiceOf(itemValue(overrides, field, item.key))}
            data={choices(item.on)}
            onChange={(value) => {
              if (isChoice(value)) onSet(field, item.key, boolOf(value));
            }}
          />
        </SettingRow>
      ))}
    </SettingsCard>
  );
}

function boolOf(choice: Choice): boolean | undefined {
  if (choice === Choice.App) return undefined;
  return choice === Choice.On;
}

/** What the builder allowed in this project from now on, each line with its limit, its date and Remove. */
function AllowedInProject({ projectId }: { readonly projectId: ProjectDto['id'] }) {
  const grants = useTrustGrants(projectId);
  const remove = useRemoveTrustGrant(projectId);
  const headingId = useId();
  const listed = grants.data ?? [];
  return (
    <Stack gap="xs" role="region" aria-labelledby={headingId}>
      <SectionHeading
        id={headingId}
        title="Allowed in This Project"
        line="Lines you allowed from now on."
        help={GRANTS_DESCRIPTION}
      />
      {grants.isError ? <Alert color="red">{grants.error.message}</Alert> : null}
      {remove.isError ? <Alert color="red">{remove.error.message}</Alert> : null}
      {grants.data !== undefined && listed.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing yet.
          <HelpHint label="Allowing a call">{GRANTS_EMPTY}</HelpHint>
        </Text>
      ) : (
        <SettingsCard>
          {listed.map((grant) => (
            <SettingRow
              key={grant.id}
              label={grant.target}
              description={grantDescription(grant, new Date(grant.createdAt).toLocaleDateString())}
            >
              <Button
                variant="default"
                size="compact-sm"
                aria-label={`Remove ${grant.target}`}
                loading={remove.isPending && remove.variables === grant.id}
                onClick={() => {
                  remove.mutate(grant.id);
                }}
              >
                Remove
              </Button>
            </SettingRow>
          ))}
        </SettingsCard>
      )}
    </Stack>
  );
}

/** What Codex's search does through OpenRouter, which the spike found live and absent from the transcript. */
const OPENROUTER_WEB = "On OpenRouter, web search is live and doesn't show in the transcript.";

/** What the project's account kind changes in this section. Unknown while the accounts load. */
function trustFactsOf(kind: AccountDto['kind'] | undefined): {
  /** Its web search is live and absent from the transcript. */
  readonly webSearchUnlogged: boolean;
  /** Its sessions can use the builder's claude.ai connectors. */
  readonly claudeAiConnectors: boolean;
  /** The connectors card's line: when the list shows, or why the account has none. */
  readonly connectorsLine: string;
} {
  const none = (why: string) => ({
    webSearchUnlogged: false,
    claudeAiConnectors: false,
    connectorsLine: `${why} ${CONNECTORS_INSTEAD}`,
  });
  const unknown = {
    webSearchUnlogged: false,
    claudeAiConnectors: false,
    connectorsLine: CONNECTORS_LINE,
  };
  if (kind === undefined) return unknown;
  switch (kind) {
    case AccountKind.ClaudeSubscription:
      return { ...unknown, claudeAiConnectors: true };
    case AccountKind.AnthropicApiKey:
      return none(
        'None on an Anthropic API key: claude.ai connectors belong to a claude.ai login, and a key has none.',
      );
    case AccountKind.Bedrock:
      return none(
        'None on Bedrock: Claude Code offers claude.ai connectors only with a claude.ai login, never through another provider.',
      );
    case AccountKind.CodexSignin:
      return none(
        'None on Codex: claude.ai connectors belong to a Claude plan, and 10db keeps your ChatGPT apps off until it knows its judge sees every call they make.',
      );
    case AccountKind.OpenRouter:
      return {
        ...none(
          'None on OpenRouter: claude.ai connectors and ChatGPT apps come with those logins, and this is an API key.',
        ),
        webSearchUnlogged: true,
      };
  }
}

/** A project's Trust: each switch as the app has it, or on or off for this project alone. */
export function ProjectTrustSection({ project }: { readonly project: ProjectDto }) {
  const trust = useProjectTrust(project.id);
  const app = useTrust();
  const set = useSetProjectTrust(project.id);
  const accounts = useAccounts();
  const accountKind = accounts.data?.find((a) => a.id === project.accountId)?.kind;
  const {
    webSearchUnlogged: onOpenRouter,
    claudeAiConnectors: onClaudePlan,
    connectorsLine,
  } = trustFactsOf(accountKind);
  const overrides = trust.data?.overrides;
  const skills = trust.data?.skills ?? [];
  const connectors = trust.data?.connectors ?? [];
  const offInClaude = new Set(trust.data?.connectorsOffInClaude);
  const offByRepo = trust.data?.connectorsOffByRepo === true;
  const onSet = (field: ItemRecord, key: string, value: boolean | undefined) => {
    set.mutate((saved) => withItem(saved, field, key, value));
  };
  const items = previewItems(trust.data?.preview);
  const plugins = app.data?.plugins ?? [];
  const mcpServers = (app.data?.mcpServers ?? []).filter(
    (server) => server.state === YourMcpServerState.Approved,
  );
  const guide = usePageGuide(TRUST_GUIDE);
  const header = (
    <>
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.ProjectTrust}
        project={project}
        guide={guide.opener}
      />
      <TrustGuide guide={guide} project={project.name} />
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
      <Stack gap="lg">
        <SettingsCard title="What Comes Along">
          {TRUST_ROWS.map((row) => (
            <SettingRow
              key={row.key}
              label={row.label}
              description={SHORT[row.key]}
              below={<SwitchItems label={row.label} items={items.bySwitch.get(row.key) ?? []} />}
              help={
                <TrustRowText
                  label={row.label}
                  description={
                    row.key === 'web' && onOpenRouter
                      ? `${row.description} ${OPENROUTER_WEB}`
                      : row.description
                  }
                  providers={row.providers}
                  whileOn={
                    (overrides?.[row.key] ?? app.data?.switches[row.key]) === true
                      ? row.whileOn
                      : null
                  }
                />
              }
            >
              <SegmentedControl
                aria-label={row.label}
                size="xs"
                fullWidth
                disabled={overrides === undefined}
                value={choiceOf(overrides?.[row.key])}
                data={choices(app.data?.switches[row.key])}
                onChange={(value) => {
                  if (isChoice(value))
                    set.mutate((saved) => withSwitch(saved, row.key, boolOf(value)));
                }}
              />
            </SettingRow>
          ))}
        </SettingsCard>
        <OtherAndExpected other={items.other} expected={items.expected} />
        {skills.length === 0 ? null : (
          <ItemSwitches
            title="Your Skills"
            field={ItemRecord.Skills}
            items={skills.map((name) => ({ key: name, label: name }))}
            overrides={overrides}
            onSet={onSet}
          />
        )}
        {plugins.length === 0 ? null : (
          <ItemSwitches
            title="Your Plugins"
            field={ItemRecord.Plugins}
            items={plugins.map((plugin) => ({
              key: plugin.id,
              label: plugin.id,
              line: plugin.version,
              on: plugin.on,
            }))}
            overrides={overrides}
            onSet={onSet}
          />
        )}
        {mcpServers.length === 0 ? null : (
          <ItemSwitches
            title="Your MCP Servers"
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
        <ApprovedHooks projectId={project.id} hooks={trust.data?.approvedHooks ?? []} />
        <KeptOffHooks projectId={project.id} hooks={trust.data?.keptOffHooks ?? []} />
        <ProductionSystems projectId={project.id} />
        <StandingApprovals projectId={project.id} />
        <AllowedInProject projectId={project.id} />
      </Stack>
    </>
  );
}
