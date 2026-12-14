import { useEffect } from 'react';
import { useDaemonStatus } from '../../daemon/provider';

/** The start of the daemon that was restarting into a restore, until the next one answers. */
let restartingFrom: string | null = null;

export function noteRestoreRestart(startedAt: string): void {
  restartingFrom = startedAt;
}

/**
 * Reloads the window once 10db is back from a restore. The restored database has an event log of its own,
 * so a window kept from before would miss or repeat events. Mounted in the shell, which outlives the view
 * that asked for the restore.
 */
export function useReloadAfterRestore(): void {
  const status = useDaemonStatus();
  useEffect(() => {
    if (status.kind !== 'connected' || restartingFrom === null) return;
    if (status.startedAt === restartingFrom) return;
    restartingFrom = null;
    window.location.reload();
  }, [status]);
}
