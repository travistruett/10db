import { ChatOriginKind, type ChatOrigin, type ProjectId } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useOpenTask } from './open-session';

/** What the rail's tooltip says of a session started to discuss something. */
export const originWords = (from: ChatOrigin): string =>
  from.kind === ChatOriginKind.Task
    ? `Asked about: ${from.title}`
    : `Radar discussion: ${from.title}`;

/** What the session's menu calls going back to it. */
export const openOriginLabel = (from: ChatOrigin): string =>
  from.kind === ChatOriginKind.Task ? 'Open Task' : 'Open Radar Report';

/** Opens what a session discusses: its task's drawer on the Board, or the Radar report, at the finding when it is one's. */
export function useOpenOrigin(): (from: ChatOrigin, projectId: ProjectId) => void {
  const navigate = useNavigate();
  const openTask = useOpenTask();
  return (from, projectId) => {
    if (from.kind === ChatOriginKind.Task) {
      void openTask({ taskId: from.taskId, projectId });
      return;
    }
    const finding = from.kind === ChatOriginKind.RadarFinding ? from.findingId : null;
    void navigate({
      to: '/radar/runs/$runId',
      params: { runId: from.runId },
      ...(finding === null ? {} : { hash: `finding-${finding}` }),
    });
  };
}
