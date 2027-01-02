import { passHoldsTasks, type PickArrived, type TaskId } from '@10db/contracts';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { notifications } from '@mantine/notifications';
import { useEffect, useRef } from 'react';
import { MODEL_LIMIT_MS } from '../../conversation/tidy';
import { readTidyUp } from '../../conversation/tidy-switch';
import type { DaemonClient } from '../../daemon/client';
import { dictationTidy } from '../../daemon/dictation-queries';
import { livePassesOptions } from '../../daemon/pass-queries';
import { useDaemon } from '../../daemon/provider';
import { useProjects } from '../../daemon/queries';
import {
  dropPreviewPicks,
  listenToPreviews,
  previewAvailable,
  tidiedPreviewWords,
} from '../../desktop/preview';
import { bringWindowForward } from '../../desktop/tauri';
import { tryItTasks } from '../board/try-it-tasks';
import { draftKey, sessionDrafts } from '../sessions/session-drafts';
import { withArrivedPick, withoutPick } from './pick-message';
import { askPicksFocus } from './preview-focus';
import { scratchApps } from './scratch-app';
import { placeScratchNote } from './scratch-note';

/** Whether a pass the project is working in holds the task as a page; a failed read says no. */
async function inLivePass(
  { client, queryClient }: { client: DaemonClient; queryClient: QueryClient },
  taskId: TaskId,
): Promise<boolean> {
  try {
    const views = await queryClient.query({ ...livePassesOptions(client), staleTime: 0 });
    return views.some(
      (view) =>
        passHoldsTasks(view.pass.state) && view.pages.some((page) => page.taskId === taskId),
    );
  } catch {
    return false;
  }
}

/**
 * Pick on Page spec §4, §5: what the Previews hand the main window, for as long as the window is open,
 * whichever view shows. A pick only ever lands in its page's draft as a chip, or is refused there; the
 * Preview's "Back to 10db ›" selects that page and brings the window forward on its picks. Words dictated into a
 * Preview's note are tidied up here, by the project's account, and go back to the note. A pick made in an
 * app opened with no task (Preview the App) finds its page by its route first (`scratch-note.ts`).
 */
export function usePreviewPicks(): void {
  const navigate = useNavigate();
  const go = useRef(navigate);
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const projects = useProjects();
  const scratch = useRef({ client, queryClient, projects: projects.data });
  // Notes with no task that arrived before the projects were read: placed once they are.
  const early = useRef<PickArrived[]>([]);
  const placeNote = useRef<(arrived: PickArrived) => void>(() => undefined);
  useEffect(() => {
    go.current = navigate;
    scratch.current = { client, queryClient, projects: projects.data };
    placeNote.current = (arrived) => {
      const { projectId } = arrived;
      const known = scratch.current.projects;
      if (known === undefined) {
        early.current.push(arrived);
        return;
      }
      const project = known.find((one) => one.id === projectId);
      if (project === undefined) {
        const reason = "10db doesn't know the project this note was made for";
        void dropPreviewPicks(projectId, [arrived.pick.id], reason);
        notifications.show({ color: 'yellow', title: 'A note was dropped', message: reason });
        return;
      }
      const here = { ...scratch.current, project };
      void placeScratchNote(here, arrived).then(async (result) => {
        if (!result.placed && result.removed) return;
        if (result.placed) {
          await go.current({ to: '/workbench', search: { task: result.taskId } });
        } else {
          // The note waits on the start page, which asks which page it is for.
          scratchApps.hold({ projectId, arrived });
          notifications.show({
            title: 'Your note is waiting',
            message: result.reason,
          });
          await go.current({ to: '/workbench' });
        }
        await bringWindowForward();
      });
    };
    if (early.current.length > 0 && (projects.data !== undefined || projects.isError)) {
      const waiting = early.current;
      early.current = [];
      if (projects.data === undefined) {
        // The projects could not be read, so no page can be found for the notes.
        const reason = "10db couldn't read its projects to find the page for this note";
        for (const { projectId, pick } of waiting)
          void dropPreviewPicks(projectId, [pick.id], reason);
        notifications.show({ color: 'yellow', title: 'A note was dropped', message: reason });
      } else {
        for (const arrived of waiting) placeNote.current(arrived);
      }
    }
  });
  useEffect(() => {
    if (!previewAvailable()) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void listenToPreviews({
      picked: (arrived) => {
        scratchApps.arrived(arrived.pick.id);
        if (arrived.taskId === null) {
          placeNote.current(arrived);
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
      removed: ({ taskId: named, pickId }) => {
        // Also for a note already placed: an edit of it may still be waiting its turn.
        scratchApps.remove(pickId);
        const taskId = named ?? scratchApps.taskOf(pickId);
        if (taskId === undefined) return;
        const key = draftKey.task(taskId);
        sessionDrafts.set(key, withoutPick(sessionDrafts.get(key), pickId));
      },
      heard: (heard) => {
        const ask = dictationTidy(scratch.current.client, heard.projectId);
        const input = { text: heard.text, tidy: heard.tidy && readTidyUp() };
        void ask(input, AbortSignal.timeout(MODEL_LIMIT_MS))
          .then(
            ({ tidied, words }) => tidied ?? words,
            () => null,
          )
          .then((words) => tidiedPreviewWords(heard, words))
          // The note stops waiting by itself.
          .catch(() => undefined);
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
        void (async () => {
          if (tryItTasks.has(taskId) && (await inLivePass(scratch.current, taskId)))
            tryItTasks.forget(taskId);
          await go.current(
            tryItTasks.has(taskId)
              ? { to: '/board', search: { task: taskId } }
              : { to: '/workbench', search: { task: taskId } },
          );
          await bringWindowForward();
        })();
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
