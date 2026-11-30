import { PassLackKind, type PassLackDto, type PassStartDto } from '@10db/contracts';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useRemoteHost } from '../../hosts/remote-host';
import { SettingsSectionKey } from '../settings/sections';

export interface StartLinesProps {
  readonly start: PassStartDto;
}

/** A lack in words, and the settings section where it is fixed; null where nothing there fixes it. */
function lackLine(
  lack: PassLackDto,
): { readonly text: string; readonly section: SettingsSectionKey | null } | null {
  switch (lack.kind) {
    case PassLackKind.DockerOff:
      return {
        text: 'Docker is off: the gate needs it.',
        section: SettingsSectionKey.NetworkHosts,
      };
    case PassLackKind.AheadOfBase:
      // The copy is cut from the base, so Your folder's commits are not in the pass.
      return null;
    case PassLackKind.NoAppUrl:
      return {
        text: 'No app address: Open in Browser has nowhere to go.',
        section: SettingsSectionKey.PagesAndPictures,
      };
    case PassLackKind.NoChangedCheck:
      return {
        text: 'No changed-files check: turns run unchecked.',
        section: SettingsSectionKey.General,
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
 * What Start Pass says above its button (Workbench spec §4.2), each line only when it has something:
 * what the project lacks (none blocks the pass).
 */
export function StartLines({ start }: StartLinesProps) {
  // A window showing another Mac has no Open in Browser, so a missing app address takes nothing from it.
  const remote = useRemoteHost() !== null;
  const lacks = start.lacks
    .filter((lack) => !(remote && lack.kind === PassLackKind.NoAppUrl))
    .flatMap((lack) => lackLine(lack) ?? []);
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
              Open Settings
            </Anchor>
          ) : null}
        </Group>
      ))}
    </Stack>
  );
}
