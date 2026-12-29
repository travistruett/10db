import {
  AccountId,
  ACTIVE_STATES,
  Answerer,
  BoardColumnDelete,
  BoardColumnId,
  CHAT_DEFAULT_TITLE,
  ChatGitStep,
  ChatId,
  ConversationFileId,
  EvalSuiteKey,
  GoalId,
  HookHash,
  KindId,
  NotFoundError,
  PassId,
  ProjectId,
  ResearchTopicId,
  ReviewLinkId,
  ReviewLinkState,
  StartEvalSweepBody,
  TaskAttachmentId,
  TaskId,
  TrustGrantId,
  WorkstreamState,
  hookWithoutKeys,
} from '@10db/contracts';
import {
  countTasksInColumn,
  countTasksOfKind,
  getAccountRow,
  getBatch,
  getBoardColumn,
  getChat,
  getGoal,
  getKind,
  getPass,
  getProject,
  getReviewLink,
  getTask,
  getTaskKeptWork,
  listGoalTasks,
  listProjects,
  listReviewLinks,
  listTrustGrants,
  listWorkstreamPlaces,
  type DbReader,
} from '@10db/db';
import {
  refuseHeldMerge,
  refuseYours,
  type ApiServices,
  type AskedCall,
  type AskFirstRoute,
  type RadarRoutes,
  type SelfUpdateServices,
  type WhatGoes,
} from '../api';
import { PassCopyMissingError, passCheckout } from '../delivery';
import { readEvalManifest } from '../evals';
import { GitError, type Git } from '../git';
import { keptRef, pagesAbandoned, readKeptRef } from '../pass';
import { listNetworkHosts } from '../permissions';
import { approvalSettings, refuseEndedApprovals } from './kept-approvals';

export interface WhatGoesDeps {
  readonly db: DbReader;
  readonly git: Git;
  readonly services: Pick<
    ApiServices,
    'chatFiles' | 'chatWorkState' | 'evalLiveBilling' | 'listTaskAttachments' | 'projectTrust'
  >;
  readonly radar: Pick<RadarRoutes, 'topic'>;
  readonly selfUpdate: Pick<SelfUpdateServices, 'selfUpdateStatus'>;
}

const count = (n: number, one: string, many = `${one}s`): string =>
  n === 0 ? `No ${many}` : `${String(n)} ${n === 1 ? one : many}`;

function sizeOf(bytes: number): string {
  if (bytes < 1024) return count(bytes, 'byte');
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

const short = (sha: string): string => sha.slice(0, 7);

/** What a git read answers, or null when git can't say: the line that needs it is left out, never guessed. */
async function known<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof GitError || error instanceof PassCopyMissingError) return null;
    throw error;
  }
}

/**
 * What each action that asks first would take away or set off, as an agent reads it before it goes on
 * (`api/ask-first.ts`). A thing that isn't there is the read's own NotFoundError, and nothing here writes.
 */
export function createWhatGoes(deps: WhatGoesDeps): WhatGoes {
  const { db, git, services } = deps;
  const projectName = (id: ProjectId): string => getProject(db, id).name;

  const link = ({ taskId, name }: { readonly taskId: TaskId; readonly name: string }): string =>
    `The review link of "${getTask(db, taskId).title}" for ${name}`;
  function oneLink(call: AskedCall): string[] {
    const id = ReviewLinkId.parse(call.params['id']);
    const row = getReviewLink(db, id);
    if (row === null) throw new NotFoundError('review link', id);
    return [link(row)];
  }

  const goes: Readonly<
    Record<AskFirstRoute, (call: AskedCall) => readonly string[] | Promise<readonly string[]>>
  > = {
    'POST /accounts/:accountId/archive': ({ params }) => {
      const account = getAccountRow(db, AccountId.parse(params['accountId']));
      const projects = listProjects(db);
      const uses = projects.filter((p) => p.accountId === account.id).length;
      const backup = projects.filter((p) => p.fallbackAccountId === account.id).length;
      return [
        `The account "${account.label}"`,
        ...(account.secretRef === null ? [] : ["Its key in this Mac's Keychain"]),
        uses === 0 ? 'No project uses it' : `${count(uses, 'project')} on it`,
        ...(backup === 0 ? [] : [`${count(backup, 'project')} with it as the backup`]),
      ];
    },
    'DELETE /kinds/:kindId': ({ params }) => {
      const kind = getKind(db, KindId.parse(params['kindId']));
      const now = approvalSettings(db, null);
      refuseEndedApprovals(
        Answerer.Agent,
        now,
        now.map((s) => ({ ...s, kinds: s.kinds.filter((k) => k.id !== kind.id) })),
      );
      const tasks = countTasksOfKind(db, kind.key);
      return [
        `The kind "${kind.label}"`,
        tasks === 0 ? 'No task names it' : `${count(tasks, 'task')} of this kind`,
      ];
    },
    'DELETE /radar/topics/:id': ({ params }) => {
      const { topic, runs } = deps.radar.topic(ResearchTopicId.parse(params['id']));
      return [
        topic.name === '' ? 'A Radar topic with no name yet' : `The Radar topic "${topic.name}"`,
        count(runs.length, 'report'),
        count(topic.actedOn.shown, 'finding'),
      ];
    },
    'POST /board-columns/:columnId/delete': ({ params, body }) => {
      const column = getBoardColumn(db, BoardColumnId.parse(params['columnId']));
      const { moveTasksTo } = BoardColumnDelete.parse(body);
      const to = moveTasksTo === 'planned' ? 'Planned' : getBoardColumn(db, moveTasksTo).name;
      const tasks = countTasksInColumn(db, column.id);
      return [
        `The column "${column.name}"`,
        tasks === 0 ? 'No tasks are in it' : `${count(tasks, 'task')} in it, moved to "${to}"`,
      ];
    },
    'POST /projects/:projectId/archive': ({ params }) => {
      const project = getProject(db, ProjectId.parse(params['projectId']));
      const runs = listWorkstreamPlaces(db, { projectId: project.id, states: ACTIVE_STATES });
      const queued = runs.filter((run) => run.state === WorkstreamState.Queued).length;
      const underWay = runs.length - queued;
      return [
        `The project "${project.name}"`,
        underWay === 0 ? 'No runs under way' : `${count(underWay, 'run')} under way`,
        count(queued, 'queued run'),
      ];
    },
    'POST /review-links/:id/end-sessions': oneLink,
    'DELETE /review-links/:id': oneLink,
    'POST /review-links/revoke-all': () => {
      const open = listReviewLinks(db, null).filter((row) => row.state !== ReviewLinkState.Ended);
      return open.length === 0 ? ['Nothing: no review link is open'] : open.map(link);
    },
    'DELETE /tasks/:taskId/attachments/:attachmentId': ({ params }) => {
      const id = TaskAttachmentId.parse(params['attachmentId']);
      const file = services
        .listTaskAttachments(TaskId.parse(params['taskId']))
        .find((one) => one.id === id);
      if (file === undefined) throw new NotFoundError('attachment', id);
      return [`The file "${file.name}", ${sizeOf(file.size)}`];
    },
    'DELETE /chats/:chatId/files/:fileId': ({ params }) => {
      const id = ConversationFileId.parse(params['fileId']);
      const file = services.chatFiles(ChatId.parse(params['chatId'])).find((one) => one.id === id);
      if (file === undefined) throw new NotFoundError('file', id);
      return [`The file "${file.name}", ${sizeOf(file.size)}`];
    },
    'DELETE /tasks/:taskId/kept-work': async ({ params }) => {
      const task = getTask(db, TaskId.parse(params['taskId']));
      if (getTaskKeptWork(db, task.id) === null)
        return [`Nothing: no work is kept for "${task.title}"`];
      const { repoPath, baseBranch } = getProject(db, task.projectId);
      const sha = await known(() => readKeptRef(git, repoPath, keptRef(task.id)));
      if (sha === null) return [`The work kept for "${task.title}"`];
      const base = `refs/heads/${baseBranch}`;
      const from = await known(() => git.mergeBase(repoPath, base, sha));
      const commits = await known(() => git.countCommits(repoPath, base, sha));
      const diff = from === null ? null : await known(() => git.diffSince(repoPath, from, sha, 0));
      return [
        `The work kept for "${task.title}", at ${short(sha)}`,
        ...(commits === null
          ? []
          : [
              commits === 1
                ? `1 commit that isn't on ${baseBranch}`
                : `${count(commits, 'commit')} that aren't on ${baseBranch}`,
            ]),
        ...(diff === null ? [] : [count(diff.files.length, 'changed file')]),
      ];
    },
    'POST /goals/:goalId/remove-draft': ({ params }) => {
      const goal = getGoal(db, GoalId.parse(params['goalId']));
      return [
        `The draft goal "${goal.title}"`,
        ...listGoalTasks(db, goal.id).map((task) => `The task "${task.title}"`),
      ];
    },
    'POST /passes/:passId/abandon': async ({ params }) => {
      const pass = getPass(db, PassId.parse(params['passId']));
      const { branch } = getBatch(db, pass.batchId);
      const changed = await known(async () => git.changedPaths(passCheckout(db, pass)));
      return [
        `"${pass.name}" in the UI Workbench${branch === null ? '' : `, on ${branch}`}`,
        ...pagesAbandoned(db, pass.id).map((page) => `The page "${page.title}"`),
        ...(changed === null ? [] : [`${count(changed.length, 'uncommitted file')} in its folder`]),
      ];
    },
    'POST /chats/:chatId/merge': async ({ params, signal }) => {
      const chat = getChat(db, ChatId.parse(params['chatId']));
      const project = getProject(db, chat.projectId);
      refuseHeldMerge(Answerer.Agent, project);
      const work = await services.chatWorkState(chat.id, signal);
      const title = chat.title ?? CHAT_DEFAULT_TITLE;
      const into = work.baseBranch ?? project.baseBranch;
      const what =
        work.next === ChatGitStep.Merge && work.pullRequest !== null
          ? `Pull request #${String(work.pullRequest.number)} of "${title}", into ${into}`
          : work.next === ChatGitStep.MergeLocal
            ? `The branch ${work.branch ?? 'of the session'} of "${title}", into ${into}`
            : null;
      return what === null
        ? ['Nothing: this session has no work to merge']
        : [what, count(work.ahead, 'commit')];
    },
    'POST /settings/self-update/install-now': () => {
      const { readyCommit, availableCommit, midSession } = deps.selfUpdate.selfUpdateStatus();
      const version = readyCommit ?? availableCommit;
      if (version === null) return ['Nothing: no update is waiting'];
      const { steps, shapes, waitingOnCard, batches, jobs } = midSession;
      return [
        `10db restarts on the update ${short(version)}`,
        ...steps.map((title) => `The step under way on "${title}"`),
        ...shapes.map(({ title }) => `The turn under way in "${title}"`),
        ...(waitingOnCard === 0 ? [] : [`${count(waitingOnCard, 'run')} waiting for an answer`]),
        ...(batches === 0 ? [] : [`${count(batches, 'batch', 'batches')} being cut or shipped`]),
        ...(jobs === 0 ? [] : [count(jobs, 'delivery job')]),
      ];
    },
    'DELETE /projects/:projectId/trust-grants/:grantId': ({ params }) => {
      const projectId = ProjectId.parse(params['projectId']);
      const id = TrustGrantId.parse(params['grantId']);
      const grant = listTrustGrants(db, projectId).find((one) => one.id === id);
      if (grant === undefined) throw new NotFoundError('grant', id);
      return [`Allowed in "${projectName(projectId)}" from now on: ${grant.target}`];
    },
    'DELETE /projects/:projectId/hook-approvals/:hash': async ({ params }) => {
      const projectId = ProjectId.parse(params['projectId']);
      const hash = HookHash.parse(params['hash']);
      const { approvedHooks } = await services.projectTrust(projectId);
      const hook = approvedHooks.find((one) => one.hash === hash);
      if (hook === undefined) throw new NotFoundError('approved hook', hash);
      const on = hook.matcher === '' ? hook.event : `${hook.event} (${hook.matcher})`;
      return [
        `A ${on} hook that runs in "${projectName(projectId)}"`,
        hookWithoutKeys(hook.summary),
      ];
    },
    'DELETE /projects/:projectId/network-hosts/:host': ({ params }) => {
      const projectId = ProjectId.parse(params['projectId']);
      const host = (params['host'] ?? '').trim().toLowerCase();
      if (!listNetworkHosts(db, projectId).some((one) => one.host === host))
        throw new NotFoundError('network host', host);
      return [`Tasks in "${projectName(projectId)}" can reach ${host}`];
    },
    'POST /projects/:projectId/evals/:suiteKey/sweeps': async ({ params, body }) => {
      const projectId = ProjectId.parse(params['projectId']);
      const suiteKey = EvalSuiteKey.parse(params['suiteKey']);
      const { models, capUsd } = StartEvalSweepBody.parse(body);
      const billing = await services.evalLiveBilling(projectId, suiteKey, undefined);
      // Asked on both calls, so an agent never spends past the cap 10db would set, code or not.
      refuseYours(Answerer.Agent, capUsd > billing.defaultCapUsd ? ['capUsd'] : []);
      const suite = readEvalManifest(db, projectId)?.manifest.suites.find(
        (one) => one.key === suiteKey,
      );
      const payer = billing.accounts.find((account) => account.id === billing.accountId);
      return [
        `Runs of "${suite?.label ?? suiteKey}" on ${models.join(', ')}`,
        payer !== undefined
          ? `Paid by the account "${payer.label}"`
          : billing.provider === null
            ? 'No account pays: it takes no key'
            : 'No account can pay for it',
        `At most $${capUsd.toFixed(2)}`,
      ];
    },
  };
  return async (route, call) => goes[route](call);
}
