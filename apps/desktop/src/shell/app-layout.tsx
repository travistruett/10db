import { Box } from '@mantine/core';
import { Outlet } from '@tanstack/react-router';
import { useNewSessionKey } from './use-new-session-key';
import { usePreviewBeat } from './use-preview-beat';
import { DictationProject } from '../conversation/dictated-field';
import { useDaemonStatus } from '../daemon/provider';
import { useDesktopSync } from '../desktop/sync';
import { useRenderMode } from '../screens/render-context';
import { RenderLayout } from '../screens/render-layout';
import { ScreenRenderHost } from '../screens/screen-render-host';
import { useReloadAfterRestore } from '../views/data-transfer/reload-after-restore';
import { usePreviewPicks } from '../views/workbench/use-preview-picks';
import { AppFrame } from './app-frame';
import { FirstRunGate } from './first-run-gate';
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
  const { project } = useSelectedProject();
  return (
    <FirstRunGate
      beside={
        // The first run has no frame, so the update's control takes the same corner by itself.
        <Box pos="fixed" top={8} right={12}>
          <UpdateButton />
        </Box>
      }
    >
      {/* Nothing goes above a view: what needs the builder is a card in the Inbox. */}
      <AppFrame>
        {status.kind === 'connected' && <ScreenRenderHost />}
        <DictationProject value={project?.id ?? null}>
          <Outlet />
        </DictationProject>
      </AppFrame>
    </FirstRunGate>
  );
}
