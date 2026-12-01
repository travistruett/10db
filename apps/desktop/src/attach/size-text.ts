const KIB = 1024;
const MIB = 1024 * KIB;

/** A file's size as a chip says it: "812 bytes", "34 KB", "1.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`;
  if (bytes < MIB) return `${String(Math.round(bytes / KIB))} KB`;
  return `${(bytes / MIB).toFixed(1)} MB`;
}
