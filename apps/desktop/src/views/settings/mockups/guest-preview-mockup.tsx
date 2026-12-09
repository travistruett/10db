import { Alert, Box, Group, Stack, Switch, TagsInput, Text, Textarea, Title } from '@mantine/core';
import { IconAlertTriangle, IconDatabase, IconPlugConnected } from '@tabler/icons-react';
import { SettingRow, SettingsCard } from '../setting-row';

const MONO = { input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } };

function command(label: string, placeholder: string) {
  return (
    <Textarea aria-label={label} placeholder={placeholder} autosize minRows={1} styles={MONO} />
  );
}

function PlainLine({
  icon,
  title,
  children,
}: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Box mt={2} style={{ flex: 'none' }}>
        {icon}
      </Box>
      <Stack gap={2}>
        <Text size="sm" fw={500}>
          {title}
        </Text>
        <Text size="sm">{children}</Text>
      </Stack>
    </Group>
  );
}

/** Settings › Guest Preview: what a guest can reach, in plain words, then how the copy is built. */
export function GuestPreviewMockup() {
  return (
    <Stack gap="lg" maw={760}>
      <Title order={3}>Guest Preview</Title>
      <SettingsCard
        title="What a Guest Can Reach"
        description="A guest is anyone you send a review link. These lines are true for every link."
      >
        <Box p="md">
          <Stack gap="md">
            <PlainLine icon={<IconDatabase size={18} />} title="Your data">
              A guest sees and changes what you do in your dev setup, your dev database included.
              Their edits are real and stay when the link ends.
            </PlainLine>
            <PlainLine icon={<IconPlugConnected size={18} />} title="Your local servers">
              Their copy can reach every server running on this Mac's localhost: your database, your
              API, your admin panel, anything listening. It has no internet and no .env files.
            </PlainLine>
          </Stack>
        </Box>
        <SettingRow
          label="Docker"
          description="Lets a guest's commands start containers on this Mac."
          below={
            <Alert
              variant="light"
              color="yellow"
              p="sm"
              icon={<IconAlertTriangle size={16} />}
              title="With Docker on"
            >
              <Text size="xs">
                A guest's copy can start containers that mount any folder on this Mac and reach any
                host, the internet included. It's your call: turn it on only for a project that
                needs it, and for guests you'd let at your machine.
              </Text>
            </Alert>
          }
        >
          <Group justify="flex-end">
            <Switch aria-label="Docker" checked readOnly />
          </Group>
        </SettingRow>
      </SettingsCard>
      <SettingsCard
        title="How a Guest's Copy Is Built"
        description="10db builds a separate copy of the page for each link."
      >
        <SettingRow
          label="Build Command"
          description="Runs once for each version the guest sees. It may download packages."
        >
          {command('Build Command', 'pnpm install && pnpm build')}
        </SettingRow>
        <SettingRow
          label="Start Command"
          description="Serves the build at $TENDB_APP_URL, with no internet."
        >
          {command('Start Command', 'pnpm preview --port $PORT')}
        </SettingRow>
        <SettingRow
          label="Sign-In Command"
          description="Optional. Prints a URL or path that signs the guest in."
        >
          {command('Sign-In Command', 'None: the build needs no sign-in')}
        </SettingRow>
        <SettingRow
          label="Teardown Command"
          description="Optional. Cleans up what a link made, when it ends."
        >
          {command('Teardown Command', 'None')}
        </SettingRow>
        <SettingRow
          label="Browser Hosts"
          description="Sites the guest's browser may call from the page, such as your API."
          stacked
        >
          <TagsInput
            aria-label="Browser Hosts"
            placeholder="Add a host"
            value={['api.example.com']}
            readOnly
          />
        </SettingRow>
      </SettingsCard>
    </Stack>
  );
}
