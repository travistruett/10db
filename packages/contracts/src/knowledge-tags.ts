import { z } from 'zod';
import type { AreaDef } from './entities';

// What a record applies to within its scope: three optional questions. Several answers to one question
// widen it, and answering more than one narrows it. No answer to a question is any.

/** Where in a run of work a session is. No step of a task is outside tasks: a record only for that is kept out of them. */
export const WorkStage = {
  Planning: 'planning',
  Building: 'building',
  Reviewing: 'reviewing',
  OutsideTasks: 'outside_tasks',
} as const;
export type WorkStage = (typeof WorkStage)[keyof typeof WorkStage];

const PART_PATH_MAX = 300;

/** A part of a project: a folder or file of its repository, as a path from the root (`apps/desktop`). */
export const PartPath = z
  .string()
  .trim()
  // Written as a shell or an editor gives it, `./apps/desktop/` is the same place.
  .overwrite((path) => path.replace(/^(?:\.\/+)+/, '').replace(/\/+$/, ''))
  .min(1)
  .max(PART_PATH_MAX)
  .refine(
    (path) => path.split('/').every((name) => name !== '' && name !== '.' && name !== '..'),
    'A part is a path from the top of the repository, such as apps/desktop',
  );
export type PartPath = z.infer<typeof PartPath>;

const MAX_TAGS = 30;
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

export const KnowledgeTags = z.strictObject({
  parts: z
    .array(PartPath)
    .max(MAX_TAGS)
    .default([])
    .describe('Folders or files of the repository it applies to, each with everything under it.'),
  kinds: z
    .array(z.string().trim().min(1).max(40))
    .max(MAX_TAGS)
    .default([])
    .describe('The kinds of work it applies to, by key: ui, security, schema.'),
  stages: z
    .array(z.enum(WorkStage))
    .default([])
    .describe(
      'When it applies: planning, building or reviewing a task, or outside_tasks for sessions the builder runs.',
    ),
});
export type KnowledgeTags = z.output<typeof KnowledgeTags>;

export const NO_TAGS: KnowledgeTags = { parts: [], kinds: [], stages: [] };

/** Whether tags narrow a record at all; one with none applies everywhere in its scope. */
export const hasTags = (tags: KnowledgeTags): boolean =>
  tags.parts.length + tags.kinds.length + tags.stages.length > 0;

/** The tags as they are stored: nothing twice, in one order, and no part that another one already holds. */
export function tidyTags(tags: KnowledgeTags): KnowledgeTags {
  const parts = unique(tags.parts);
  return {
    parts: parts.filter((p) => !parts.some((other) => other !== p && isWithin(p, other))).sort(),
    kinds: unique(tags.kinds).sort(),
    stages: Object.values(WorkStage).filter((stage) => tags.stages.includes(stage)),
  };
}

/** Whether `path` is `part` or below it. */
export const isWithin = (path: string, part: string): boolean =>
  path === part || path.startsWith(`${part}/`);

/** Whether one of two parts holds the other. */
export const partsRelate = (a: string, b: string): boolean => isWithin(a, b) || isWithin(b, a);

/**
 * The folders and files an area's globs start from. An area of the whole repository gives none, and nor
 * does the catch-all, which holds every file no other area does: neither says where the work is.
 */
export function partsOfArea(area: {
  readonly globs: readonly string[];
  readonly catchAll?: boolean | undefined;
}): string[] {
  if (area.catchAll === true || area.globs.includes('**')) return [];
  return unique(
    area.globs.flatMap((glob) => {
      const names = glob.split('/');
      const loose = names.findIndex((name) => /[*?[{]/.test(name));
      const path = (loose === -1 ? names : names.slice(0, loose)).join('/');
      return path === '' ? [] : [path];
    }),
  );
}

/**
 * An area's folders as a record's parts: `partsOfArea`, each kept only when `PartPath` takes it, tidied. None when it
 * holds the whole repository, or more parts than a record can name.
 */
export function partsForArea(area: Pick<AreaDef, 'globs' | 'catchAll'>): PartPath[] {
  const valid = partsOfArea(area).flatMap((path) => {
    const part = PartPath.safeParse(path);
    return part.success ? [part.data] : [];
  });
  const { parts } = tidyTags({ parts: valid, kinds: [], stages: [] });
  return parts.length > MAX_TAGS ? [] : parts;
}

/** One part of a project's tree. */
export const ProjectPart = z.object({
  path: z.string(),
  name: z.string(),
  /** The path of the part it is listed under; null at the top. */
  parent: z.string().nullable(),
  /** Whether it is one file, with nothing to open. */
  file: z.boolean(),
  /** Which of the recent changes touched it, by index, so several parts can be counted together. */
  changes: z.array(z.int()),
});
export type ProjectPart = z.infer<typeof ProjectPart>;

/** A current record as the tree counts it: what it is tagged with, and the parts its area's files start from. */
export const TaggedRecord = z.object({
  kind: z.enum(['decision', 'principle']),
  id: z.string(),
  tags: KnowledgeTags,
  areaParts: z.array(z.string()),
  /** Whether nobody has said yet what it applies to: no tags, no area, and no one who left it that way. */
  untagged: z.boolean(),
  /** Whether its area is one the project no longer has, so that no session gets it. */
  lost: z.boolean(),
});
export type TaggedRecord = z.infer<typeof TaggedRecord>;

/** `GET /projects/:projectId/parts`: the project's tree, and the current records it places. */
export const ProjectPartsDto = z.object({
  parts: z.array(ProjectPart),
  /** How many recent changes the parts' `changes` index. */
  recentChanges: z.int(),
  records: z.array(TaggedRecord),
  /** Parts records name that the repository no longer has: moved, renamed or deleted since. */
  gone: z.array(z.string()),
});
export type ProjectPartsDto = z.infer<typeof ProjectPartsDto>;

/** A folder or file of the repository below the tree's parts, or one a search found. */
export const RepoPath = z.object({ path: z.string(), file: z.boolean() });
export type RepoPath = z.infer<typeof RepoPath>;

/**
 * The query of `GET /projects/:projectId/paths`: what a folder holds that the tree has no part for, or the
 * folders and files whose path holds `q`, the ones named for it first.
 */
export const RepoPathsQuery = z.union([
  z.strictObject({ within: PartPath }),
  z.strictObject({ q: z.string().trim().min(1).max(PART_PATH_MAX) }),
]);
export type RepoPathsQuery = z.infer<typeof RepoPathsQuery>;

export const RepoPathsDto = z.object({
  paths: z.array(RepoPath),
  /** How many more there are than the answer holds. */
  more: z.int().nonnegative(),
});
export type RepoPathsDto = z.infer<typeof RepoPathsDto>;

/** The parts a record names, by its own tags or by its area; none is everywhere in the project. */
export const partsOfRecord = (r: Pick<TaggedRecord, 'tags' | 'areaParts'>): readonly string[] =>
  r.tags.parts.length > 0 ? r.tags.parts : r.areaParts;
