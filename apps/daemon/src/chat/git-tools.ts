import {
  ChatToolInputs,
  ChatToolName,
  ConflictError,
  FolderAsker,
  FolderHolderKind,
  InvalidError,
  RequiredChecksState,
  WorkPlace,
  type ChatId,
  type ConversationId,
  type ProjectId,
} from '@10db/contracts';
import { holderWords, type FolderHold } from '../folder-hold';
import type { Git, NetworkCall } from '../git';
import type { Gh, RequiredChecks } from '../github';
import type { ChatSessionIds } from '../mcp';
import type { ChatLiveSessions } from './live-sessions';
import { chatBranchName, isTenDbBranch, refuseOwnBranch } from './git-names';
import { gitSteps } from './git-steps';
import { readPullRequestChecks, type PullRequestChecks } from './pull-request-checks';

// Sessions spec §7.3: a chat changes git in Your folder through these tools, which run only while its turn
// holds the folder, and never on 10db's branches.

export interface ChatGitToolsDeps {
  readonly git: Pick<
    Git,
    | 'currentBranch'
    | 'makeBranchHere'
    | 'switchBranch'
    | 'pullFastForward'
    | 'fetch'
    | 'updateBranch'
    | 'cancelUpdate'
    | 'commitInFolder'
    | 'push'
    | 'head'
    | 'remoteTrackingCommit'
    | 'pinnedPushUrl'
  >;
  readonly gh: Pick<Gh, 'prCreate' | 'prMerge' | 'prBranches' | 'prStatus' | 'prChecks'>;
  /** A folder of the chat's own, where a pull request's body is written for the call. */
  readonly filesDir: (conversationId: ConversationId) => string;
  readonly folderHold: FolderHold;
  readonly live: ChatLiveSessions;
  readonly repoOf: (projectId: ProjectId) => string;
  /** The project's base branch, which a pull request targets when the call names none. */
  readonly baseBranchOf: (projectId: ProjectId) => string;
  /** The ref update_branch merges: origin's base, or the local one where the project lands locally. */
  readonly baseRefOf: (projectId: ProjectId) => string;
  /** Records the base commit a session's branch now holds, which its own changes are counted from. */
  readonly recordBase: (chatId: ChatId, baseHead: string) => void;
  /** Where the session works, from its row: a branch session runs its tools in its own worktree. */
  readonly placeOf: (chatId: ChatId) => {
    readonly place: WorkPlace | null;
    readonly worktree: string | null;
    /** The branch the session's move made; null for a session that never moved. */
    readonly branch: string | null;
  };
  /** The checkout's secret files as a sandboxed session sees them (absolute): a commit never takes one. */
  readonly secretFilesOf: (repo: string) => Promise<readonly string[]>;
  /** How a fetch is made: in the login environment, bounded in time. */
  readonly net: () => NetworkCall;
  /**
   * A session that has not chosen where to work goes Here and takes the checkout before a push, a pull request
   * or a merge, which the judge has already let through; throws the holder's words when it can't.
   */
  readonly takeHere: (chatId: ChatId) => void;
  /** Drops the branch's cached pull request read, which a push, an open or a merge has made stale. */
  readonly forgetPullRequest: (chatId: ChatId, branch: string) => void;
}

/** What a chat's git tool answers when the turn does not hold Your folder. */
export const gitNeedsFolder = (holder: string): string =>
  `This turn does not have your checkout (${holder}), so it can change no git state. Reading (git status, diff, log) still works.`;

/** What the agent is told of a pull request's checks: each list by name, and what the lists alone don't say. */
function checksAnswer({ url, state, checks, conflicts, blocked }: PullRequestChecks) {
  const names = (list: RequiredChecks['failing']) => list.map((check) => check.name);
  const waiting =
    checks.failing.length + checks.cancelled.length + checks.pending.length === 0 && blocked;
  const note = conflicts
    ? 'The branch conflicts with its base, so GitHub runs no CI on it. Bring the base into the branch first.'
    : checks.state === RequiredChecksState.None
      ? 'No check has reported on the latest commit. CI may not have started, so read again before taking it as passed.'
      : waiting
        ? 'GitHub still holds the merge, and not for a review: a required check may not have reported yet. Read again, and if nothing changes, say GitHub holds it.'
        : undefined;
  return {
    pullRequest: url,
    state,
    failed: names(checks.failing),
    cancelled: names(checks.cancelled),
    running: names(checks.pending),
    passed: names([...(checks.passed ?? [])]),
    ...(note === undefined ? {} : { note }),
  };
}

export function chatGitTools(deps: ChatGitToolsDeps, session: ChatSessionIds) {
  const { projectId, chatId } = session;
  const asker = { kind: FolderAsker.ChatTurn, chatId } as const;

  /** Runs in Your folder only while this session's turn holds it; answers the checkout and who shares it. */
  async function holding(takesHere = false): Promise<{ repo: string; sharedWith: string[] }> {
    if (deps.live.get(session.conversationId, session.sessionId) === null)
      throw new ConflictError('This session has ended, so it changes nothing in your checkout.');
    if (takesHere) deps.takeHere(chatId);
    const { place, worktree } = deps.placeOf(chatId);
    if (place === WorkPlace.Moving) throw new ConflictError('Wait for the move to finish.');
    if (place === WorkPlace.Branch) {
      // The worktree is the session's own: no holder shares it, so there is no hold to take.
      if (worktree === null)
        throw new ConflictError(
          'This session has no worktree now, so it changes no git state until it is reopened.',
        );
      // The agent can switch its worktree to any branch git lets it, so the branch is read each time.
      await refuseOwnBranch(deps.git, worktree, "This session's worktree");
      return { repo: worktree, sharedWith: [] };
    }
    if (!deps.folderHold.holdsTurn(chatId)) {
      const holder =
        deps.folderHold
          .blockers(projectId, asker)
          .map((b) => holderWords(b.holder))
          .join(' and ') || 'something else has it';
      throw new ConflictError(gitNeedsFolder(holder));
    }
    const others = deps.folderHold.holders(projectId, chatId);
    const repo = deps.repoOf(projectId);
    await refuseOwnBranch(deps.git, repo, 'Your checkout');
    return {
      repo,
      sharedWith: others
        .filter((h) => h.kind === FolderHolderKind.ChatTurn)
        .map((h) => holderWords(h)),
    };
  }

  /**
   * The same checks again, run by the git call under the repo lock right before it writes: a stop, a lane's
   * start or an archive can land between the first check and the lock, and a write must not follow it.
   */
  const stillHolding = async (): Promise<void> => {
    await holding();
  };

  /** The checkout, on a branch of the builder's own: not detached, not under 10db/. */
  async function onBranch(takesHere = false): Promise<{ repo: string; branch: string }> {
    const { repo } = await holding(takesHere);
    const branch = await deps.git.currentBranch(repo);
    if (branch === null)
      throw new ConflictError('Your checkout is on no branch (a detached HEAD).');
    return { repo, branch };
  }

  /** The session's worktree while it is on the branch the session's own move made. */
  async function onOwnBranch(): Promise<{ repo: string; branch: string }> {
    const { place, branch: own } = deps.placeOf(chatId);
    if (place !== WorkPlace.Branch || own === null)
      throw new ConflictError(
        'Only a session on a new branch of its own merges the base this way. In the checkout, pull brings the current branch up to date.',
      );
    const { repo } = await holding();
    const branch = await deps.git.currentBranch(repo);
    if (branch !== own)
      throw new ConflictError(
        `This session's worktree is on ${branch ?? 'no branch'}, not on its own branch ${own}, so nothing was merged.`,
      );
    return { repo, branch };
  }

  const steps = gitSteps(deps);
  /** The folder a step runs in, with the same hold check repeated under the repo lock before it writes. */
  const siteOf = (repo: string) => ({ repo, beforeWrite: stillHolding });

  return {
    [ChatToolName.MakeBranch]: async (args: unknown) => {
      const { name } = ChatToolInputs.make_branch.parse(args);
      const branch = chatBranchName(name);
      const { repo } = await holding();
      await deps.git.makeBranchHere(repo, branch, stillHolding);
      return {
        done: true,
        branch,
        note: 'The changes in your checkout came along; nothing was committed.',
      };
    },
    [ChatToolName.SwitchBranch]: async (args: unknown) => {
      const { name } = ChatToolInputs.switch_branch.parse(args);
      const branch = chatBranchName(name);
      const { repo } = await holding();
      await deps.git.switchBranch(repo, branch, stillHolding);
      return { done: true, branch };
    },
    [ChatToolName.Pull]: async (args: unknown) => {
      ChatToolInputs.pull.parse(args);
      const { repo } = await holding();
      return { done: true, ...(await deps.git.pullFastForward(repo, deps.net(), stillHolding)) };
    },
    [ChatToolName.UpdateBranch]: async (args: unknown) => {
      ChatToolInputs.update_branch.parse(args);
      const { repo, branch } = await onOwnBranch();
      const base = deps.baseBranchOf(projectId);
      const from = deps.baseRefOf(projectId);
      if (from.startsWith('refs/remotes/')) await deps.git.fetch(repo, base, deps.net());
      const result = await deps.git.updateBranch(repo, {
        branch,
        from,
        message: `Merge ${base} into ${branch}`,
        beforeWrite: stillHolding,
      });
      if (result.kind === 'conflicts')
        return {
          done: false,
          conflicts: result.paths,
          note: `Nothing is committed yet. Resolve each file: edit out the conflict markers, or delete a file that should go (git status says which side deleted one). Then call commit_changes with no paths to finish the merge, or cancel_update to put ${branch} back as it was. A file you leave exactly as the merge put it, such as a picture, which holds ${branch}'s version, is refused unless you name it in keep.`,
        };
      deps.recordBase(chatId, result.from);
      return result.kind === 'up_to_date'
        ? { done: true, note: `${branch} already has the newest ${base}.` }
        : { done: true, note: `Merged the newest ${base}: ${String(result.files)} files changed.` };
    },
    [ChatToolName.CancelUpdate]: async (args: unknown) => {
      ChatToolInputs.cancel_update.parse(args);
      const { repo, branch } = await onOwnBranch();
      await deps.git.cancelUpdate(repo, { branch, beforeWrite: stillHolding });
      return { done: true, note: `${branch} is as it was before the merge.` };
    },
    [ChatToolName.PushBranch]: async (args: unknown) => {
      ChatToolInputs.push_branch.parse(args);
      const { repo, branch } = await onBranch(true);
      // Never forced: the daemon's push names one fully qualified ref and no option.
      const run = await steps.push(siteOf(repo), branch);
      deps.forgetPullRequest(chatId, branch);
      return { done: true, branch, note: run.output.trim().slice(-500) };
    },
    [ChatToolName.OpenPullRequest]: async (args: unknown) => {
      const input = ChatToolInputs.open_pull_request.parse(args);
      if (input.base !== undefined && isTenDbBranch(input.base))
        throw new InvalidError("A pull request's base is never one of 10db's own branches");
      const { repo, branch } = await onBranch(true);
      const url = await steps.openPullRequest(siteOf(repo), {
        conversationId: session.conversationId,
        branch,
        base: input.base ?? deps.baseBranchOf(projectId),
        title: input.title,
        body: input.body,
      });
      deps.forgetPullRequest(chatId, branch);
      return { done: true, url };
    },
    [ChatToolName.MergePullRequest]: async (args: unknown) => {
      const { number } = ChatToolInputs.merge_pull_request.parse(args);
      const { repo } = await holding(true);
      const url = await steps.mergePullRequest(siteOf(repo), number);
      const branch = await deps.git.currentBranch(repo);
      if (branch !== null) deps.forgetPullRequest(chatId, branch);
      return { done: true, url };
    },
    [ChatToolName.GetPullRequestChecks]: async (args: unknown) => {
      const { number } = ChatToolInputs.get_pull_request_checks.parse(args);
      // A read, so no hold on the folder: only where the session works, for the branch and the repository.
      const { place, worktree } = deps.placeOf(chatId);
      if (number === undefined && place === WorkPlace.Branch && worktree === null)
        throw new ConflictError(
          'This session has no worktree now, so name the pull request by number.',
        );
      const folder =
        place === WorkPlace.Branch && worktree !== null ? worktree : deps.repoOf(projectId);
      const read = await readPullRequestChecks(deps, folder, number ?? null);
      return checksAnswer(read);
    },
    [ChatToolName.CommitChanges]: async (args: unknown) => {
      const input = ChatToolInputs.commit_changes.parse(args);
      const { repo, sharedWith } = await holding();
      const { sha, merged } = await steps.commit(siteOf(repo), {
        message: input.message,
        // An update in the session's own worktree is its to finish; a merge in the checkout is the builder's.
        ...(deps.placeOf(chatId).place === WorkPlace.Branch
          ? { finishesUpdate: { keep: input.keep ?? [] } }
          : {}),
        ...(input.paths === undefined ? {} : { paths: input.paths }),
      });
      if (merged !== undefined) deps.recordBase(chatId, merged);
      return {
        done: true,
        sha,
        // Everything changed in the folder is taken when no path is named, other chats' edits included.
        ...(input.paths === undefined && sharedWith.length > 0
          ? {
              warning: `Your checkout is shared with ${sharedWith.join(' and ')}, so this commit may hold their changes too. Name paths to commit only yours.`,
            }
          : {}),
      };
    },
  };
}
