import { CARD_OPENS, CardOpens, type InboxItemDto } from '@10db/contracts';
import { Anchor, Button, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useRemoteHost } from '../../hosts/remote-host';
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

/**
 * A link to the place a card's fix is made: a Settings section, a Radar report, or a file or folder on the Mac
 * whose daemon raised the card. A window showing another Mac names the path on it instead, since a `file://` link would
 * open this Mac's.
 */
export function CardOpensLink({ opens }: { readonly opens: CardOpens }) {
  const host = useRemoteHost();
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
  // A report is what its card is for, so reading it is the card's button, with what it holds beside it.
  if (opens.to === 'radar_report')
    return (
      <Group gap="sm">
        <Button
          size="xs"
          variant="light"
          renderRoot={(props) => (
            <Link {...props} to="/radar/runs/$runId" params={{ runId: opens.runId }} />
          )}
        >
          {opens.label}
        </Button>
        {opens.counts === undefined ? null : (
          <Text size="sm" c="dimmed">
            {opens.counts}
          </Text>
        )}
      </Group>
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
