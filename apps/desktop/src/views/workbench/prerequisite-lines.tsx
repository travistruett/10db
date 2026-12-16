import { copyStartCommand, ReviewRouterState, type ProjectDto } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useAppStatuses } from '../../daemon/onboarding-queries';
import { useReviewRouter } from '../../daemon/review-link-queries';
import { GridLine } from '../../shell/line-grid';
import { SettingsSectionKey } from '../settings/sections';

function SettingsLink({
  section,
  children,
}: {
  readonly section: SettingsSectionKey;
  readonly children: string;
}) {
  return (
    <Anchor
      size="sm"
      renderRoot={(props) => <Link {...props} to="/settings/$section" params={{ section }} />}
    >
      {children}
    </Anchor>
  );
}

/** Local preview and reviewer-sharing prerequisites, neither of which blocks editing the project. */
export function PrerequisiteLines({
  project,
  starting = false,
}: {
  readonly project: ProjectDto;
  readonly starting?: boolean;
}) {
  const router = useReviewRouter();
  const status = useAppStatuses().data?.find((row) => row.projectId === project.id);
  const runnable = status?.copyStartAvailable ?? copyStartCommand(project) !== null;
  const needsBuild = project.guestBuildCommand === null || project.guestStartCommand === null;
  const connected = router.data?.state === ReviewRouterState.Connected;
  return (
    <>
      {/* Start Pass has its own preview line from the daemon, including proved drafts. */}
      {starting ? null : (
        <GridLine
          text={
            <Text size="sm" c="dimmed">
              {project.appUrl !== null
                ? 'Local preview has an app address.'
                : runnable
                  ? 'Local preview starts an app in each copy.'
                  : 'Local preview needs an app address or a copy start command.'}
            </Text>
          }
          link={
            project.appUrl === null && !runnable ? (
              <SettingsLink section={SettingsSectionKey.PagesAndPictures}>
                Set Up Local Preview
              </SettingsLink>
            ) : undefined
          }
        />
      )}
      {project.sandboxLoopback ? null : (
        <GridLine
          text={<Text size="sm">App servers need Allow localhost.</Text>}
          link={<SettingsLink section={SettingsSectionKey.NetworkHosts}>Open Sandbox</SettingsLink>}
        />
      )}
      {needsBuild ? (
        <GridLine
          text={
            <Text size="sm" c="dimmed">
              Sharing needs review build and start commands.
            </Text>
          }
          link={
            <SettingsLink section={SettingsSectionKey.PagesAndPictures}>
              Set Up Review Builds
            </SettingsLink>
          }
        />
      ) : null}
      {connected ? null : (
        <GridLine
          text={
            <Text size="sm" c="dimmed">
              {router.isPending
                ? 'Checking Remote Access…'
                : router.isError
                  ? 'Couldn’t check Remote Access for sharing.'
                  : 'Connect Remote Access to share a snapshot.'}
            </Text>
          }
          link={
            router.isPending ? undefined : (
              <SettingsLink section={SettingsSectionKey.RemoteAccess}>
                Open Remote Access
              </SettingsLink>
            )
          }
        />
      )}
    </>
  );
}
