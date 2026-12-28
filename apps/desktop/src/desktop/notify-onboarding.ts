import {
  OnboardingState,
  OnboardingStopReason,
  type OnboardingRunDto,
  type ProjectId,
} from '@10db/contracts';
import { notifications } from '@mantine/notifications';
import { notificationClicks } from './notification-clicks';
import { markAllPassNotificationsActed } from './notify-pass';
import { canNotify } from './tauri';

// When 10db finishes working out a project's app, the builder hears once: a Mantine toast while the window is
// in front, a macOS notification when it is not, and nothing while that project's checklist is on screen. A
// click opens the project's start page at the proof or the failing row.

const clicks = notificationClicks<ProjectId>();
let opener: (projectId: ProjectId) => void = () => undefined;

/** The projects whose checklist is drawn now; the count lets two views of one project overlap. */
const onScreen = new Map<ProjectId, number>();

/** Marks a project's checklist as on screen until the returned function is called. */
export function showChecklist(projectId: ProjectId): () => void {
  onScreen.set(projectId, (onScreen.get(projectId) ?? 0) + 1);
  return () => {
    const left = (onScreen.get(projectId) ?? 1) - 1;
    if (left <= 0) onScreen.delete(projectId);
    else onScreen.set(projectId, left);
  };
}

/**
 * Registers what a click on an onboarding notification or toast does, for as long as the app is mounted; the
 * returned function removes it. The native listener is a no-op in a browser, where only the toast clicks.
 */
export function listenForOnboardingClicks(onClick: (projectId: ProjectId) => void): () => void {
  opener = onClick;
  const stop = clicks.listen((projectId) => {
    markAllPassNotificationsActed();
    onClick(projectId);
  });
  return () => {
    opener = () => undefined;
    stop();
  };
}

/** What a run's end says: a title and a line, in the Inbox item's words. */
export function onboardingEndedWords(
  run: OnboardingRunDto,
  projectName: string,
): { readonly title: string; readonly body: string } | null {
  switch (run.state) {
    case OnboardingState.Proved:
      return {
        title: `${projectName}'s app is set up`,
        body: 'The signed-in picture of its first page is ready to see.',
      };
    case OnboardingState.Committed:
      return {
        title: `${projectName}'s app is set up`,
        body: 'Its 10db.json is committed.',
      };
    case OnboardingState.Failed:
      // A run the builder stopped needs no telling.
      if (run.failure?.stopReason === OnboardingStopReason.ByYou) return null;
      return {
        title: `Setting up ${projectName}'s app failed`,
        body: run.failure?.sentence ?? 'A step failed.',
      };
    case OnboardingState.Noticing:
    case OnboardingState.Proving:
    case OnboardingState.Repairing:
    case OnboardingState.NoApp:
      return null;
  }
}

/**
 * Says a run ended: a toast while the window is in front (not while this project's checklist is drawn), else a
 * macOS notification once the click listener is registered.
 */
export async function notifyOnboardingEnded(
  run: OnboardingRunDto,
  projectName: string,
): Promise<void> {
  const words = onboardingEndedWords(run, projectName);
  if (words === null) return;
  if (document.hasFocus()) {
    if (onScreen.has(run.projectId)) return;
    notifications.show({
      title: words.title,
      message: words.body,
      color: run.state === OnboardingState.Failed ? 'red' : 'green',
      autoClose: 10_000,
      style: { cursor: 'pointer' },
      onClick: () => {
        opener(run.projectId);
      },
    });
    return;
  }
  if (!(await clicks.ready()) || !(await canNotify())) return;
  clicks.send(run.projectId, words);
}
