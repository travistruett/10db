import { copyStartCommand, ReviewRouterState, type ProjectDto } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useAppStatuses } from '../../daemon/onboarding-queries';
import { useReviewRouter } from '../../daemon/review-link-queries';
import { GridLine } from '../../shell/line-grid';
import { ReviewLinksSetup } from '../settings/review-links-setup';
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

/** Said only when the project's app servers can't be reached in a copy; nothing when they can. */
function LoopbackLine({ project }: { readonly project: ProjectDto }) {
  if (project.sandboxLoopback) return null;
  return (
    <GridLine
      text={<Text size="sm">App servers need Allow localhost.</Text>}
      link={<SettingsLink section={SettingsSectionKey.NetworkHosts}>Open Sandbox</SettingsLink>}
    />
  );
}

/** Local preview and reviewer-sharing prerequisites, neither of which blocks editing the project. */
export function PrerequisiteLines({ project }: { readonly project: ProjectDto }) {
  const router = useReviewRouter();
  const [settingUp, setSettingUp] = useState(false);
  const status = useAppStatuses().data?.find((row) => row.projectId === project.id);
  const runnable = status?.copyStartAvailable ?? copyStartCommand(project) !== null;
  const connected = router.data?.state === ReviewRouterState.Connected;
  return (
    <>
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
      <LoopbackLine project={project} />
      {connected ? null : (
        <GridLine
          text={
            <Text size="sm" c="dimmed">
              {router.isPending
                ? 'Checking review links…'
                : router.isError
                  ? 'Couldn’t check whether review links are set up.'
                  : 'Sharing with someone needs a one-time setup.'}
            </Text>
          }
          link={
            router.isPending ? undefined : (
              <Anchor
                size="sm"
                component="button"
                type="button"
                onClick={() => {
                  setSettingUp(true);
                }}
              >
                Set Up Review Links
              </Anchor>
            )
          }
        />
      )}
      {/* Outlives the line above, which goes once this Mac is connected and the setup still tests a link. */}
      <ReviewLinksSetup
        opened={settingUp}
        onClose={() => {
          setSettingUp(false);
        }}
      />
    </>
  );
}
