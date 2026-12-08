import { useEffect } from 'react';
import { useDaemon } from '../daemon/provider';
import { previewAvailable, previewCopies } from '../desktop/preview';

/** How often the copies that Preview windows show are reported. */
const BEAT_EVERY_MS = 60_000;

/**
 * Tells the daemon once a minute which copies' apps the open Preview windows show, so an app someone is looking
 * at is not stopped for idleness. The daemon ends a window's claim a little after the reports stop.
 */
export function usePreviewBeat(): void {
  const { client } = useDaemon();
  useEffect(() => {
    if (!previewAvailable()) return;
    const beat = (): void => {
      void previewCopies()
        .then(async (copyIds) => {
          if (copyIds.length === 0) return;
          await client['app-runtime'].seen.$post({ json: { copyIds: [...copyIds] } });
        })
        .catch(() => undefined);
    };
    beat();
    const timer = setInterval(beat, BEAT_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [client]);
}
