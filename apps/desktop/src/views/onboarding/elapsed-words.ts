/** A step's time as the checklist says it: "3 s", "1 m 12 s", "5 m". */
export function elapsedWords(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${String(minutes)} m` : `${String(minutes)} m ${String(rest)} s`;
}
