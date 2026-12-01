// How a brief names the task's attached files: where each is in the session's copy, its size and what it
// is. One text for Claude and Codex lanes alike; the copy is readable in both sandboxes as it is.

/** The task's attached files as 10db placed them for this session, or why it could not. */
export interface AttachmentsBrief {
  readonly placed: readonly {
    /** Where it is, relative to the session's copy. */
    readonly path: string;
    readonly size: number;
    readonly description: string;
  }[];
  /** How many files the task holds, and why none could be placed; null when they were. */
  readonly failed: { readonly count: number; readonly reason: string } | null;
}

const KIB = 1024;
const MIB = 1024 * KIB;

function sizeText(bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`;
  if (bytes < MIB) return `${String(Math.round(bytes / KIB))} KB`;
  return `${(bytes / MIB).toFixed(1)} MB`;
}

/** The brief's lines for the task's attached files; none when it has none. */
export function attachmentsSection(brief: AttachmentsBrief | undefined): string[] {
  if (brief === undefined) return [];
  if (brief.failed !== null)
    return [
      '',
      `This task has ${String(brief.failed.count)} attached file(s), but 10db could not place them in your copy (${brief.failed.reason}). Go on without them, and say in your handoff which you needed.`,
    ];
  if (brief.placed.length === 0) return [];
  return [
    '',
    `Attached files: the builder handed this task these files. Read them where they are, read-only; they are not part of the repository, so never commit, move or copy them into it.`,
    ...brief.placed.map((file) => `- ${file.path} (${sizeText(file.size)}): ${file.description}`),
  ];
}
