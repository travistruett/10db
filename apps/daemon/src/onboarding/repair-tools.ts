import {
  PROJECT_FILE_NAME,
  type ProjectDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { getWorkstreamRow, onboardingProjectOf, type DbReader } from '@10db/db';
import { z } from 'zod';
import type { Git } from '../git';
import { draftProjectFile, type Draft } from './draft-rule';
import { readRepoFacts } from './repo-facts';

// The two MCP tools of an onboarding repair's lane. 10db, not the model, decides that the app is proved: the
// session's word is never taken, only `prove_app`'s own run in a fresh copy.

export const PROVE_APP_TOOL = 'prove_app';
export const CANNOT_WORK_OUT_TOOL = 'cannot_work_out';
export const ProveAppInput = z.strictObject({});
export const CannotWorkOutInput = z.strictObject({
  headline: z
    .string()
    .trim()
    .min(1)
    .refine((text) => text.split(/\s+/).length <= 12, 'At most 12 words'),
  decide: z.string().max(2000).optional(),
  found: z.string().max(2000).default(''),
});
export type CannotWorkOutInput = z.infer<typeof CannotWorkOutInput>;

const PROVE_APP_DESCRIPTION =
  'Prove the app at the commit this branch is at now: 10db starts it in a fresh copy it cuts, signs in, takes a picture of the first page and tears the copy down. Commit your work first. Answers how it went; when it passes, your session ends. A proof can take minutes: if it answers that it is still proving, call it again to wait.';
const CANNOT_WORK_OUT_DESCRIPTION =
  'End the session when no way works. headline: what stopped you, at most 12 words. decide: optional, one question for the builder, only when they have a real choice. found: what you found, shown only under Details. Plain sentences, no commands. Say here if a change to .worktreeinclude or a compose file would have mattered, since copies read those at the base branch.';

/** What the lane's tools hand to the onboarding run they belong to. */
export interface OnboardingToolHost {
  /** The lane's `prove_app`: refuses what can't be proved, proves its HEAD, and on a pass records the proof. */
  proveLane(taskId: TaskId): Promise<string>;
  /** Ends the session with its words; the run fails with them. */
  cannot(taskId: TaskId, input: CannotWorkOutInput): string;
}

/** A tool as the lane endpoint registers it. */
interface LaneTool {
  readonly name: string;
  readonly description: string;
  readonly schema: z.ZodType;
  run(input: unknown): Promise<string>;
}

/** `prove_app` and `cannot_work_out` for the lane of `workstreamId`'s task; none for any other lane. */
export function onboardingTools(
  deps: { readonly db: DbReader; readonly onboarding: OnboardingToolHost },
  workstreamId: WorkstreamId,
): readonly LaneTool[] {
  const { taskId } = getWorkstreamRow(deps.db, workstreamId);
  if (onboardingProjectOf(deps.db, taskId) === null) return [];
  return [
    {
      name: PROVE_APP_TOOL,
      description: PROVE_APP_DESCRIPTION,
      schema: ProveAppInput,
      run: (input) => {
        ProveAppInput.parse(input);
        return deps.onboarding.proveLane(taskId);
      },
    },
    {
      name: CANNOT_WORK_OUT_TOOL,
      description: CANNOT_WORK_OUT_DESCRIPTION,
      schema: CannotWorkOutInput,
      run: (input) =>
        Promise.resolve(deps.onboarding.cannot(taskId, CannotWorkOutInput.parse(input))),
    },
  ];
}

/** What a lane's branch must be before 10db proves it, and what it then proves. */
export type LaneCheck =
  | { readonly ok: true; readonly head: string; readonly draft: Draft }
  | { readonly ok: false; readonly refusal: string };

const SHOWN_PATHS = 8;

/**
 * Whether the lane's HEAD may be proved: its worktree is clean, HEAD descends from the sha the run began at,
 * and its 10db.json parses. The draft is read at HEAD, so the fixed-name guard, the start variant and `noApp`
 * are HEAD's, never the run's earlier ones.
 */
export async function checkLane(
  deps: { readonly git: Pick<Git, 'changedPaths' | 'head' | 'isAncestor' | 'fileAt' | 'filesAt'> },
  project: ProjectDto,
  lane: { readonly folder: string; readonly sha: string },
  signal: AbortSignal,
): Promise<LaneCheck> {
  const dirty = await deps.git.changedPaths(lane.folder);
  if (dirty.length > 0) {
    const shown = dirty.slice(0, SHOWN_PATHS).join(', ');
    return {
      ok: false,
      refusal: `Commit first: the branch has uncommitted changes (${shown}${dirty.length > SHOWN_PATHS ? ', and more' : ''}). ${PROVE_APP_TOOL} proves a commit.`,
    };
  }
  const head = await deps.git.head(lane.folder);
  if (!(await deps.git.isAncestor(project.repoPath, lane.sha, head)))
    return {
      ok: false,
      refusal: `The branch is at ${head.slice(0, 10)}, which does not descend from ${lane.sha.slice(0, 10)}, where this setup began. Work on top of it, without moving the branch off it.`,
    };
  const facts = await readRepoFacts({ git: deps.git }, project, head, signal);
  if (facts.file !== null && facts.file.problem !== null)
    return {
      ok: false,
      refusal: `${PROJECT_FILE_NAME} at ${head.slice(0, 10)} does not parse: ${facts.file.problem}`,
    };
  const draft = draftProjectFile(facts);
  if (draft.noApp)
    return {
      ok: false,
      refusal: `Nothing at ${head.slice(0, 10)} serves pages: name an app command in ${PROJECT_FILE_NAME}.`,
    };
  return { ok: true, head, draft };
}
