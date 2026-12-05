import { PassLackKind, type PassLackDto, type PassStartDto } from '@10db/contracts';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useRemoteHost } from '../../hosts/remote-host';
import { SettingsSectionKey } from '../settings/sections';

export interface StartLinesProps {
  readonly start: PassStartDto;
}

/**
 * A lack in words, the settings section where it is fixed (null where nothing there fixes it), and
 * the link's words, which name the fix so two lacks never show two identical links.
 */
function lackLine(lack: PassLackDto): {
  readonly text: string;
  readonly section: SettingsSectionKey | null;
  readonly fix: string;
} {
  switch (lack.kind) {
    case PassLackKind.DockerOff:
      return {
        text: 'Docker is off: the gate needs it.',
        section: SettingsSectionKey.NetworkHosts,
        fix: 'Docker Settings',
      };
    case PassLackKind.NoAppUrl:
      return {
        text: 'No app address: Open in Browser has nowhere to go.',
        section: SettingsSectionKey.PagesAndPictures,
        fix: 'Set App Address',
      };
    case PassLackKind.NoChangedCheck:
      return {
        text: 'No changed-files check: turns run unchecked.',
        section: SettingsSectionKey.General,
        fix: 'Set Changed-Files Check',
      };
  }
}

function Line({ children }: { readonly children: React.ReactNode }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}

/**
 * What Start Pass says above its button (Workbench spec §4.2), only when the project lacks something
 * (none blocks the pass).
 */
export function StartLines({ start }: StartLinesProps) {
  // A window showing another Mac has no Open in Browser, so a missing app address takes nothing from it.
  const remote = useRemoteHost() !== null;
  const lacks = start.lacks
    .filter((lack) => !(remote && lack.kind === PassLackKind.NoAppUrl))
    .map((lack) => lackLine(lack));
  if (lacks.length === 0) return null;
  return (
    <Stack gap={4}>
      {lacks.map((lack) => (
        <Group key={lack.text} gap="xs" wrap="nowrap">
          <Line>{lack.text}</Line>
          {lack.section !== null ? (
            <Anchor
              size="sm"
              renderRoot={(props) => (
                <Link {...props} to="/settings/$section" params={{ section: lack.section }} />
              )}
            >
              {lack.fix}
            </Anchor>
          ) : null}
        </Group>
      ))}
    </Stack>
  );
}
