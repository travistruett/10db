// How a brief names the task's attached files (where each is in the session's copy, its size and what it
// is) and its linked ones (where each lives, read in place). One text for Claude and Codex lanes alike:
// the copy is readable in both sandboxes as it is, and both open a link through the same read list.

/** The task's attached files as 10db placed them for this session, or why it could not, and its links. */
export interface AttachmentsBrief {
  readonly placed: readonly {
    /** Where it is, relative to the session's copy. */
    readonly path: string;
    readonly size: number;
    readonly description: string;
  }[];
  /** How many files the task holds, and why none could be placed; null when they were. */
  readonly failed: { readonly count: number; readonly reason: string } | null;
  /** The names of attached files 10db no longer holds, as after a restore onto another Mac. */
  readonly missing?: readonly string[];
  /** The task's linked files and folders, each by its absolute path and what is there as the session starts. */
  readonly links?: readonly { readonly path: string; readonly kind: 'file' | 'folder' | 'gone' }[];
}

const KIB = 1024;
const MIB = 1024 * KIB;

function sizeText(bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`;
  if (bytes < MIB) return `${String(Math.round(bytes / KIB))} KB`;
  return `${(bytes / MIB).toFixed(1)} MB`;
}

function attachedLines(brief: AttachmentsBrief): string[] {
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

function missingLines(missing: readonly string[]): string[] {
  if (missing.length === 0) return [];
  return [
    '',
    `Attached but not on this Mac: ${missing.join(', ')}. 10db no longer holds these files. Go on without them, and say in your handoff which you needed.`,
  ];
}

function linkedLines(links: NonNullable<AttachmentsBrief['links']>): string[] {
  if (links.length === 0) return [];
  const there = links.filter((link) => link.kind !== 'gone');
  const gone = links.filter((link) => link.kind === 'gone');
  return [
    ...(there.length === 0
      ? []
      : [
          '',
          `Linked files: the builder linked these to this task. They live outside your copy and you read them in place, read-only, with no permission to ask for. The builder keeps editing them, so they may have changed since an earlier session: read them again rather than trusting an earlier summary. Never copy them into the repository or commit them.`,
          ...there.map((link) => `- ${link.path} (a ${link.kind})`),
        ]),
    ...(gone.length === 0
      ? []
      : [
          '',
          `Linked but not readable now: the builder linked these too, and nothing readable was there when this session started. Go on without them, and say in your handoff which you needed.`,
          ...gone.map((link) => `- ${link.path}`),
        ]),
  ];
}

/** The brief's lines for the task's attached and linked files; none when it has neither. */
export function attachmentsSection(brief: AttachmentsBrief | undefined): string[] {
  if (brief === undefined) return [];
  return [
    ...attachedLines(brief),
    ...missingLines(brief.missing ?? []),
    ...linkedLines(brief.links ?? []),
  ];
}
