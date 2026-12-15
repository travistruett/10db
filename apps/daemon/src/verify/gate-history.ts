/** Admission and timeout each read the latest ten passes at the time of their decision. */
export const HISTORY_RUNS = 10;

/** The median duration in milliseconds, or null when no passing run is recorded. */
export function medianDuration(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}
