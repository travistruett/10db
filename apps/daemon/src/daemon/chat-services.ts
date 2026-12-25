import { NotFoundError } from '@10db/contracts';
import { getProject } from '@10db/db';
import type { TakeoverService } from '../takeover';
import type { ApiServices } from '../api';
import {
  patchSessionsSettings,
  sessionsSettings,
  setSessionsSettings,
  ChatArchiveWarning,
  ChatWorkConflict,
  type ChatService,
  type ChatWorkService,
  type TitleRowGit,
} from '../chat';
import type { StateStore } from '../events';
import type { SecondOpinions } from '../second-opinion';
import { startGoalDiscussion } from '../goals';
import { folderView, type FolderHold } from '../folder-hold';
import type { Logger } from '../log';
import type { ChatChanges } from './chat-changes';

// Sessions spec §10: a chat's own routes. Its conversation is served by the conversation routes.

export type ChatApiServices = Pick<
  ApiServices,
  | 'openChats'
  | 'nestedChats'
  | 'recentChats'
  | 'getChat'
  | 'searchChats'
  | 'createChat'
  | 'discussGoal'
  | 'taskDiscussion'
  | 'discussTask'
  | 'cardDiscussion'
  | 'discussCard'
  | 'patchChat'
  | 'archiveChat'
  | 'unarchiveChat'
  | 'showChatPlan'
  | 'chooseChatWork'
  | 'chatWorkState'
  | 'chatChanges'
  | 'chatCommit'
  | 'chatPullRequest'
  | 'chatMerge'
  | 'stopChatWaiting'
  | 'projectFolder'
  | 'chatModels'
  | 'openSecondOpinion'
  | 'getSecondOpinion'
  | 'patchSecondOpinion'
  | 'askSecondOpinion'
  | 'cancelSecondOpinion'
  | 'againSecondOpinion'
  | 'fullAccessPreview'
  | 'sessionsSettings'
  | 'setSessionsSettings'
  | 'patchSessionsSettings'
  | 'openTakeover'
  | 'takeoverCommand'
  | 'handBack'
  | 'takeoverOf'
  | 'takeoverPreview'
>;

export function createChatApiServices(deps: {
  readonly state: StateStore;
  readonly chat: ChatService;
  readonly secondOpinions: SecondOpinions;
  readonly work: ChatWorkService;
  readonly takeover: TakeoverService;
  readonly folderHold: FolderHold;
  /** Runs git in a checkout and answers its stdout: the branch Your folder is on. */
  readonly git: (repo: string, args: readonly string[]) => Promise<string>;
  /** What a session changed, read from its root. */
  readonly changes: ChatChanges;
  /** The title row's git steps. */
  readonly titleRow: TitleRowGit;
  readonly now: () => Date;
  readonly log: Logger;
}): ChatApiServices {
  const { state, chat } = deps;
  return {
    openChats: () => chat.open(),
    nestedChats: (id) => chat.nested(id),
    recentChats: (projectId, limit) => chat.recent(projectId, limit),
    getChat: (id) => chat.get(id),
    searchChats: (query) => chat.search(query),
    createChat: (input) => chat.create(input),
    discussGoal: (goalId) => startGoalDiscussion({ state, chat }, goalId),
    taskDiscussion: (taskId) => ({ chat: chat.taskDiscussion(taskId) }),
    discussTask: (taskId) => chat.discussTask(taskId),
    cardDiscussion: (cardId) => ({ chat: chat.cardDiscussion(cardId) }),
    discussCard: (cardId) => chat.discussCard(cardId),
    patchChat: (id, input) => chat.patch(id, input),
    async archiveChat(id, request) {
      try {
        return { archived: true, chat: await chat.archive(id, request) };
      } catch (error) {
        // More at risk than the builder was told: the fresh list is the answer, and nothing changed.
        if (error instanceof ChatArchiveWarning) return { archived: false, preview: error.preview };
        throw error;
      }
    },
    unarchiveChat: (id) => chat.unarchive(id),
    showChatPlan: (id) => chat.showPlan(id),
    async chooseChatWork(id, choice) {
      try {
        return { settled: true, work: await deps.work.choose(id, choice.place) };
      } catch (error) {
        // A choice that lost answers with the state that won, which the bar shows.
        if (error instanceof ChatWorkConflict && error.work !== null)
          return { settled: false, work: error.work };
        throw error;
      }
    },
    chatWorkState: (id, signal) => deps.work.state(id, signal),
    chatChanges: (id) => deps.changes(id),
    chatCommit: (id, request, signal) => deps.titleRow.commit(id, request, signal),
    chatPullRequest: (id, signal) => deps.titleRow.openPullRequest(id, signal),
    chatMerge: (id, signal) => deps.titleRow.merge(id, signal),
    stopChatWaiting(id) {
      chat.stopWaiting(id);
      return chat.get(id);
    },
    async projectFolder(projectId) {
      const project = getProject(state.db, projectId);
      let branch: string | null = null;
      try {
        branch = (
          await deps.git(project.repoPath, ['symbolic-ref', '--short', '-q', 'HEAD'])
        ).trim();
      } catch (error) {
        // A detached HEAD or an unreadable repository has no branch to show; the holders still do.
        deps.log.debug({ err: error, projectId }, 'Your folder is on no branch');
      }
      return folderView(
        projectId,
        branch === '' ? null : branch,
        deps.folderHold.holders(projectId),
      );
    },
    chatModels: (projectId, accountId) => chat.models(projectId, accountId),
    openSecondOpinion: (chatId) => deps.secondOpinions.openDraft(chatId),
    getSecondOpinion: (id) => deps.secondOpinions.get(id),
    patchSecondOpinion: (id, patch) => deps.secondOpinions.edit(id, patch),
    askSecondOpinion: (id) => deps.secondOpinions.ask(id),
    cancelSecondOpinion: (id) => deps.secondOpinions.cancel(id),
    againSecondOpinion: (id, question) => deps.secondOpinions.again(id, question),
    fullAccessPreview: (id) => chat.fullAccessPreview(id),
    sessionsSettings: () => sessionsSettings(state.db),
    setSessionsSettings: (input) => setSessionsSettings(state, input),
    patchSessionsSettings: (input) => patchSessionsSettings(state, input),
    openTakeover: (id, ask) => deps.takeover.open(id, ask),
    takeoverCommand: (id) => deps.takeover.command(id),
    handBack: (id) => deps.takeover.handBack(id),
    takeoverOf(id) {
      const found = deps.takeover.takeoverOf(id);
      if (found === null) throw new NotFoundError('Takeover', id);
      return found;
    },
    takeoverPreview: (id) => deps.takeover.preview(id),
  };
}
