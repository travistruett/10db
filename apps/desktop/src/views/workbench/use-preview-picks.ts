import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { notifications } from '@mantine/notifications';
import { useEffect, useRef } from 'react';
import { useDaemon } from '../../daemon/provider';
import { useProjects } from '../../daemon/queries';
import { dropPreviewPicks, listenToPreviews, previewAvailable } from '../../desktop/preview';
import { bringWindowForward } from '../../desktop/tauri';
import { tryItTasks } from '../board/try-it-tasks';
import { draftKey, sessionDrafts } from '../sessions/session-drafts';
import { withArrivedPick, withoutPick } from './pick-message';
import { askPicksFocus } from './preview-focus';
import { scratchApps } from './scratch-app';
import { placeScratchNote } from './scratch-note';

/**
 * Pick on Page spec §4, §5: what the Previews hand the main window, for as long as the window is open,
 * whichever view shows. A pick only ever lands in its page's draft as a chip, or is refused there; the
 * Preview's "Back to 10db ›" selects that page and brings the window forward on its picks. A pick made in an
 * app opened with no task (Open the App) finds its page by its route first (`scratch-note.ts`).
 */
export function usePreviewPicks(): void {
  const navigate = useNavigate();
  const go = useRef(navigate);
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const projects = useProjects();
  const scratch = useRef({ client, queryClient, projects: projects.data });
  useEffect(() => {
    go.current = navigate;
    scratch.current = { client, queryClient, projects: projects.data };
  });
  useEffect(() => {
    if (!previewAvailable()) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void listenToPreviews({
      picked: (arrived) => {
        if (arrived.taskId === null) {
          const { projectId } = arrived;
          const project = scratch.current.projects?.find((one) => one.id === projectId);
          if (project === undefined) return;
          const here = { ...scratch.current, project };
          placeScratchNote(here, arrived)
            .then(async (result) => {
              if (result.placed) {
                await go.current({ to: '/workbench', search: { task: result.taskId } });
              } else {
                // No page to put it on yet: the start page asks which page the note is for.
                scratchApps.hold({ projectId, arrived });
                notifications.show({
                  title: 'Which page is this note for?',
                  message: result.reason,
                });
                await go.current({ to: '/workbench' });
              }
              await bringWindowForward();
            })
            .catch((failure: unknown) => {
              void dropPreviewPicks(
                projectId,
                [arrived.pick.id],
                failure instanceof Error ? failure.message : String(failure),
              );
            });
          return;
        }
        const key = draftKey.task(arrived.taskId);
        const { draft, refused } = withArrivedPick(sessionDrafts.get(key), arrived);
        if (refused !== null) {
          void dropPreviewPicks(arrived.projectId, [arrived.pick.id], refused);
          return;
        }
        sessionDrafts.set(key, draft);
      },
      removed: ({ taskId, pickId }) => {
        if (taskId === null) return;
        const key = draftKey.task(taskId);
        sessionDrafts.set(key, withoutPick(sessionDrafts.get(key), pickId));
      },
      showComposer: ({ taskId }) => {
        // The window comes back to what it last focused, often the composer's input: let go of it first.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (taskId === null) {
          void go.current({ to: '/workbench' });
          void bringWindowForward();
          return;
        }
        askPicksFocus(taskId);
        // A Try It's notes wait in the task's drawer, a pass page's in the Workbench.
        void go.current(
          tryItTasks.has(taskId)
            ? { to: '/board', search: { task: taskId } }
            : { to: '/workbench', search: { task: taskId } },
        );
        void bringWindowForward();
      },
    }).then((off) => {
      if (gone) off();
      else stop = off;
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
}
