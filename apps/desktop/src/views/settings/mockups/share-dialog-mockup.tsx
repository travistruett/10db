import {
  Alert,
  Anchor,
  Box,
  Button,
  Group,
  Loader,
  Paper,
  PasswordInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCheck,
  IconCircleDashed,
  IconCopy,
  IconX,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';

type StepState = 'done' | 'running' | 'waiting' | 'failed';

function StepIcon({ state }: { readonly state: StepState }) {
  switch (state) {
    case 'done':
      return (
        <ThemeIcon size={18} radius="xl" color="teal" variant="light">
          <IconCheck size={12} />
        </ThemeIcon>
      );
    case 'running':
      return <Loader size={16} />;
    case 'failed':
      return (
        <ThemeIcon size={18} radius="xl" color="red" variant="light">
          <IconX size={12} />
        </ThemeIcon>
      );
    case 'waiting':
      return <IconCircleDashed size={18} stroke={1.5} color="var(--mantine-color-dimmed)" />;
  }
}

function Step({
  state,
  label,
  detail,
}: {
  readonly state: StepState;
  readonly label: string;
  readonly detail?: string;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Box w={18} style={{ flex: 'none' }}>
        <StepIcon state={state} />
      </Box>
      <Stack gap={0}>
        <Text
          size="sm"
          {...(state === 'waiting' ? { c: 'dimmed' } : {})}
          {...(state === 'failed' ? { c: 'red' } : {})}
        >
          {label}
        </Text>
        {detail === undefined ? null : (
          <Text size="xs" c={state === 'failed' ? 'red' : 'dimmed'}>
            {detail}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

const SUBTITLE =
  'Alex gets their own copy of Billing as it is right now, your uncommitted changes included. Your dev server is not touched.';

/** A static stand-in for the Share for Review dialog, with its caption above it. */
function Frame({ caption, children }: { readonly caption: string; readonly children: ReactNode }) {
  return (
    <Stack gap="xs">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        {caption}
      </Text>
      <Paper withBorder shadow="lift" p="lg" radius="md">
        <Stack gap="md">
          <Title order={4}>Share for Review</Title>
          {children}
        </Stack>
      </Paper>
    </Stack>
  );
}

function Form() {
  return (
    <Frame caption="1 · The form">
      <Text size="sm" c="dimmed">
        {SUBTITLE}
      </Text>
      <Stack gap="sm">
        <TextInput
          label="Reviewer"
          description="Someone you already ask, or any name you type. It's on their notes."
          value="Alex Rivera"
          readOnly
        />
        <Select label="Opens On" data={['/billing']} value="/billing" readOnly />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Expires
          </Text>
          <SegmentedControl
            size="xs"
            data={['1 hour', '1 day', '7 days', '30 days']}
            value="7 days"
            style={{ alignSelf: 'flex-start' }}
          />
        </Stack>
        <PasswordInput
          label="Password"
          description="Optional. Send it apart from the link."
          placeholder="None"
        />
      </Stack>
      <Alert variant="light" color="blue" p="sm" title="What Alex can see and reach">
        <Stack gap={6}>
          <Text size="xs">
            Alex sees and changes what you do in your dev setup, your dev database included. Their
            edits are real.
          </Text>
          <Text size="xs">
            Their copy can reach every server on this Mac's localhost, but not the internet or your
            .env files.
          </Text>
          <Anchor component="button" type="button" size="xs" ta="left">
            Change this in Guest Preview settings
          </Anchor>
        </Stack>
      </Alert>
      <Group justify="flex-end" gap="xs">
        <Button variant="default">Cancel</Button>
        <Button>Make Link</Button>
      </Group>
    </Frame>
  );
}

function Building() {
  return (
    <Frame caption="2 · Building">
      <Text size="sm" c="dimmed">
        {SUBTITLE}
      </Text>
      <Stack gap="xs">
        <Step state="done" label="Copied the page as it is now" />
        <Step state="running" label="Building Alex's copy" detail="42 seconds so far" />
        <Step state="waiting" label="Starting it up" />
        <Step state="waiting" label="Checking Alex can reach it from outside" />
      </Stack>
      <Text size="xs" c="dimmed">
        This takes a minute or two. You can close this window: the link appears in Settings › Remote
        Access when it's ready.
      </Text>
      <Group justify="flex-end" gap="xs">
        <Button variant="default">Stop</Button>
      </Group>
    </Frame>
  );
}

function Shown() {
  return (
    <Frame caption="3 · The link, shown once">
      <Text size="sm" c="dimmed">
        {SUBTITLE}
      </Text>
      <Group gap="xs">
        <ThemeIcon size={20} radius="xl" color="teal" variant="light">
          <IconCheck size={13} />
        </ThemeIcon>
        <Text size="sm" fw={500}>
          Alex can open it now.
        </Text>
      </Group>
      <Group gap="xs" wrap="nowrap">
        <TextInput
          aria-label="Link address"
          value="https://k7m2qx9p4d.review.example.com/billing"
          readOnly
          style={{ flex: 1 }}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }}
        />
        <Button leftSection={<IconCopy size={14} />}>Copy</Button>
      </Group>
      <Alert variant="light" color="yellow" p="sm" icon={<IconAlertTriangle size={16} />}>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            This is the only time 10db shows this address.
          </Text>
          <Text size="xs">
            Copy it now and send it to Alex. Lost it? New Link in Settings › Remote Access makes a
            new one and ends this one.
          </Text>
        </Stack>
      </Alert>
      <Text size="sm" c="dimmed">
        It works until Dec 16, and Alex's notes come to your Inbox. If you set a password, send it
        apart from the link.
      </Text>
      <Group justify="flex-end">
        <Button>Done</Button>
      </Group>
    </Frame>
  );
}

function Failed() {
  return (
    <Frame caption="4 · Failed">
      <Text size="sm" c="dimmed">
        {SUBTITLE}
      </Text>
      <Stack gap="xs">
        <Step state="done" label="Copied the page as it is now" />
        <Step
          state="failed"
          label="Building Alex's copy"
          detail="The build command exited with code 1: Cannot find module 'sharp'"
        />
        <Step state="waiting" label="Starting it up" />
        <Step state="waiting" label="Checking Alex can reach it from outside" />
      </Stack>
      <Text size="sm">Nothing was shared. Your dev server and your files are as they were.</Text>
      <Anchor component="button" type="button" size="sm" ta="left">
        Show Build Log
      </Anchor>
      <Group justify="flex-end" gap="xs">
        <Button variant="default">Done</Button>
        <Button>Try Again</Button>
      </Group>
    </Frame>
  );
}

/** The four states of the Share for Review dialog, side by side. */
export function ShareDialogMockup() {
  return (
    <Stack gap="lg">
      <Title order={3}>Share for Review: the dialog's four states</Title>
      <SimpleGrid cols={2} spacing="xl">
        <Form />
        <Building />
        <Shown />
        <Failed />
      </SimpleGrid>
    </Stack>
  );
}
