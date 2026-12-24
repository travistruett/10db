import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Provider } from '@10db/contracts';
import {
  CARD_CONSEQUENCE_DETAIL,
  CARD_WHY_DETAIL,
  PermissionChoice,
  QuestionCategory,
  Urgency,
  visibleLine,
  withBrief,
  type CardBrief,
  type ConversationId,
  type InboxOption,
  type ProjectId,
  type RequestReadInput,
  type SessionId,
  type ShapeId,
  type WorkstreamId,
} from '@10db/contracts';
import { listPermissionRules } from '@10db/db';
import type { StateStore } from '../events';
import { matchPermissionRule } from '../permissions';
import {
  expandHome,
  isOnReadList,
  isSandboxPath,
  outsideCopyRefusal,
  readAccess,
  type FileAccessContext,
} from '../sandbox';
import { AGENT_NAME, closedReason } from './card-reason';
import { fitSentence, fitTitle, lastParts } from './card-words';
import { GUARDRAILS_DECISION_DETAIL } from './card-tier';
import { readCardFoldKey, readCardFoldKeyFor } from './read-card-fold';
import type { InboxService } from './service';

// A session asks to read a folder outside its copy by naming it (`request_read`), since a ChatGPT/Codex
// session reads with shell commands and a sandboxed refusal raises no card. The card is the Read card a
// Claude lane's Read tool raises, so Allow for project stores the same project Read rule, which every
// later session's sandbox opens. Nothing waits on it: the session is answered at once and carries on.

/** Whose session asks: a lane's workstream, or a conversation's, which a workstream rule never serves. */
type ReadRequestOwner =
  | {
      readonly workstreamId: WorkstreamId;
      readonly conversationId?: never;
      readonly shapeId?: never;
    }
  | {
      readonly workstreamId: null;
      readonly conversationId: ConversationId;
      readonly shapeId?: ShapeId;
    };

export type ReadRequestContext = ReadRequestOwner & {
  readonly projectId: ProjectId;
  readonly sessionId: SessionId;
  readonly fileAccess: FileAccessContext;
  /** Aborts when the session ends; the card stays until the runs that asked are finished. */
  readonly signal: AbortSignal;
  readonly agent: Provider;
};

/** Answers a session's request at once, raising the builder's card when the path needs one. */
export type ReadRequest = (input: RequestReadInput) => string;

/** Only a rule for the whole project: a running sandbox can't be widened, so allowing once gives nothing. */
const READ_OPTIONS: readonly InboxOption[] = [
  {
    label: PermissionChoice.AllowProject,
    description:
      'Every later task in this project may read it. Tasks already running keep going without it.',
  },
  {
    label: PermissionChoice.Deny,
    description: 'No rule is saved. Tasks carry on without it.',
  },
];

/** What the card opens with: a session wants a folder outside its copy, and only the builder opens it. */
function readBrief(agent: string, path: string, noun: 'file' | 'folder'): CardBrief {
  return {
    happened: fitSentence(
      `${agent} asked for ${lastParts(visibleLine(path))}, outside the project's folder, and went on without it.`,
    ),
    yours: `Allowing it opens that ${noun} to every later session of this project, so only you can decide. It holds your files, not the project's.`,
    did: [
      'Checked it is no protected path and that the sandbox can open it.',
      'Answered the session at once, so it carried on without waiting.',
    ],
    ifLeft: `Closes itself once the task that asked is finished. Nothing waits on it, and later sessions cannot read the ${noun} until you allow it.`,
  };
}

const folderNote = (noun: 'file' | 'folder'): string =>
  noun === 'file'
    ? "Always Allow Here lets every later session of this project read this file; a session already running doesn't gain it."
    : "Always Allow Here lets every later session of this project read everything under this folder; a session already running doesn't gain it.";

const GLOB_CHARACTER = /[*?[\]{}]/;

export function createReadRequest(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  ctx: ReadRequestContext,
): ReadRequest {
  const asked = new Set<string>();
  const owner: ReadRequestOwner =
    ctx.workstreamId === null
      ? {
          workstreamId: null,
          conversationId: ctx.conversationId,
          ...(ctx.shapeId === undefined ? {} : { shapeId: ctx.shapeId }),
        }
      : { workstreamId: ctx.workstreamId };

  return ({ path: spelled, why }) => {
    const { fileAccess } = ctx;
    const path = expandHome(spelled.trim(), fileAccess.home);
    if (!isAbsolute(path))
      return `Not asked: give an absolute path (or one under ~/), not ${spelled}.`;
    if (GLOB_CHARACTER.test(path))
      return 'Not asked: name one folder or file, with no glob characters.';
    if (!existsSync(path)) return `Not asked: ${path} does not exist.`;
    const { access, realPath: real } = readAccess(path, fileAccess, true, fileAccess.checkout);
    switch (access) {
      case 'protected':
      case 'contains-protected':
        return `Not asked: ${path} is or holds a protected path; 10db never lets a session read it. Ask for a narrower folder that holds no secrets or account config.`;
      case 'outside-copy':
        return `Not asked: ${outsideCopyRefusal(path, fileAccess)}`;
      case 'inside':
        return `${path} is in your copy; read it there.`;
      case 'allowed':
        return `${path} is already readable in this session.`;
      case 'ask':
        break;
    }
    // A folder on the read list that holds the checkout's secret is asked about only by a file tool's search.
    if (isOnReadList(real, fileAccess))
      return `${path} is already readable in this session; the project's secret files in it stay closed.`;
    if (!isSandboxPath(real)) return `Not asked: 10db can't open ${real} in a sandbox.`;
    const rules = listPermissionRules(deps.state.db, ctx.projectId, ctx.workstreamId);
    if (
      matchPermissionRule({ toolName: 'Read', input: { file_path: real } }, rules, {
        realPaths: [real],
      })
    )
      return `The builder already allowed ${real} for this project; a later session reads it. Carry on without it here.`;
    if (asked.has(real))
      return `10db already asked the builder about ${real}. Don't ask again or wait: carry on without it.`;
    asked.add(real);
    // What the agent says stays one quoted line with its hidden characters shown, so it can't pass for 10db's words.
    const said = closedReason(visibleLine(why.replace(/\s+/g, ' ').trim()));
    const noun = statSync(real).isDirectory() ? 'folder' : 'file';
    const { answer } = deps.inbox.ask({
      projectId: ctx.projectId,
      ...owner,
      sessionId: ctx.sessionId,
      kind: 'permission',
      title: fitTitle(`Let tasks read ${lastParts(visibleLine(real))}?`),
      // The whole path is what the builder allows, so it is the body, drawn above the answers; what the agent
      // said is a row of its own (`CARD_WHY_DETAIL`).
      body: visibleLine(real),
      options: READ_OPTIONS,
      recommendation: null,
      category: QuestionCategory.Access,
      urgency: Urgency.Normal,
      // The Read card's detail, so the answer stores the Read rule a Claude lane's card stores.
      detail: withBrief(
        {
          toolName: 'Read',
          summary: real,
          ...GUARDRAILS_DECISION_DETAIL,
          ...(said === '' ? {} : { [CARD_WHY_DETAIL]: said }),
          [CARD_CONSEQUENCE_DETAIL]: folderNote(noun),
        },
        readBrief(AGENT_NAME[ctx.agent], real, noun),
        READ_OPTIONS,
      ),
      // One card per folder, whatever each session says it needs it for; a path under a folder with an open
      // card joins it, as a Claude lane's Read card does.
      foldKey: readCardFoldKeyFor(deps.state.db, ctx.projectId, [real]) ?? readCardFoldKey(real),
      signal: ctx.signal,
    });
    // Nothing waits on the answer: the card stays after the session ends, until its task is finished.
    void answer.catch(() => undefined);
    return `10db asked the builder to let this project's sessions read ${real}. Don't wait: carry on without it, and say in your handoff what it held up. A later session reads it once they allow it.`;
  };
}
