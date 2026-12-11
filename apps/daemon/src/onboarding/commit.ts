import {
  ConflictError,
  Delivery,
  OnboardingCommitKind,
  OnboardingState,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  type OnboardingCommit,
  type OnboardingRunDto,
  type ProjectDto,
} from '@10db/contracts';
import type { StateStore } from '../events';
import type { FolderHold } from '../folder-hold';
import { GitNetworkError, GitNetworkFailure, type Git, type NetworkCall } from '../git';
import { githubRepoOf, PrState, type Gh } from '../github';
import type { Clock } from '../clock';
import { landBranchRange } from '../delivery';
import { PROPOSAL_BRANCH, PROPOSAL_TITLE, pushProposal } from '../project-file';
import { DRAFT_COMMIT_MESSAGE, makeDraftCommit } from './branch';
import { readRecord, writeRecord, type OnboardingRecord } from './run-record';

// The builder's click on Commit: the draft 10db.json leaves its ref. A pull-request project gets a branch on
// origin and a pull request; a local-delivery project gets the file landed on its folder's base branch. Nothing
// here runs without that click, and every push is leased against what 10db saw on origin.

export interface CommitDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<
    Git,
    | 'fetch'
    | 'fetchCommit'
    | 'hasCommit'
    | 'remoteTrackingCommit'
    | 'branchTip'
    | 'fileAt'
    | 'fileCommit'
    | 'pinnedPushUrl'
    | 'pushCommitTo'
    | 'originBranchTips'
    | 'parentOf'
    | 'authorNameOf'
    | 'isAncestor'
    | 'filesChangedBetween'
    | 'commitMessagesSince'
    | 'lastChangeTrailer'
    | 'changesMissing'
    | 'landPaths'
  >;
  readonly gh: Pick<Gh, 'prView' | 'prCreate' | 'prEditBody'>;
  readonly folderHold: Pick<FolderHold, 'reserveGitWhenFree' | 'releaseGit'>;
  readonly clock: Clock;
  readonly dataDir: string;
  readonly networkEnv: () => Readonly<Record<string, string>>;
  readonly limits: { readonly networkTimeoutMs: number; readonly pushTimeoutMs: number };
}

/** Said when origin's proposal branch holds commits that are not 10db's. */
export const FOREIGN_BRANCH_SENTENCE = `${PROPOSAL_BRANCH} on origin has commits that aren't 10db's; 10db left it alone.`;

const proposalCommitMessages: readonly string[] = [PROPOSAL_TITLE, DRAFT_COMMIT_MESSAGE];

/** The id a landing in the folder is made under, so a rerun after a restart finds its commit. */
const landingOp = (record: OnboardingRecord): string =>
  `land-onboarding-${record.projectId}-${String(record.attempt)}`;

/** Whether what the run proposes changes `10db.json` and nothing else. */
export function onlyTheFile(record: OnboardingRecord): boolean {
  return record.branchChanges.length === 1 && record.branchChanges[0] === PROJECT_FILE_NAME;
}

/** The name 10db commits under. */
const AUTHOR_NAME = '10db';

/**
 * Whether a commit found at the proposal's branch is 10db's own proposal: one commit by 10db, on a commit of
 * origin's base branch, that changes `10db.json` alone and carries one of the two messages 10db gives it. A
 * branch with anyone's work under the tip is never adopted, so a leased push never drops it.
 */
async function isOwnProposal(
  deps: CommitDeps,
  repo: string,
  base: string,
  tip: string,
  net: NetworkCall,
) {
  if (!(await deps.git.hasCommit(repo, tip))) await deps.git.fetchCommit(repo, tip, net);
  const parent = await deps.git.parentOf(repo, tip);
  const onBase = await deps.git.remoteTrackingCommit(repo, base);
  if (parent === null || onBase === null || !(await deps.git.isAncestor(repo, parent, onBase)))
    return false;
  if ((await deps.git.authorNameOf(repo, tip)) !== AUTHOR_NAME) return false;
  const commits = await deps.git.commitMessagesSince(repo, parent, tip);
  const [only] = commits;
  if (commits.length !== 1 || only === undefined || only.parents.length !== 1) return false;
  if (!proposalCommitMessages.includes(only.message.split('\n')[0]?.trim() ?? '')) return false;
  const changed = await deps.git.filesChangedBetween(repo, parent, tip);
  return changed.length === 1 && changed[0] === PROJECT_FILE_NAME;
}

/** Notes what a commit is about to do, on the record as it is now. */
function savePending(
  deps: CommitDeps,
  record: OnboardingRecord,
  pending: NonNullable<OnboardingRecord['pending']>,
): void {
  const now = readRecord(deps.state.db, record.projectId) ?? record;
  deps.state.write((ctx) => {
    writeRecord(ctx, { ...now, pending });
  });
}

async function commitByPullRequest(
  deps: CommitDeps,
  project: ProjectDto,
  record: OnboardingRecord,
  tip: string,
  signal: AbortSignal,
): Promise<OnboardingCommit> {
  const repo = project.repoPath;
  const base = project.baseBranch;
  const net = (timeoutMs: number): NetworkCall => ({
    env: deps.networkEnv(),
    timeoutMs,
    signal,
  });
  const slug = githubRepoOf(await deps.git.pinnedPushUrl(repo));
  if (slug === null)
    throw new ConflictError(
      'Origin is not on GitHub, so 10db cannot open a pull request for 10db.json.',
    );
  let sha = tip;
  if (onlyTheFile(record)) {
    // The file is made again on origin's base as it is now, so the pull request shows the change and no other.
    await deps.git.fetch(repo, base, net(deps.limits.networkTimeoutMs));
    const parent = await deps.git.remoteTrackingCommit(repo, base);
    if (parent === null)
      throw new ConflictError(`There is no branch ${base} on origin to propose to.`);
    const made = await makeDraftCommit(deps.git, repo, parent, record.draft);
    // Origin's base has the very file already: there is nothing to propose.
    if (!made.changed)
      return {
        kind: OnboardingCommitKind.PullRequest,
        url: null,
        sha: parent,
        at: deps.clock.now().toISOString(),
        merged: true,
      };
    sha = made.tip;
  }
  const file = await deps.git.fileAt(repo, sha, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
  if (file.kind !== 'file') throw new ConflictError('The draft commit holds no 10db.json.');
  const ghNet = net(deps.limits.networkTimeoutMs);
  const originTip =
    (await deps.git.originBranchTips(repo, PROPOSAL_BRANCH, ghNet)).get(PROPOSAL_BRANCH) ?? null;
  const pr = await deps.gh.prView({ repo: slug, ref: PROPOSAL_BRANCH }, ghNet);
  // A branch that holds a commit 10db pushed (its record, a push begun before a restart, a closed pull request's)
  // or an old proposal of its own is leased as it is; anything else is someone's.
  const known = [record.commit?.sha, record.pending?.sha, record.pending?.expect, record.closedSha];
  if (originTip !== null && originTip !== sha && !known.includes(originTip)) {
    if (pr?.state !== PrState.Open || !(await isOwnProposal(deps, repo, base, originTip, ghNet)))
      throw new ConflictError(FOREIGN_BRANCH_SENTENCE);
  }
  savePending(deps, record, { sha, branch: PROPOSAL_BRANCH, expect: originTip });
  const open = pr?.state === PrState.Open ? pr.url : null;
  try {
    if (originTip === sha && open !== null)
      return {
        kind: OnboardingCommitKind.PullRequest,
        url: open,
        sha,
        at: deps.clock.now().toISOString(),
        merged: false,
      };
    const url = await pushProposal(deps, {
      repo,
      slug,
      base,
      sha,
      text: file.text,
      project,
      expect: originTip,
      existing: open,
      alreadyPushed: originTip === sha,
      push: net(deps.limits.pushTimeoutMs),
      gh: ghNet,
    });
    return {
      kind: OnboardingCommitKind.PullRequest,
      url,
      sha,
      at: deps.clock.now().toISOString(),
      merged: false,
    };
  } catch (error) {
    // The lease failed: the branch moved between the look and the push.
    if (error instanceof GitNetworkError && error.kind === GitNetworkFailure.Rejected)
      throw new ConflictError(FOREIGN_BRANCH_SENTENCE);
    throw error;
  }
}

async function commitToFolder(
  deps: CommitDeps,
  project: ProjectDto,
  record: OnboardingRecord,
  tip: string,
  signal: AbortSignal,
): Promise<OnboardingCommit> {
  if (record.sha === null) throw new ConflictError('The proof has no base to land on.');
  const token = await deps.folderHold.reserveGitWhenFree(project.id, 'committing 10db.json', {
    signal,
  });
  try {
    savePending(deps, record, { sha: tip, branch: null, expect: null });
    const landing = await landBranchRange(deps, {
      checkout: project.repoPath,
      lane: { base: project.baseBranch, lane: 'the onboarding commit' },
      range: { base: record.sha, head: tip },
      message: DRAFT_COMMIT_MESSAGE,
      opId: landingOp(record),
    });
    if (landing.kind === 'refused') throw new ConflictError(landing.reason);
    const landed = landing.kind === 'landed';
    return {
      kind: OnboardingCommitKind.Folder,
      url: null,
      // The base already held the file when nothing landed.
      sha: landed ? landing.sha : tip,
      at: deps.clock.now().toISOString(),
      merged: !landed,
    };
  } finally {
    deps.folderHold.releaseGit(token);
  }
}

/**
 * Commits the proved draft as the project's `10db.json`: a pull request on origin for a pull-request project, a
 * landing on the folder's base branch for a local one. A rerun after a restart finds what the first made.
 * Refuses, with a sentence, when origin's `10db/add-10db-json` holds commits that aren't 10db's, or when the base
 * changed the file since the proof.
 */
export async function commitOnboarding(
  deps: CommitDeps,
  project: ProjectDto,
  run: OnboardingRunDto,
  signal: AbortSignal,
): Promise<OnboardingCommit> {
  const record = readRecord(deps.state.db, run.projectId);
  const open =
    record?.commit?.merged === false && record.commit.kind === OnboardingCommitKind.PullRequest;
  if (
    record === null ||
    record.tip === null ||
    !(
      record.state === OnboardingState.Proved ||
      (record.state === OnboardingState.Committed && open)
    )
  )
    throw new ConflictError('There is no proved setup to commit.');
  try {
    return await (project.delivery === Delivery.PullRequest
      ? commitByPullRequest(deps, project, record, record.tip, signal)
      : commitToFolder(deps, project, record, record.tip, signal));
  } catch (error) {
    // Only an interruption leaves a commit pending for a restart to finish; a refusal or a failure waits for the
    // builder's next click. A branch push that may have reached origin stays known as 10db's, so that click
    // leases it rather than refusing it as someone else's.
    const current = readRecord(deps.state.db, record.projectId);
    const pending = current?.pending;
    if (!signal.aborted && current != null && pending != null)
      deps.state.write((ctx) => {
        writeRecord(ctx, {
          ...current,
          pending: null,
          closedSha: pending.branch === null ? current.closedSha : pending.sha,
        });
      });
    throw error;
  }
}
