import { ActionIcon, Alert, Button, Group, Menu, Stack, Text } from '@mantine/core';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconExternalLink,
  IconLink,
  IconPointer,
  IconUsers,
} from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useRemoteHost } from '../../hosts/remote-host';
import { SettingsSectionKey } from '../settings/sections';
import { MenuAction } from './menu-action';
import { ShareForReview } from './share-for-review';
import {
  OpenFailure,
  type OpenPageControl,
  type OpenPageRefusal as OpenPageRefusalInfo,
} from './open-page';

const MARK_UP = 'Mark Up Page';

/**
 * The page's open control, one split button everywhere (Pick on Page spec §2): Mark Up Page where the
 * desktop app has a Preview, else Open in Browser, which reads Copy Link once the page has been opened
 * in this pass. Its menu leads with the two ways to get changes said, Mark Up Page and Share for Review,
 * then under a divider the two ways only to look, Open in Browser and Copy Link, each with an icon and a
 * line saying what it does. Mark Up Page is filled while it is the page's next step (`markUpLeads`); the ways
 * only to look never are. Mark Up Page is off where there is no Preview, its line saying why. A
 * refusal is said by `OpenPageRefusal`. A window showing another Mac has no open control: the page's app
 * runs on that Mac, so a line says to open it there, beside Share for Review, which makes the link on the
 * Mac the window is showing.
 */
export function OpenPageButton({
  control,
  markUpLeads,
}: {
  readonly control: OpenPageControl;
  readonly markUpLeads: boolean;
}) {
  const { preview, previewOff, share, sharing, setSharing } = control;
  const host = useRemoteHost();
  // ⌘L in a window showing another Mac always asks which reviewer and snapshot to share.
  const shareDialog = sharing ? (
    <ShareForReview
      target={share}
      onClose={() => {
        setSharing(false);
      }}
    />
  ) : null;
  const startSharing = () => {
    setSharing(true);
  };
  if (host !== null)
    return (
      <Group gap="xs" wrap="nowrap">
        <Text size="sm" c="dimmed">
          {`This page runs on ${host.name}. Open it there.`}
        </Text>
        <Button variant="default" size="xs" onClick={startSharing}>
          Share for Review
        </Button>
        {shareDialog}
      </Group>
    );
  const browserLabel = control.opened && preview === null ? 'Copy Link' : 'Open in Browser';
  const primary =
    preview === null
      ? { label: browserLabel, run: () => void control.act() }
      : { label: MARK_UP, run: () => void preview() };
  const filled = markUpLeads && preview !== null;
  const variant = filled ? 'filled' : 'default';
  return (
    <Group gap={0} wrap="nowrap">
      <Button
        variant={variant}
        size="xs"
        style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
        onClick={primary.run}
      >
        {primary.label}
      </Button>
      <Menu position="bottom-end" width={340}>
        <Menu.Target>
          <Button
            variant={variant}
            size="xs"
            px={6}
            aria-label="More ways to open"
            style={{
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              // Filled, the seam is drawn in the body color, so it reads as a cut through one button.
              borderLeft: filled ? '1px solid var(--mantine-color-body)' : 0,
            }}
          >
            <IconChevronDown size={14} stroke={1.5} />
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <MenuAction
            label={MARK_UP}
            strong
            icon={<IconPointer size={18} stroke={1.5} />}
            byline={
              previewOff ??
              'Click anything on the page and say what should change: each pick lands in your message with where it lives in the code.'
            }
            disabled={preview === null}
            onClick={() => {
              if (preview !== null) void preview();
            }}
          />
          <MenuAction
            label="Share for Review"
            strong
            icon={<IconUsers size={18} stroke={1.5} />}
            byline="Send someone one link: they click the page and leave notes, which come back here. No 10db needed."
            onClick={startSharing}
          />
          <Menu.Divider />
          <MenuAction
            label="Open in Browser"
            icon={<IconExternalLink size={18} stroke={1.5} />}
            byline="Your own browser, on the app's address."
            onClick={() => void control.launch()}
          />
          <MenuAction
            label="Copy Link"
            icon={<IconLink size={18} stroke={1.5} />}
            byline="The page's address on this Mac."
            onClick={() => void control.copy()}
          />
        </Menu.Dropdown>
      </Menu>
      {shareDialog}
    </Group>
  );
}

/**
 * A queue row's small link icon: it always opens the page in the browser, never copies its link. None in a
 * window showing another Mac, whose title row says where the page runs.
 */
export function OpenPageIcon({
  label,
  control,
}: {
  readonly label: string;
  readonly control: OpenPageControl;
}) {
  const host = useRemoteHost();
  if (host !== null) return null;
  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      size="sm"
      aria-label={`Open ${label} in Browser`}
      style={{ flex: 'none' }}
      onClick={() => {
        void control.launch();
      }}
    >
      <IconExternalLink size={16} stroke={1.5} />
    </ActionIcon>
  );
}

/** Why the page could not be opened, and the one thing that can fix it. */
export function OpenPageRefusal({ refusal }: { readonly refusal: OpenPageRefusalInfo }) {
  const retry = (
    <Button size="compact-xs" variant="light" color="red" onClick={() => void refusal.retry()}>
      Try Again
    </Button>
  );
  return (
    <Alert
      variant="light"
      color="red"
      radius="md"
      p="xs"
      w="100%"
      icon={<IconAlertTriangle size={16} stroke={1.5} />}
      title={refusal.title}
      withCloseButton
      closeButtonLabel="Dismiss"
      onClose={refusal.dismiss}
    >
      <Stack gap={6} align="flex-start">
        <Text size="xs">{refusal.reason}</Text>
        {refusal.failure === OpenFailure.Setup ? (
          <Group gap="xs">
            <Button
              size="compact-xs"
              variant="light"
              color="red"
              renderRoot={(props) => (
                <Link
                  {...props}
                  to="/settings/$section"
                  params={{ section: SettingsSectionKey.PagesAndPictures }}
                />
              )}
            >
              Open Settings › App Preview
            </Button>
            {retry}
          </Group>
        ) : (
          retry
        )}
      </Stack>
    </Alert>
  );
}
