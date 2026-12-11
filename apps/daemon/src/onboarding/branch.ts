import { isDeepStrictEqual } from 'node:util';
import {
  PROJECT_FILE_KEYS,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  parseProjectFile,
} from '@10db/contracts';
import type { ProjectFileActions, ProjectId } from '@10db/contracts';
import { z } from 'zod';
import type { Git } from '../git';

// The onboarding commit: the draft 10db.json as one commit on the base, kept under `refs/10db/onboarding/<id>`.
// It is a ref only: nothing is pushed or landed in the folder until the builder clicks Commit.

const AUTHOR = { name: '10db', email: '10db@users.noreply.github.com' } as const;
export const DRAFT_COMMIT_MESSAGE = 'chore: add 10db.json';

export const onboardingRef = (projectId: ProjectId): string => `refs/10db/onboarding/${projectId}`;
export const abandonedRef = (projectId: ProjectId, attempt: number): string =>
  `refs/10db/abandoned/onboarding-${projectId}-${String(attempt)}`;

/** Where a repair session's branch is put aside when a new session starts from somewhere else. */
export const abandonedLaneRef = (projectId: ProjectId, sha: string): string =>
  `refs/10db/abandoned/work-out-app-${projectId}-${sha.slice(0, 12)}`;

/**
 * The text of the draft as a `10db.json`. Written over the base's own file (`over`), it keeps the other keys the
 * file may hold, such as a `copy` section. A key it may not hold is dropped: it would make what Commit writes
 * unusable, and the same Commit would be offered again.
 */
export function draftFileText(draft: ProjectFileActions, over?: string): string {
  let kept: Record<string, unknown> = {};
  if (over !== undefined) {
    try {
      // The base's file is read from git: only an object's own keys are carried over.
      const parsed = z.record(z.string(), z.unknown()).safeParse(JSON.parse(over));
      if (parsed.success)
        kept = Object.fromEntries(
          Object.entries(parsed.data).filter(([key]) => PROJECT_FILE_KEYS.includes(key)),
        );
    } catch {
      kept = {};
    }
  }
  return `${JSON.stringify({ ...kept, actions: draft }, null, 2)}\n`;
}

/**
 * Makes the draft's commit on `baseSha`, with no ref naming it. The base's own file, unchanged, makes no commit:
 * `changed` is false and `tip` is `baseSha`.
 */
export async function makeDraftCommit(
  git: Pick<Git, 'fileAt' | 'fileCommit'>,
  repo: string,
  baseSha: string,
  draft: ProjectFileActions,
): Promise<{ readonly tip: string; readonly changed: boolean }> {
  const base = await git.fileAt(repo, baseSha, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
  if (base.kind === 'file') {
    const parsed = parseProjectFile(base.text);
    if (parsed.problem === null && isDeepStrictEqual(parsed.actions, draft))
      return { tip: baseSha, changed: false };
  }
  const tip = await git.fileCommit(repo, {
    parent: baseSha,
    path: PROJECT_FILE_NAME,
    text: draftFileText(draft, base.kind === 'file' ? base.text : undefined),
    author: AUTHOR,
    message: DRAFT_COMMIT_MESSAGE,
  });
  return { tip, changed: true };
}

/** Keeps `tip` under the project's onboarding ref. */
export function keepDraftRef(
  git: Pick<Git, 'keepRef'>,
  repo: string,
  projectId: ProjectId,
  tip: string,
): Promise<void> {
  return git.keepRef(repo, onboardingRef(projectId), tip);
}

/**
 * Moves the project's onboarding commit, whatever the ref holds now, to its abandoned ref and deletes the ref; a
 * project with none is untouched.
 */
export async function abandonDraftCommit(
  git: Pick<Git, 'keptRefs' | 'keepRef' | 'deleteKeptRef' | 'commitAt'>,
  repo: string,
  projectId: ProjectId,
  attempt: number,
): Promise<void> {
  const ref = onboardingRef(projectId);
  if ((await git.keptRefs(repo, ref)).length === 0) return;
  await git.keepRef(repo, abandonedRef(projectId, attempt), await git.commitAt(repo, ref));
  await git.deleteKeptRef(repo, ref);
}
