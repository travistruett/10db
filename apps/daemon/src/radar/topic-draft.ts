import {
  ConflictError,
  InvalidError,
  TopicDraftToolInputs,
  TopicDraftToolName,
  TopicState,
  type ChatId,
  type ResearchTopicDto,
  type ResearchTopicId,
  type ResearchProjects,
} from '@10db/contracts';
import {
  draftOfChat,
  getProject,
  patchResearchTopic,
  researchTopicDetail,
  type DbReader,
} from '@10db/db';
import type { StateStore } from '../events';
import { checkReads } from './read-paths';

// New Topic: an optional conversation that helps fill a draft's brief. The two tools it calls are served to the one chat linked
// to the draft; the builder's own edits to the brief go through the same patch, so neither is the only way in.

/**
 * The conversation's first message: fixed words and the draft's id. Its first line is stable so a session can be
 * told apart by it. The builder opens the conversation from a form that is already filled in part or whole, so the
 * assistant reads the draft first and only suggests.
 */
export function topicDraftFirstMessage(draftId: ResearchTopicId): string {
  return [
    'New Topic draft',
    `I am setting up a Radar topic: a standing question that 10db researches on a schedule and reports as what changed. The draft is ${draftId}, and I am filling in its form myself.`,
    [
      'How to help:',
      '- First call get_topic_draft (it needs no arguments) to read the brief as it stands. Never ask about a field that is already filled, including one I set by hand.',
      '- Read the setup of the projects the draft names, as far as it helps: the root instructions file, the manifests, .mcp.json and the folders.',
      '- Reply with at most three short, concrete suggestions as a numbered list: measures, files to read first, sources or a rhythm that fit what I want to stay on top of.',
      '- Write a field with update_topic_draft only after I agree to it in this chat (send only the fields that changed; sources are https links, each primary or lead). Do not write anything I have not agreed to.',
      '- I save the topic myself; do not try to.',
    ].join('\n'),
    'Your tools, by full name: mcp__10db__get_topic_draft, mcp__10db__update_topic_draft. If a tool is not in your list, search for it by that name first (ToolSearch, tool_search).',
  ].join('\n\n');
}

export interface TopicDraftTools {
  [TopicDraftToolName.GetTopicDraft](args: unknown): { draft: ResearchTopicDto };
  [TopicDraftToolName.UpdateTopicDraft](args: unknown): {
    updated: string[];
    draft: ResearchTopicDto;
  };
}

/** The draft linked to the chat; a `draftId` that names another is refused. */
function draftOf(db: DbReader, chatId: ChatId, id: ResearchTopicId | undefined): ResearchTopicDto {
  const linked = id ?? draftOfChat(db, chatId);
  if (linked === null)
    throw new ConflictError('This conversation has no New Topic draft, or it is already saved.');
  const { topic } = researchTopicDetail(db, linked);
  if (topic.state !== TopicState.Draft || topic.chatId !== chatId)
    throw new ConflictError('That draft belongs to another conversation, or is already saved.');
  return topic;
}

/** The draft tools for one chat: each refuses a draft the chat is not linked to. */
export function createTopicDraftTools(state: StateStore, chatId: ChatId): TopicDraftTools {
  return {
    [TopicDraftToolName.GetTopicDraft]: (args) => {
      const { draftId } = TopicDraftToolInputs[TopicDraftToolName.GetTopicDraft].parse(args);
      return { draft: draftOf(state.db, chatId, draftId) };
    },
    [TopicDraftToolName.UpdateTopicDraft]: (args) => {
      const { draftId, fields } =
        TopicDraftToolInputs[TopicDraftToolName.UpdateTopicDraft].parse(args);
      const draft = draftOf(state.db, chatId, draftId);
      checkProjects(state.db, fields);
      state.write((ctx) => patchResearchTopic(ctx, draft.id, fields, undefined));
      return { updated: Object.keys(fields), draft: draftOf(state.db, chatId, draft.id) };
    },
  };
}

/** A brief that names a project 10db does not know, or a read it may not take, is refused, so the agent can fix it. */
export function checkProjects(
  db: DbReader,
  fields: {
    readonly projects?: ResearchProjects | undefined;
    readonly reads?: readonly string[] | undefined;
  },
): void {
  checkReads(fields.reads);
  if (fields.projects === undefined || 'all' in fields.projects) return;
  for (const id of fields.projects.ids) {
    try {
      getProject(db, id);
    } catch {
      throw new InvalidError(`Project ${id} is not one of the builder's projects.`);
    }
  }
}
