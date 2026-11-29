import { Box, Group, Switch, TagsInput, Textarea } from '@mantine/core';
import { useState } from 'react';
import { MONO_INPUT, type useProjectFields } from './project-fields-state';
import { SandboxAlert } from './sandbox-alert';
import { SettingRow, SettingsCard } from './setting-row';
import { WaysToLimitModal } from './ways-to-limit-modal';

type Fields = ReturnType<typeof useProjectFields>;

/**
 * How 10db builds a separate copy of a page for someone it is shared with: the sandbox lines, the four
 * commands, Docker and the hosts the reviewer's browser may call. Saved by the page's bar with the rest.
 */
export function ReviewBuildsCard({ fields }: { readonly fields: Fields }) {
  const { values, errors, set } = fields;
  const [limits, setLimits] = useState(false);
  const command = (
    label: string,
    key: 'guestBuildCommand' | 'guestStartCommand' | 'guestLoginCommand' | 'guestTeardownCommand',
    placeholder: string,
  ) => (
    <Textarea
      aria-label={label}
      placeholder={placeholder}
      autosize
      minRows={1}
      styles={MONO_INPUT}
      value={values[key]}
      error={errors[key]}
      onChange={(e) => {
        set({ [key]: e.currentTarget.value });
      }}
    />
  );
  return (
    <SettingsCard
      title="Review Builds"
      description="How 10db builds a separate copy of a page for someone you share it with."
    >
      <Box p="md">
        <SandboxAlert
          reviewer="the reviewer"
          size="sm"
          onWaysToLimit={() => {
            setLimits(true);
          }}
        />
      </Box>
      <WaysToLimitModal
        opened={limits}
        reviewer={null}
        onClose={() => {
          setLimits(false);
        }}
      />
      <SettingRow
        label="Build Command"
        description="Runs once for each version the reviewer sees. It may download packages."
      >
        {command('Build Command', 'guestBuildCommand', 'pnpm install && pnpm build')}
      </SettingRow>
      <SettingRow
        label="Start Command"
        description="Serves the build at $TENDB_APP_URL, with no internet."
      >
        {command('Start Command', 'guestStartCommand', 'pnpm preview --port $PORT')}
      </SettingRow>
      <SettingRow
        label="Sign-In Command"
        description="Optional. Prints a URL or path that signs the reviewer in."
      >
        {command('Sign-In Command', 'guestLoginCommand', 'None: the build needs no sign-in')}
      </SettingRow>
      <SettingRow
        label="Teardown Command"
        description="Optional. Cleans up what a link made, when it ends."
      >
        {command('Teardown Command', 'guestTeardownCommand', 'None')}
      </SettingRow>
      <SettingRow
        label="Docker"
        description="Lets these commands use Docker. Containers can reach any host."
      >
        <Group justify="flex-end">
          <Switch
            aria-label="Docker"
            checked={values.guestDocker}
            onChange={(e) => {
              set({ guestDocker: e.currentTarget.checked });
            }}
          />
        </Group>
      </SettingRow>
      <SettingRow
        label="Browser Hosts"
        description="Sites the reviewer's browser may call from the page, such as your API."
        stacked
      >
        <TagsInput
          aria-label="Browser Hosts"
          placeholder="Add a host"
          value={[...values.guestBrowserHosts]}
          error={errors.guestBrowserHosts}
          onChange={(guestBrowserHosts) => {
            set({ guestBrowserHosts });
          }}
        />
      </SettingRow>
    </SettingsCard>
  );
}
