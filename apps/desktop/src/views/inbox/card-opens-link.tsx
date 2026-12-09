import {
  CARD_OPENS,
  CardOpens,
  DEVELOPER_TOOLS_SETTINGS_URL,
  type InboxItemDto,
  type ProjectId,
} from '@10db/contracts';
import { Anchor, Group, Text } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { useSelectedProject } from '../../shell/selected-project';
import { useRemoteHost } from '../../hosts/remote-host';
import { ExternalLink } from '../board/pull-request-link';
import { isSettingsSectionKey } from '../settings/sections';

/** Where a card says its fix is made (`detail.opens`), or null when it names none or names a place the app lacks. */
export function cardOpens(item: InboxItemDto): CardOpens | null {
  // The detail is JSON read back from the daemon: a boundary, so parse it.
  const opens = CardOpens.safeParse(item.detail?.[CARD_OPENS]);
  if (!opens.success) return null;
  return opens.data.to === 'settings' && !isSettingsSectionKey(opens.data.section)
    ? null
    : opens.data;
}

/** Opens a project's Work It Out checklist on its Workbench start page. */
export function useOpenChecklist(): (projectId: ProjectId) => void {
  const navigate = useNavigate();
  const { select } = useSelectedProject();
  return (projectId) => {
    select(projectId);
    void navigate({ to: '/workbench', search: { workItOut: true } });
  };
}

function OnboardingLink({
  projectId,
  label,
}: {
  readonly projectId: ProjectId;
  readonly label: string;
}) {
  const open = useOpenChecklist();
  return (
    <Anchor
      component="button"
      type="button"
      size="sm"
      onClick={() => {
        open(projectId);
      }}
    >
      {label}
    </Anchor>
  );
}

/**
 * A link to the place a card's fix is made: a Settings section, a macOS System Settings pane, a Radar report, or a file or folder on the Mac
 * whose daemon raised the card. A window showing another Mac names the path or pane on it instead, since a `file://` link
 * or a System Settings address would open this Mac's.
 */
export function CardOpensLink({ opens }: { readonly opens: CardOpens }) {
  const host = useRemoteHost();
  if (opens.to === 'macos_settings' && host !== null)
    return (
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {`${opens.label}: in System Settings › Privacy & Security › Developer Tools on ${host.name}`}
      </Text>
    );
  if (opens.to === 'macos_settings')
    // A Group keeps the button the width of its label; the card's Stack would stretch it.
    return (
      <Group my="sm">
        <ExternalLink url={DEVELOPER_TOOLS_SETTINGS_URL} label={opens.label} asButton />
      </Group>
    );
  if (opens.to === 'path' && host !== null)
    return (
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {`${opens.label}: ${opens.path} on ${host.name}`}
      </Text>
    );
  if (opens.to === 'path')
    return (
      <Anchor size="sm" href={`file://${opens.path}`} title={opens.path}>
        {opens.label}
      </Anchor>
    );
  if (opens.to === 'onboarding')
    return <OnboardingLink projectId={opens.projectId} label={opens.label} />;
  if (opens.to === 'radar_report')
    return (
      <Anchor
        size="sm"
        renderRoot={(props) => (
          <Link {...props} to="/radar/runs/$runId" params={{ runId: opens.runId }} />
        )}
      >
        {opens.label}
      </Anchor>
    );
  return (
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link {...props} to="/settings/$section" params={{ section: opens.section }} />
      )}
    >
      {opens.label}
    </Anchor>
  );
}
