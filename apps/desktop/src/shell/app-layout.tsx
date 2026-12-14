import type { ProjectDto } from '@10db/contracts';
import { Box } from '@mantine/core';
import { Outlet, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useNewSessionKey } from './use-new-session-key';
import { usePreviewBeat } from './use-preview-beat';
import { useDaemonStatus } from '../daemon/provider';
import { useDesktopSync } from '../desktop/sync';
import { useRenderMode } from '../screens/render-context';
import { RenderLayout } from '../screens/render-layout';
import { ScreenRenderHost } from '../screens/screen-render-host';
import { useReloadAfterRestore } from '../views/data-transfer/reload-after-restore';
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
  useReloadAfterRestore();
  const status = useDaemonStatus();
  const { projects, select } = useSelectedProject();
  const navigate = useNavigate();
  const [created, setCreated] = useState<ProjectDto | null>(null);
  // The first run replaces the shell only once the list has loaded empty on a live connection; while
  // it loads, or the daemon connects or reconnects, the shell shows (the title row's pill says it is reconnecting).
  // The first run also stays while it shows the checklist of the project it just added.
  if (
    created !== null ||
    (status.kind === 'connected' && projects.isSuccess && projects.data.length === 0)
  ) {
    return (
      <>
        <FirstRun
          created={created}
          onCreated={(project) => {
            select(project.id);
            setCreated(project);
          }}
          onDone={() => {
            setCreated(null);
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
