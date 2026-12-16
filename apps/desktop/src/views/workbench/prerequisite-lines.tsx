import { ReviewRouterState, ReviewRouterStatusDto, type ProjectDto } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useDaemon } from '../../daemon/provider';
import { readJson } from '../../daemon/client';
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
export function PrerequisiteLines({ project }: { readonly project: ProjectDto }) {
  const { client } = useDaemon();
  const router = useQuery({
    queryKey: ['review-router'],
    queryFn: async () => readJson(await client['review-router'].$get(), ReviewRouterStatusDto),
  });
  const runnableCopy = project.copiesRunApp && project.appStartCommand !== null;
  const localReady = project.appUrl !== null || runnableCopy;
  const buildsReady = project.guestBuildCommand !== null && project.guestStartCommand !== null;
  const routerReady = router.data?.state === ReviewRouterState.Connected;
  return (
    <>
      <GridLine
        text={
          <Text size="sm" {...(localReady ? { c: 'dimmed' as const } : {})}>
            {project.appUrl !== null
              ? 'Local preview has an app address.'
              : runnableCopy
                ? 'Local preview starts an app in each copy.'
                : 'Local preview needs an app address or a start command for copies.'}
          </Text>
        }
        link={
          localReady ? undefined : (
            <SettingsLink section={SettingsSectionKey.PagesAndPictures}>
              Set Up Local Preview
            </SettingsLink>
          )
        }
      />
      <GridLine
        text={
          <Text size="sm" c="dimmed">
            {buildsReady
              ? 'Review builds have their build and start commands.'
              : 'Sharing needs review build and start commands. Local work does not.'}
          </Text>
        }
        link={
          buildsReady ? undefined : (
            <SettingsLink section={SettingsSectionKey.PagesAndPictures}>
              Set Up Review Builds
            </SettingsLink>
          )
        }
      />
      <GridLine
        text={
          <Text size="sm" c="dimmed">
            {router.isPending
              ? 'Checking Remote Access for sharing…'
              : routerReady
                ? 'Remote Access is connected for sharing.'
                : 'Sharing needs Remote Access. Local work does not.'}
          </Text>
        }
        link={
          router.isPending || routerReady ? undefined : (
            <SettingsLink section={SettingsSectionKey.RemoteAccess}>
              Open Remote Access
            </SettingsLink>
          )
        }
      />
    </>
  );
}
