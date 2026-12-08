import { Box } from '@mantine/core';
import { Outlet, useNavigate } from '@tanstack/react-router';
import { useNewSessionKey } from './use-new-session-key';
import { usePreviewBeat } from './use-preview-beat';
import { useDaemonStatus } from '../daemon/provider';
import { useDesktopSync } from '../desktop/sync';
import { useRenderMode } from '../screens/render-context';
import { RenderLayout } from '../screens/render-layout';
import { ScreenRenderHost } from '../screens/screen-render-host';
import { FirstRun } from '../views/first-run/first-run';
import { usePreviewPicks } from '../views/workbench/use-preview-picks';
import { AppFrame } from './app-frame';
import { useSelectedProject } from './selected-project';
import { UpdateButton } from './update-button';

/** The shell, or in a frame the window draws a screen in (Shape spec §5.5), the screen alone. */
export function AppLayout() {
  return useRenderMode() === null ? <FullLayout /> : <RenderLayout />;
}

function FullLayout() {
  useDesktopSync();
  useNewSessionKey();
  usePreviewPicks();
  usePreviewBeat();
  const status = useDaemonStatus();
  const { projects, select } = useSelectedProject();
  const navigate = useNavigate();
  // The first run replaces the shell only once the list has loaded empty on a live connection; while
  // it loads, or the daemon connects or reconnects, the shell shows (the title row's pill says it is reconnecting).
  if (status.kind === 'connected' && projects.isSuccess && projects.data.length === 0) {
    return (
      <>
        <FirstRun
          onCreated={(project) => {
            select(project.id);
            void navigate({ to: '/board' });
          }}
        />
        {/* The first run has no frame, so the update's control takes the same corner by itself. */}
        <Box pos="fixed" top={8} right={12}>
          <UpdateButton />
        </Box>
      </>
    );
  }
  return (
    // Nothing goes above a view: what needs the builder is a card in the Inbox.
    <AppFrame>
      {status.kind === 'connected' && <ScreenRenderHost />}
      <Outlet />
    </AppFrame>
  );
}
