import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import {
  BrowserToolName,
  CHAT_MOVING,
  ChatToolName,
  JudgeKind,
  ShapeToolName,
  WAITING_FOR_CHOICE,
  WorkPlace,
} from '@10db/contracts';
import {
  editPathOf,
  isEditTool,
  isWithinOnEveryReading,
  realPathReadings,
  runsOutsideSandbox,
  stringField,
  type FileAccessJudge,
} from '../guard';
import type { NotesFolderCheck } from '../projects';
import type { PatchedFile, ShapeVerdict } from '../sessions';
import { closedNotesPart, expandHome } from '../sandbox';
import { judgePlanTool, judgeShapeCall, unofferedAgentModel, type ShapeAccess } from '../shape';
import { PatchHunk } from '../trust';
import { firstChangeOf } from './first-change';
import { CHAT_GIT_REFUSAL, JUDGED_CHAT_TOOL_ASK, JUDGED_CHAT_TOOLS } from './git-rule';

// Sessions spec §7.1, trust line §5: what a chat's PreToolUse hook settles before the judge sees a
// call. A chat reads the project and its pictures, runs commands in its read-only sandbox, searches the
// web where a judge sees each call, launches Claude Code's own agents and calls its own builder tools.
// It edits files only while its turn holds Your folder (`ChatPlace`), on the real path of each file, but for the
// project's notes folder, which it edits at any point of its turn.

const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob']);
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebSearch', 'WebFetch']);
const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
/**
 * Claude Code's own bookkeeping: its to-do list, loading a deferred tool's schema, its own tasks, and
 * a background subagent's hand-back to this session. None touches a file, a command, the network or
 * another session, and a background reviewer that can't hand back never finishes. SendMessage is not
 * one: it can reach other Claude sessions on the Mac and in the cloud.
 */
const HARNESS_TOOLS: ReadonlySet<string> = new Set([
  'SubagentHandback',
  'TodoWrite',
  'ToolSearch',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskUpdate',
  'TaskStop',
  'TaskOutput',
]);
const OWN_PREFIX = 'mcp__10db__';
const CHAT_TOOLS: ReadonlySet<string> = new Set(Object.values(ChatToolName));
const PLAN_TOOLS: ReadonlySet<string> = new Set(Object.values(ShapeToolName));
const BROWSER_TOOLS: ReadonlySet<string> = new Set(Object.values(BrowserToolName));

/**
 * The browser tools a Full access chat's judge reads: its browser reaches any server on this Mac, so loading
 * a page and acting on one can change what the chat never started. A contained chat's reaches only its own.
 */
export const FULL_ACCESS_JUDGED_BROWSER_TOOLS: ReadonlySet<string> = new Set([
  BrowserToolName.Open,
  BrowserToolName.Act,
]);

/** Whether a call, by its full tool name, is one of them. */
export const isJudgedBrowserTool = (toolName: string): boolean =>
  toolName.startsWith(OWN_PREFIX) &&
  FULL_ACCESS_JUDGED_BROWSER_TOOLS.has(toolName.slice(OWN_PREFIX.length));

/**
 * The chat tools that throw work away, send it or speak for the builder, which the session's judge reads. They
 * are not asked about on a card: the hook allows them bare, so auto mode's classifier still sees each one when it
 * is left out of `allowedTools`, and 10db's judge sees it because the fast path settles none of them. Only an
 * `answer_card` that gives the builder's own answer is not: its tool checks it with them (`told-answer.ts`).
 */
export const JUDGE_READ_CHAT_TOOLS: ReadonlySet<string> = new Set([
  ChatToolName.CancelRun,
  ChatToolName.CloseTask,
  ChatToolName.ShipBatch,
  ChatToolName.AbandonBatch,
  ChatToolName.AnswerCard,
]);

/**
 * Why a Full access chat's call to one of them is asked about when 10db's judge can't answer. It is the verdict's
 * reason only: the builder sees the ordinary permission card for the tool, which does not carry it.
 */
export const FULL_ACCESS_BROWSER_ASK =
  "This chat's browser can reach any server on this Mac, and 10db's judge can't read the call right now, so the builder decides.";

const deny = (reason: string): ShapeVerdict => ({ decision: 'deny', reason });
const ALLOW: ShapeVerdict = { decision: 'allow' };

/** What a chat's agent reads when it reaches for a tool that writes with no place to write. */
export const CHAT_WRITES_LATER =
  'This session reads the project and changes nothing in it yet. Say what you would change, and offer to file it as a task.';
/** What a chat on an account with no judge reads when it reaches for the web. */
export const CHAT_NO_WEB =
  "The web needs a judge that sees each call, and this project's account has none yet, so this chat reads the project only.";

/**
 * What a session's guard reads of where it works at each call: the place can change between calls, so each
 * read is live. `root` is the folder its files are judged inside, and `checkout` is the builder's.
 */
export interface ChatPlace {
  /** Null while the session only reads. */
  readonly place: WorkPlace | null;
  /** Whether the chat's turn may write its root now: Here, holding the checkout; a branch, while a turn runs. */
  holds(): boolean;
  /** Whether this is the chat's current session: an older one, or one that has closed, never is. */
  current(): boolean;
  /** Whether this session was opened able to write. */
  readonly writable: boolean;
  /** Who keeps the running turn from holding the checkout, in words; null when nobody does, or no turn runs. */
  heldBy(): string | null;
  /** The folder this session's edits must stay inside. */
  readonly root: string;
  /** The builder's checkout. */
  readonly checkout: string;
  /**
   * The project's notes folder by its real path, the one place outside `root` this session's edits land, or why
   * the one the project names can't be written; null when it names none. Fixed for the session, as its sandbox's
   * grant is.
   */
  readonly notes: NotesFolderCheck | null;
  /** The first change was asked for: records the question and the refused call, and stops the turn. */
  firstChange(call: ChatCall): void;
}

/** What a chat's agent reads when it calls a tool after its turn ended, or from another session. */
export const CHAT_TURN_ENDED =
  'This turn has ended and given your checkout back, so nothing it started may act.';

/** What a chat's agent reads when it edits while another holder has the builder's checkout. */
export const chatFolderInUse = (holder: string): string => `Your checkout is in use by ${holder}.`;

/** Why a call is refused while its session doesn't hold what it writes: who does, or that its turn is over. */
const withoutHold = (folder: ChatPlace): string => {
  const holder = folder.current() ? folder.heldBy() : null;
  return holder === null ? CHAT_TURN_ENDED : chatFolderInUse(holder);
};

/** What a chat's agent reads when it asks to run a command outside the sandbox from a subagent. */
export const CHAT_ONLY_RUNS_OUTSIDE =
  'Only the chat itself runs a command outside the sandbox. Run it inside the sandbox, or say what it needs.';
/** What a chat on its own branch reads when it asks to run a command outside the sandbox. */
export const BRANCH_RUNS_INSIDE =
  "A chat on its own branch runs commands inside its sandbox. To see or picture the app's UI, use 10db's browser_open and browser_screenshot: no other browser starts here. Run anything else inside the sandbox, or say what it needs: the builder can turn on Full access for this chat.";

/** What a turn that opened read-only reads when it asks to run a command outside the sandbox once the checkout is free. */
export const OUTSIDE_NEEDS_A_TURN =
  'This turn opened read-only, because something else held your checkout, so it cannot run a command outside the sandbox. The next turn can.';

/**
 * Why the builder may not be asked about a chat's command outside its sandbox right now, or null when they may. A
 * session that works in the checkout needs its turn to hold it. One with no place yet needs only that nothing keeps
 * a turn out: the builder's yes takes the checkout for it (`UnsandboxedAsk.enter`).
 */
export function outsideSandboxRefusal(folder: ChatPlace): string | null {
  if (folder.place === WorkPlace.Moving) return CHAT_MOVING;
  if (folder.place === WorkPlace.Branch) return BRANCH_RUNS_INSIDE;
  if (folder.place !== WorkPlace.Here) {
    if (!folder.current()) return CHAT_TURN_ENDED;
    const holder = folder.heldBy();
    return holder === null ? null : chatFolderInUse(holder);
  }
  if (folder.holds()) return null;
  // Nothing keeps it out any more, but a turn that opened read-only never took the checkout.
  return !folder.writable && folder.current() && folder.heldBy() === null
    ? OUTSIDE_NEEDS_A_TURN
    : withoutHold(folder);
}

/** The path a file tool names, with `~` read as the home folder and the rest resolved from the call's directory. */
function editedPath(call: ChatCall, access: ShapeAccess): string | null {
  // The field is the tool's own: another field in the same input is never read, as Claude Code reads it.
  const named = editPathOf(call.toolName, call.input);
  if (named === null || named === '') return null;
  return resolve(call.cwd ?? access.checkout, expandHome(named, access.home));
}

/** Why an edit of `path` is refused wherever it lies: git state, a sandbox's files or Claude Code's configuration. */
function editRefusal(path: string, judge: FileAccessJudge): string | null {
  const verdict = judge.write(path);
  if (verdict !== 'ok') return verdict.refuse;
  // A chat has no card for an edit the lane's guard would ask about (a Claude Code configuration path).
  const asked = judge.writeAsk(path);
  return asked === null ? null : `${asked} A chat never edits it.`;
}

/** Where a session's edits may land, said when one is refused for lying elsewhere. */
function whereItWrites({ root, notes }: ChatPlace): string {
  if (notes === null)
    return `It writes in ${root}. For notes kept elsewhere, the builder can name a notes folder in the project's Settings › General.`;
  return notes.why === undefined
    ? `It writes in ${root} and in the project's notes folder, ${notes.folder}.`
    : `It writes in ${root}. The notes folder named in the project's Settings › General can't be used: ${notes.why}`;
}

/** The path an edit names inside the project's notes folder, or null for any other call. */
function notesPathOf(call: ChatCall, access: ShapeAccess, folder: ChatPlace): string | null {
  const notes = folder.notes?.folder;
  if (notes === undefined || !isEditTool(call.toolName)) return null;
  const path = editedPath(call, access);
  // Every reading must land inside: a link or a `..` out of the folder is judged as any other path.
  return path !== null && isWithinOnEveryReading(notes, path) ? path : null;
}

/** What a session reads when its patch would delete or move a note and no judge can read the call. */
const noteTakenUnread = (path: string): string =>
  `10db's judge can't read this patch right now, and git keeps no copy of a note, so the patch may not delete or move ${path}. Use rm or mv in a command instead, which the builder can allow.`;

/** What a session reads when it edits what an agent or an editor would load from the notes folder. */
const notANote = (path: string, name: string): string =>
  `${path} is not a note: an agent or an editor loads ${name} from a folder the builder opens. A chat never writes it there.`;

/**
 * Judges an edit in the notes folder. It changes nothing in the checkout, so it needs no place and no hold, only
 * the chat's current session. The allow to make or change a file is settled: a bare one goes on to auto mode or
 * 10db's judge, which may refuse a write outside the checkout. So what would run once the builder opens the folder
 * is refused here, as written and by real path. A Codex patch can also delete or move a file, and git keeps no
 * copy of a note, so that is the judge's to read and is refused where none can.
 */
function judgeNotesEdit(
  call: ChatCall,
  path: string,
  access: ShapeAccess,
  folder: ChatPlace,
): ShapeVerdict {
  if (!folder.current()) return deny(CHAT_TURN_ENDED);
  const judge = access.commands?.fileAccess;
  if (judge === undefined) return deny(`An edit of ${path} could not be judged.`);
  const refusal = editRefusal(path, judge);
  if (refusal !== null) return deny(refusal);
  const closed = [path, ...realPathReadings(path).paths]
    .map(closedNotesPart)
    .find((name) => name !== null);
  if (closed !== undefined) return deny(notANote(path, closed));
  if (call.hunk === PatchHunk.Delete || call.hunk === PatchHunk.Move)
    return access.judge === JudgeKind.Native || access.judge === JudgeKind.Tendb
      ? ALLOW
      : deny(noteTakenUnread(path));
  return { decision: 'allow', settled: "It edits a file in the project's notes folder." };
}

/** Judges an edit: the root must be writable now, the file inside it, and its real path not git state or protected. */
function judgeEdit(
  call: ChatCall,
  access: ShapeAccess,
  folder: ChatPlace | undefined,
): ShapeVerdict {
  if (folder === undefined) return deny(CHAT_WRITES_LATER);
  if (!folder.holds()) return deny(chatFolderInUse(folder.heldBy() ?? 'something else'));
  // A branch session with no worktree on disk has only the checkout to write in, and never writes there.
  if (folder.place === 'branch' && !folder.writable) return deny(CHAT_WRITES_LATER);
  const judge = access.commands?.fileAccess;
  const path = editedPath(call, access);
  if (judge === undefined || path === null) return deny(`${call.toolName} could not be judged.`);
  try {
    // Every reading must land inside: a link, even a dangling one, is followed through its target.
    if (!isWithinOnEveryReading(folder.root, path)) {
      // A session that moved to its worktree is pointed at the same file there.
      const inCheckout = relative(folder.checkout, path);
      if (
        folder.root !== folder.checkout &&
        inCheckout !== '' &&
        !inCheckout.startsWith('..') &&
        !isAbsolute(inCheckout)
      )
        return deny(
          `This session works in ${folder.root} now. The same file is at ${join(folder.root, inCheckout)}.`,
        );
      return deny(`${path} is outside what this session may write. ${whereItWrites(folder)}`);
    }
    const refusal = editRefusal(path, judge);
    return refusal === null ? ALLOW : deny(refusal);
  } catch {
    return deny(`${path} could not be resolved to one real path; 10db refuses it.`);
  }
}

/** A call as the hook sees it; `agentId` is set inside a subagent. */
export interface ChatCall {
  readonly toolName: string;
  readonly input: unknown;
  readonly agentId?: string | undefined;
  readonly agentType?: string | undefined;
  readonly cwd?: string | undefined;
  /** Every file of the Codex patch this edit is one path of, which a refusal of this path refuses whole. */
  readonly patch?: readonly PatchedFile[] | undefined;
  /** What that patch does to this edit's own file; null or absent for every other call. */
  readonly hunk?: PatchHunk | null | undefined;
}

/** A call to one of 10db's own tools. One that pushes, or opens or merges a pull request, asks on every judge. */
function judgeOwnTool(call: ChatCall): ShapeVerdict {
  const own = call.toolName.slice(OWN_PREFIX.length);
  // Every session has Plan's tools; who calls which is Plan's judge's (`report_finding` only from a reviewer).
  if (PLAN_TOOLS.has(own))
    return judgePlanTool({
      toolName: call.toolName,
      toolInput: call.input,
      agentId: call.agentId,
      agentType: call.agentType,
    });
  // The browser reaches only this Mac's localhost, held by its own proxy. This allow is bare, so a tool a
  // Full access chat leaves out of `allowedTools` still meets its judge.
  if (BROWSER_TOOLS.has(own)) return ALLOW;
  if (!CHAT_TOOLS.has(own)) return deny(`${call.toolName} is not one of this chat's tools.`);
  if (JUDGED_CHAT_TOOLS.has(own)) return { decision: 'ask', reason: JUDGED_CHAT_TOOL_ASK };
  return ALLOW;
}

/**
 * The PreToolUse answer for a chat's call or its subagent's. A subagent of a chat is Claude Code's
 * own, so it reads and runs commands as the chat does.
 */
export function judgeChatCall(
  call: ChatCall,
  access: ShapeAccess,
  folder?: ChatPlace,
): ShapeVerdict {
  const asSession = {
    toolName: call.toolName,
    toolInput: call.input,
    ...(call.cwd === undefined ? {} : { cwd: call.cwd }),
  };
  if (HARNESS_TOOLS.has(call.toolName)) return ALLOW;
  const outside = call.toolName === 'Bash' && runsOutsideSandbox(call.input);
  if (outside && call.agentId !== undefined) return deny(CHAT_ONLY_RUNS_OUTSIDE);
  if (folder !== undefined) {
    // A session that only reads or is being asked where to work keeps no call once the chat has another
    // session (a background agent's, however long it stays warm).
    if ((folder.place === null || folder.place === 'choosing') && !folder.current())
      return deny(CHAT_TURN_ENDED);
    // A session that can write keeps no call while its turn can't write (a background agent's or a job's).
    if (folder.writable && !folder.holds()) return deny(withoutHold(folder));
    // Before the question of where the work happens: a note changes nothing in the project.
    const note = notesPathOf(call, access, folder);
    if (note !== null) return judgeNotesEdit(call, note, access, folder);
    if (folder.place === 'moving' && firstChangeOf(call) !== null) return deny(CHAT_MOVING);
    // The first change asks where the work happens, and is refused until the builder answers.
    if ((folder.place === null || folder.place === 'choosing') && firstChangeOf(call) !== null) {
      folder.firstChange(call);
      return deny(WAITING_FOR_CHOICE);
    }
  }
  if (isEditTool(call.toolName)) return judgeEdit(call, access, folder);
  if (READ_TOOLS.has(call.toolName)) return judgeShapeCall(asSession, access);
  if (outside && folder !== undefined) {
    const refusal = outsideSandboxRefusal(folder);
    if (refusal !== null) return deny(refusal);
  }
  if (call.toolName === 'Bash')
    return judgeShapeCall(asSession, { ...access, gitWriteRefusal: CHAT_GIT_REFUSAL });
  if (WEB_TOOLS.has(call.toolName))
    // Auto mode's classifier sees a native session's web call; on 10db's judge the hook's own judge reads it.
    return access.judge === JudgeKind.Native
      ? judgeShapeCall(asSession, access)
      : access.judge === JudgeKind.Tendb
        ? judgeShapeCall(asSession, { ...access, judge: JudgeKind.Native })
        : deny(CHAT_NO_WEB);
  if (call.toolName === 'Skill') return ALLOW;
  if (AGENT_TOOLS.has(call.toolName)) {
    // `isolation` makes a git worktree of the checkout, a write, or runs the agent out of this hook's sight.
    const isolated =
      typeof call.input === 'object' &&
      call.input !== null &&
      stringField(call.input, 'isolation') !== null;
    if (isolated) return deny('A chat launches its agents in place, with no isolation set.');
    const unoffered = unofferedAgentModel(call.input, access);
    return unoffered === null ? ALLOW : deny(unoffered);
  }
  if (call.toolName.startsWith(OWN_PREFIX)) return judgeOwnTool(call);
  // A tool of an MCP server the session runs goes to the session's judge, as Plan's do.
  if (call.toolName.startsWith('mcp__')) return judgeShapeCall(asSession, access);
  return deny(`${call.toolName} is not a tool this chat uses.`);
}

/**
 * The PreToolUse answer for a Full access chat's call. The chat runs as Claude Code does in a terminal, so
 * only what 10db coordinates is settled here and every other call is a bare allow, which leaves it to Claude
 * Code's own mode (an explicit allow would skip auto mode's checks): 10db's own tools as the chat has them,
 * and an edit inside the chat's root, which needs the folder hold the turn took. A call after the turn gave
 * the hold back is refused whoever makes it, a background agent's included.
 */
export function judgeFullAccessCall(call: ChatCall, root: string, folder: ChatPlace): ShapeVerdict {
  if (HARNESS_TOOLS.has(call.toolName)) return ALLOW;
  if (!folder.holds()) {
    const named = editPathOf(call.toolName, call.input);
    if (named !== null && named !== '') {
      const path = resolve(call.cwd ?? root, expandHome(named, homedir()));
      try {
        if (isWithinOnEveryReading(root, path)) return deny(withoutHold(folder));
      } catch {
        return deny(`${path} could not be resolved to one real path; 10db refuses it.`);
      }
    }
    return deny(withoutHold(folder));
  }
  if (call.toolName.startsWith(OWN_PREFIX)) return judgeOwnTool(call);
  return ALLOW;
}
