import { isDeepStrictEqual } from 'node:util';
import { PROJECT_FILE_MAX_BYTES, PROJECT_FILE_NAME, parseProjectFile } from '@10db/contracts';
import type { ProjectFileActions, ProjectId } from '@10db/contracts';
import type { Git } from '../git';

// The onboarding commit: the draft 10db.json as one commit on the base, kept under `refs/10db/onboarding/<id>`.
// It is a ref only: nothing is pushed or landed in the folder until the builder clicks Commit.

export type BranchGit = Pick<
  Git,
  'fileAt' | 'fileCommit' | 'keepRef' | 'deleteKeptRef' | 'keptRefs'
>;

const AUTHOR = { name: '10db', email: '10db@users.noreply.github.com' } as const;
const MESSAGE = 'chore: add 10db.json';

export const onboardingRef = (projectId: ProjectId): string => `refs/10db/onboarding/${projectId}`;
export const abandonedRef = (projectId: ProjectId, attempt: number): string =>
  `refs/10db/abandoned/onboarding-${projectId}-${String(attempt)}`;

/** The text of the draft as a `10db.json`. */
export function draftFileText(draft: ProjectFileActions): string {
  return `${JSON.stringify({ actions: draft }, null, 2)}\n`;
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
    text: draftFileText(draft),
    author: AUTHOR,
    message: MESSAGE,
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

/** Moves the project's onboarding tip to its abandoned ref and deletes the ref; a project with none is untouched. */
export async function abandonDraftCommit(
  git: Pick<Git, 'keptRefs' | 'keepRef' | 'deleteKeptRef'>,
  repo: string,
  projectId: ProjectId,
  attempt: number,
  tip: string | null,
): Promise<void> {
  const ref = onboardingRef(projectId);
  if ((await git.keptRefs(repo, ref)).length === 0) return;
  if (tip !== null) await git.keepRef(repo, abandonedRef(projectId, attempt), tip);
  await git.deleteKeptRef(repo, ref);
}
