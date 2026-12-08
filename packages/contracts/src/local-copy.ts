import { z } from 'zod';
import { slugOf } from './git-names';
import { BatchId } from './ids';

/** A git object id: 40 hex digits (SHA-1) or 64 (SHA-256); it reaches git's argv. */
const ObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

const Timestamp = z.iso.datetime();

/** Where a separate copy's landing stands; the journal row writes each step before it acts. */
export const CopyStep = {
  /** Started but not cut: the project's copies at work fill its Most Tasks at Once, or admission is held, so this one waits its turn. */
  Queued: 'queued',
  Open: 'open',
  Merging: 'merging',
  Gating: 'gating',
  Gated: 'gated',
  Promoting: 'promoting',
  Landed: 'landed',
  Retiring: 'retiring',
  Retired: 'retired',
} as const;
export type CopyStep = (typeof CopyStep)[keyof typeof CopyStep];

/** Why a landing is paused until the builder's folder or the base changes. */
export const CopyWait = {
  FolderOffBase: 'folder_off_base',
  EditsInTheWay: 'edits_in_the_way',
  IndexLocked: 'index_locked',
  BaseMoving: 'base_moving',
} as const;
export type CopyWait = (typeof CopyWait)[keyof typeof CopyWait];

/** The first 12 hex digits of the SHA-256 of a copy batch's id: safe inside a database name. */
export const CopyId = z
  .string()
  .regex(/^[0-9a-f]{12}$/)
  .brand<'CopyId'>();
export type CopyId = z.infer<typeof CopyId>;

/**
 * Names the separate copy whose databases a command may reach; each copy's command gets its own. It
 * is the copy's id for names and is unset outside a copy; a command tells where it runs from
 * `PLACE_VARIABLE`.
 */
export const COPY_ID_VARIABLE = 'TENDB_COPY_ID';

/** Carries where a command runs, one of `Place`; every command 10db runs for a project has it. */
export const PLACE_VARIABLE = 'TENDB_PLACE';

/** Where a project command runs: the builder's own folder, or a separate copy of it. */
export const Place = { Folder: 'folder', Copy: 'copy' } as const;
export type Place = (typeof Place)[keyof typeof Place];

const COPY_NAME_MAX = 40;

/** A copy's readable name, which a person reads beside what the copy started; safe as a compose project name. */
export const CopyName = z
  .string()
  .max(COPY_NAME_MAX)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .brand<'CopyName'>();
export type CopyName = z.infer<typeof CopyName>;

/** Carries the copy's readable name, beside `COPY_ID_VARIABLE`. */
export const COPY_NAME_VARIABLE = 'TENDB_COPY_NAME';

const PROJECT_PART_MAX = 12;
const TASK_WORDS_MAX = 3;
const OWNER_PART = '-10db-';
const SUFFIX_LENGTH = 4;
/** Where in the copy id the suffix is read from, tried in order until the name is free. */
const SUFFIX_OFFSETS = [0, 4, 8, 1, 2, 3, 5, 6, 7] as const;
/** Words that say nothing about which task a name belongs to. */
const FILLER_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'to',
  'in',
  'on',
  'for',
  'with',
  'is',
]);

/** Every suffix this copy id offers is held by another live copy. */
export class CopyNameTakenError extends Error {
  override readonly name = 'CopyNameTakenError';
}

/** Up to three of the title's words that say something, as many whole ones as fit in `room`. */
function taskWords(title: string, room: number): string {
  const words = slugOf(title, 'task')
    .split('-')
    .filter((word) => !FILLER_WORDS.has(word));
  const [first = 'task', ...rest] = words;
  let part = first.slice(0, room);
  for (const word of rest.slice(0, TASK_WORDS_MAX - 1)) {
    const longer = `${part}-${word}`;
    if (longer.length > room) break;
    part = longer;
  }
  return part;
}

/**
 * `<project>-10db-<words of the task title>-<4 hex of the copy id>`, at most 40 characters, which no
 * name in `taken` equals.
 */
export function copyNameFor(
  copy: { readonly projectName: string; readonly title: string; readonly copyId: CopyId },
  taken: ReadonlySet<string>,
): CopyName {
  const project = slugOf(copy.projectName, 'project').slice(0, PROJECT_PART_MAX).replace(/-+$/, '');
  const room = COPY_NAME_MAX - project.length - OWNER_PART.length - SUFFIX_LENGTH - 1;
  const stem = `${project}${OWNER_PART}${taskWords(copy.title, room)}`;
  for (const offset of SUFFIX_OFFSETS) {
    const name = `${stem}-${copy.copyId.slice(offset, offset + SUFFIX_LENGTH)}`;
    if (!taken.has(name)) return CopyName.parse(name);
  }
  throw new CopyNameTakenError(`every name starting ${stem} is held by a live copy`);
}

/** One copy batch's journal row. A batch is a local copy exactly when it has one. */
export const LocalCopyDto = z.object({
  batchId: BatchId,
  copyId: CopyId,
  step: z.enum(CopyStep),
  /** T, the base tip the step expects. */
  baseTip: ObjectId.nullable(),
  /** C, the commit that lands. */
  candidate: ObjectId.nullable(),
  /** Races with the base so far. */
  attempt: z.number().int(),
  wait: z.enum(CopyWait).nullable(),
  /** The paths or branch the wait's card names. */
  waitDetail: z.array(z.string()).readonly(),
  /** When a timed wait checks again. */
  retryAt: Timestamp.nullable(),
  /** The teardown command, pinned at the cut. */
  teardownCommand: z.string(),
  /** The commit the teardown runs from, set when the batch opens. */
  teardownSha: ObjectId.nullable(),
  updatedAt: Timestamp,
});
export type LocalCopyDto = z.infer<typeof LocalCopyDto>;

/** Why a task whose process runs no review can't work in a separate copy. */
export const COPY_NEEDS_REVIEW =
  "A separate copy lands only after a review, and this task's process runs none: raise its rigor first";
