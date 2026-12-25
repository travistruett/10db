import { AccountKind, type ProjectDto, type TrustSwitchKey } from '@10db/contracts';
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
import { TrustRowText } from './trust-row-text';
import { GRANTS_DESCRIPTION, GRANTS_EMPTY, grantDescription, TRUST_PAGE_ROWS } from './trust-rows';
import { ApprovedHooks } from './trust/approved-hooks';
import { KeptOffHooks } from './trust/kept-off-hooks';
import { previewItems } from './trust/preview-items';
import { ProductionSystems } from './trust/production-systems';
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

/** A project's Trust: each switch as the app has it, or on or off for this project alone. */
export function ProjectTrustSection({ project }: { readonly project: ProjectDto }) {
  const trust = useProjectTrust(project.id);
  const app = useTrust();
  const set = useSetProjectTrust(project.id);
  const accounts = useAccounts();
  const accountKind = accounts.data?.find((a) => a.id === project.accountId)?.kind;
  const onOpenRouter = accountKind === AccountKind.OpenRouter;
  const overrides = trust.data?.overrides;
  const skills = trust.data?.skills ?? [];
  const onSet = (field: ItemRecord, key: string, value: boolean | undefined) => {
    set.mutate((saved) => withItem(saved, field, key, value));
  };
  const items = previewItems(trust.data?.preview);
  const plugins = app.data?.plugins ?? [];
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
        {set.isError ? <Alert color="red">{set.error.message}</Alert> : null}
        <SettingsCard title="What Comes Along">
          {TRUST_PAGE_ROWS.map((row) => (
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
        <ApprovedHooks projectId={project.id} hooks={trust.data?.approvedHooks ?? []} />
        <KeptOffHooks projectId={project.id} hooks={trust.data?.keptOffHooks ?? []} />
        <ProductionSystems projectId={project.id} />
        <StandingApprovals projectId={project.id} />
        <AllowedInProject projectId={project.id} />
      </Stack>
    </>
  );
}
