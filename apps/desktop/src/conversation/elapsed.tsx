import { useEffect, useState } from 'react';

/** The clock in milliseconds, re-read every second, so a running call's time counts up. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/** "7s" under a minute, "1m 12s" under an hour, then "1h 4m": a running clock and a finished turn's length alike. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)}m ${String(seconds % 60)}s`;
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

/**
 * The time since `since` (epoch milliseconds), ticking each second. A leaf of its own, so only the
 * text re-renders and a running subagent's nested rows do not.
 */
export function Elapsed({ since }: { readonly since: number }) {
  return formatElapsed(useNow() - since);
}
