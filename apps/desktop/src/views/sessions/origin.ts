import { ChatOriginKind, type ChatOrigin, type ProjectId } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useOpenCard } from '../inbox/open-card';
import { useOpenTask } from './open-session';

/** What the rail's tooltip says of a session started to discuss something. */
export function originWords(from: ChatOrigin): string {
  switch (from.kind) {
    case ChatOriginKind.Task:
    case ChatOriginKind.InboxCard:
      return `Asked about: ${from.title}`;
    case ChatOriginKind.RadarReport:
    case ChatOriginKind.RadarFinding:
      return `Radar discussion: ${from.title}`;
  }
}

/** What the session's menu calls going back to it. */
export function openOriginLabel(from: ChatOrigin): string {
  switch (from.kind) {
    case ChatOriginKind.Task:
      return 'Open Task';
    case ChatOriginKind.InboxCard:
      return 'Open in Inbox';
    case ChatOriginKind.RadarReport:
    case ChatOriginKind.RadarFinding:
      return 'Open Radar Report';
  }
}

/**
 * Opens what a session discusses: its task's drawer on the Board, its card in the Inbox, or the Radar report, at the
 * finding when it is one's.
 */
export function useOpenOrigin(): (from: ChatOrigin, projectId: ProjectId) => void {
  const navigate = useNavigate();
  const openTask = useOpenTask();
  const openCard = useOpenCard();
  return (from, projectId) => {
    switch (from.kind) {
      case ChatOriginKind.Task:
        void openTask({ taskId: from.taskId, projectId });
        return;
      case ChatOriginKind.InboxCard:
        void openCard(from.cardId);
        return;
      case ChatOriginKind.RadarReport:
      case ChatOriginKind.RadarFinding:
        void navigate({
          to: '/radar/runs/$runId',
          params: { runId: from.runId },
          ...(from.findingId === null ? {} : { hash: `finding-${from.findingId}` }),
        });
    }
  };
}
