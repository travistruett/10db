import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Code,
  Divider,
  Group,
  Paper,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconCheck, IconCircleDashed, IconDots, IconLoader2 } from '@tabler/icons-react';
import { ConnectionStatus, ConnectionTone } from '../connection-status';
import { SettingRow, SettingsCard } from '../setting-row';

function SetupStep({
  n,
  state,
  title,
  children,
}: {
  readonly n: number;
  readonly state: 'done' | 'needs-you' | 'waiting';
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start" px="md" py="sm">
      {state === 'done' ? (
        <ThemeIcon size={22} radius="xl" color="teal" variant="light">
          <IconCheck size={13} />
        </ThemeIcon>
      ) : state === 'needs-you' ? (
        <ThemeIcon size={22} radius="xl" color="yellow" variant="light">
          <Text size="xs" fw={700}>
            {n}
          </Text>
        </ThemeIcon>
      ) : (
        <IconCircleDashed size={22} stroke={1.5} color="var(--mantine-color-dimmed)" />
      )}
      <Stack gap={2} style={{ flex: 1 }}>
        <Text size="sm" fw={500} {...(state === 'waiting' ? { c: 'dimmed' } : {})}>
          {title}
        </Text>
        {children}
      </Stack>
    </Group>
  );
}

function SetupCard() {
  return (
    <Stack gap="xs">
      <Stack gap={2}>
        <Title order={4}>Review Links Setup</Title>
        <Text size="xs" c="dimmed">
          Three steps, once. After them a link is one click from Share for Review.
        </Text>
      </Stack>
      <Paper withBorder radius="md">
        <SetupStep n={1} state="done" title="Deploy the review router">
          <Text size="xs" c="dimmed">
            A small Cloudflare Worker that stands between a guest and this Mac. It never sees your
            code.
          </Text>
        </SetupStep>
        <SetupStep n={2} state="needs-you" title="Point a wildcard hostname at it">
          <Text size="xs" c="dimmed">
            Every link gets its own address, so one guest's page can't read another's cookies. Add
            this record at your DNS host, or let the router do it with your Cloudflare token:
          </Text>
          <Code block mt={4}>
            *.review.example.com → the tunnel
          </Code>
          <Group gap="xs" mt={4}>
            <Button size="xs" variant="default">
              Check Hostname
            </Button>
            <Text size="xs" c="yellow.8">
              No answer yet from k7m2qx9p4d.review.example.com. DNS can take a few minutes.
            </Text>
          </Group>
        </SetupStep>
        <SetupStep n={3} state="waiting" title="Connect this Mac">
          <Text size="xs" c="dimmed">
            Needs the router's address and its setup key; the key is used once and never kept.
          </Text>
        </SetupStep>
      </Paper>
    </Stack>
  );
}

const TUNNEL_STATES: readonly {
  readonly tone: ConnectionTone;
  readonly label: string;
  readonly line: string;
}[] = [
  {
    tone: ConnectionTone.Off,
    label: 'Stopped until a link or a Test needs it',
    line: 'The tunnel only runs while a link is live, so nothing on this Mac is reachable at rest.',
  },
  {
    tone: ConnectionTone.Off,
    label: 'Fetching cloudflared',
    line: 'Downloading it once, about 40 MB.',
  },
  { tone: ConnectionTone.Off, label: 'Starting', line: 'Opening the tunnel to Cloudflare.' },
  { tone: ConnectionTone.Works, label: 'Running', line: '2 links are reachable.' },
  {
    tone: ConnectionTone.NeedsYou,
    label: 'Restarting after a stop',
    line: 'It stopped on its own; 10db tries again in 30 seconds. Open links work again then.',
  },
  {
    tone: ConnectionTone.NeedsYou,
    label: 'Refused',
    line: "Cloudflare refused the tunnel's token. Disconnect this Mac and connect it again.",
  },
];

function TunnelCard() {
  return (
    <SettingsCard title="Tunnel" description="All six states the tunnel row can show.">
      {TUNNEL_STATES.map((state) => (
        <SettingRow key={state.label} label="Tunnel" description={state.line}>
          <ConnectionStatus tone={state.tone} label={state.label} />
        </SettingRow>
      ))}
    </SettingsCard>
  );
}

interface Row {
  readonly name: string;
  readonly page: string;
  readonly tone: ConnectionTone;
  readonly state: string;
  readonly notes: string | null;
  readonly expires: string;
}

const ROWS: readonly Row[] = [
  {
    name: 'Alex Rivera',
    page: 'Billing',
    tone: ConnectionTone.Works,
    state: 'Ready',
    notes: '3 in the Inbox',
    expires: 'in 6 days',
  },
  {
    name: 'Priya Shah',
    page: 'Onboarding',
    tone: ConnectionTone.Off,
    state: 'Building · 1 minute so far',
    notes: null,
    expires: 'in 7 days',
  },
  {
    name: 'Sam Ortiz',
    page: 'Settings',
    tone: ConnectionTone.NeedsYou,
    state: 'Broken: the copy stopped serving. Rebuild fixes it.',
    notes: null,
    expires: 'in 2 days',
  },
  {
    name: 'Dana Lee',
    page: 'Billing',
    tone: ConnectionTone.Off,
    state: 'Expired yesterday',
    notes: '1 in the Inbox',
    expires: 'ended',
  },
];

function MenuRow({
  label,
  byline,
  red = false,
}: {
  readonly label: string;
  readonly byline: string;
  readonly red?: boolean;
}) {
  return (
    <Box px="sm" py={6}>
      <Text size="sm" {...(red ? { c: 'red' } : {})}>
        {label}
      </Text>
      <Text size="xs" c="dimmed">
        {byline}
      </Text>
    </Box>
  );
}

/** The row menu drawn open and flat, as Mantine's Menu draws it on a click. */
function OpenRowMenu() {
  return (
    <Stack gap="xs">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        The ⋯ menu on a Ready row, open
      </Text>
      <Paper withBorder shadow="lift" radius="md" py={4} maw={340}>
        <MenuRow label="New Link" byline="Ends this address and shows a new one, once." />
        <MenuRow label="Extend 7 Days" byline="From today, up to 30 days in all." />
        <MenuRow
          label="Rebuild"
          byline="Builds a fresh copy from your changes now. The address stays."
        />
        <Divider my={4} />
        <MenuRow label="Revoke" byline="The link ends now; notes already sent still arrive." red />
      </Paper>
      <Text size="xs" c="dimmed" maw={340}>
        A Broken row also offers Rebuild first. An expired row has no menu: it is gone once the
        router has been told.
      </Text>
    </Stack>
  );
}

function LinksCard() {
  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text fw={600}>Links</Text>
        <Button variant="light" size="xs" color="red">
          End All
        </Button>
      </Group>
      <Paper withBorder radius="md">
        <Table verticalSpacing="sm" horizontalSpacing="md">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Reviewer</Table.Th>
              <Table.Th>Page</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Notes</Table.Th>
              <Table.Th>Expires</Table.Th>
              <Table.Th w={40} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ROWS.map((row) => (
              <Table.Tr key={row.name}>
                <Table.Td>
                  <Text size="sm">{row.name}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{row.page}</Text>
                </Table.Td>
                <Table.Td maw={260}>
                  <ConnectionStatus tone={row.tone} label={row.state} />
                </Table.Td>
                <Table.Td>
                  {row.notes === null ? (
                    <Text size="sm" c="dimmed">
                      None
                    </Text>
                  ) : (
                    <Anchor size="sm">{row.notes}</Anchor>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{row.expires}</Text>
                </Table.Td>
                <Table.Td>
                  {row.expires === 'ended' ? null : (
                    <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Link actions">
                      <IconDots size={16} stroke={1.5} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>
      <OpenRowMenu />
      <Text size="xs" c="dimmed">
        The list never shows an address: it was shown once when the link was made. New Link is how
        you get one again.
      </Text>
    </Stack>
  );
}

/** Settings › Remote Access › Review Links, drawn static: setup, the tunnel's states and the links list. */
export function ReviewLinksMockup() {
  return (
    <Stack gap="xl">
      <Title order={3}>Remote Access › Review Links</Title>
      <SetupCard />
      <TunnelCard />
      <LinksCard />
      <Group gap="xs" c="dimmed">
        <IconLoader2 size={14} />
        <Text size="xs">Mock-up only: nothing here is connected.</Text>
      </Group>
    </Stack>
  );
}
