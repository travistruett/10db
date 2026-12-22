import { ChatOriginKind, type ChatOrigin } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';

/** What the rail's tooltip says of a Radar discussion. */
export const originWords = (from: ChatOrigin): string => `Radar discussion: ${from.title}`;

/** Opens the Radar report a session came from, at the finding when it is a finding's. */
export function useOpenOrigin(): (from: ChatOrigin) => void {
  const navigate = useNavigate();
  return (from) => {
    const finding = from.kind === ChatOriginKind.RadarFinding ? from.findingId : null;
    void navigate({
      to: '/radar/runs/$runId',
      params: { runId: from.runId },
      ...(finding === null ? {} : { hash: `finding-${finding}` }),
    });
  };
}
