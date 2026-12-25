import { z } from 'zod';
import { Title } from './entities';
import { GitObjectName } from './git-names';
import { PassId, TaskId } from './ids';
import { SharedSeq } from './pass-shared';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §7.2, §9.2, §5.4: the
// `data` of the pass events the Workbench follows, beside `pass.changed`.

/** `pass.page_signed_off`: the page's commit (null when nothing landed), its files, and the shared changes landed with it. */
export const PassPageSignedOffData = z.object({
  passId: PassId,
  taskId: TaskId,
  landedSha: GitObjectName.nullable(),
  files: z.array(z.string()),
  sharedLanded: z.array(SharedSeq),
  /** The title this sign-off gave the page's task; absent when it gave none. */
  title: Title.optional(),
});
export type PassPageSignedOffData = z.infer<typeof PassPageSignedOffData>;

/** How a closed pass settled (D22): its branch realigned with the base, moved by the builder, or local. */
export const PassSettledHow = { Merged: 'merged', Local: 'local' } as const;
export type PassSettledHow = (typeof PassSettledHow)[keyof typeof PassSettledHow];
