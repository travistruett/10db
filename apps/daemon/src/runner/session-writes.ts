import { lstatSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  McpToolName,
  ToolCallKind,
  ToolCallStatus,
  type SessionId,
  type ToolCallView,
} from '@10db/contracts';
import { TENDB_MCP_SERVER } from '../sessions';

/**
 * The 10db tools a session calls that never write a file in its checkout. A commit writes git's
 * objects and index, never the working tree; `ask_human` only waits on the builder. Any other tool,
 * 10db's own included, may write: `install_dependencies`, `merge_base` and `restore_committed` do,
 * and `request_claim` may take a base first.
 */
const NON_WRITING_TENDB_TOOLS: ReadonlySet<string> = new Set([
  McpToolName.Commit,
  McpToolName.CompleteStep,
  McpToolName.WriteHandoff,
  McpToolName.ReportDeviation,
  McpToolName.RecordEvidence,
  McpToolName.GetContext,
  McpToolName.FindKnowledge,
  McpToolName.RecordDecision,
  McpToolName.FileFollowUp,
  McpToolName.Propose,
  McpToolName.AskHuman,
  McpToolName.ReportBlocked,
  McpToolName.WaitOnPrerequisite,
  McpToolName.GetPlanSection,
  McpToolName.GetPlanEntry,
  McpToolName.FindPlanEntries,
  McpToolName.NoteFriction,
]);

/**
 * Whether a session's call may write a file: anything but a denied call, a read, a search, a web
 * fetch or one of 10db's tools that writes none. A call of a kind not named here counts as writing,
 * so a new kind of call only ever widens what is the session's.
 */
export function mayWriteFiles(call: ToolCallView): boolean {
  if (call.status === ToolCallStatus.Denied) return false;
  switch (call.kind) {
    case ToolCallKind.Read:
    case ToolCallKind.Search:
    case ToolCallKind.Web:
      return false;
    case ToolCallKind.Mcp:
      return !(call.server === TENDB_MCP_SERVER && NON_WRITING_TENDB_TOOLS.has(call.tool));
    case ToolCallKind.Command:
    case ToolCallKind.Edit:
    case ToolCallKind.Subagent:
    case ToolCallKind.Other:
      return true;
  }
}

/** Whether a call is 10db's commit tool, reported as no longer running. */
export function isFinishedCommit(call: ToolCallView): boolean {
  return (
    call.kind === ToolCallKind.Mcp &&
    call.server === TENDB_MCP_SERVER &&
    call.tool === McpToolName.Commit &&
    call.status !== ToolCallStatus.Running
  );
}

/**
 * How much earlier than a call's reported start its writes may be stamped: a file system that keeps
 * whole seconds rounds a time down, and an adapter may see a call a moment after it began.
 */
const EARLY_WRITE_MS = 2_000;

/** A stretch of the system clock; `toMs` is null while it lasts. */
interface Span {
  readonly fromMs: number;
  toMs: number | null;
}

/** A call's span, with the files it names as its edit's (relative to the checkout). */
interface CallSpan extends Span {
  readonly edits: readonly string[];
}

/**
 * When one session may have written a file in its checkout, read on the system clock that stamps
 * files' modification times, the clock every adapter stamps its calls with too.
 */
export interface SessionWrites {
  readonly sessionId: SessionId;
  /** Takes each report of one of the session's calls, a running one's and its finish alike. */
  call(view: ToolCallView): void;
  /** Takes whether the session has commands left running, at each change. */
  background(running: boolean): void;
  /** The session and every process it started have ended. */
  end(): void;
  /**
   * Takes the paths (files, or directories holding them) a commit of the run took: an edit before it
   * no longer shows that a later change of one is the run's, until a later edit names it again.
   * Answers them relative to the checkout.
   */
  committed(paths: readonly string[]): string[];
  /** Whether the session may have written `path` (relative to its checkout) last at `writtenMs`. */
  readonly mayHaveWritten: (path: string, writtenMs: number) => boolean;
  /**
   * The files (relative to the checkout) a finished edit of this session or of an earlier one of its
   * run named, since the run's last commit that took each: the paths known to be the run's own work.
   * A file a command wrote is not among them, and neither is anything an earlier process of the
   * daemon saw.
   */
  readonly runEdits: ReadonlySet<string>;
}

/** Whether `path` is one of `taken`, or lies in a directory among them (`''` is the checkout). */
export function takesPath(taken: readonly string[], path: string): boolean {
  return taken.some((entry) => entry === '' || path === entry || path.startsWith(`${entry}/`));
}

/**
 * Follows one session's writes. It may have written a file last modified before it started (that is
 * not its to judge); while one of its calls that may write ran, from the call's own start to when its
 * finish was reported; while commands it left running ran; and any file one of its edits named, up
 * to that edit's finish. At any other time, the time between its last commit and its end included,
 * no process of the session wrote, and once it has ended none does: its processes end with it.
 */
export function createSessionWrites(
  sessionId: SessionId,
  checkout: string,
  now: () => number = Date.now,
  earlierEdits: ReadonlySet<string> = new Set(),
): SessionWrites {
  const startedMs = now();
  const calls = new Map<string, CallSpan>();
  const runEdits = new Set(earlierEdits);
  const left: Span[] = [];
  let endedMs: number | null = null;
  const endOf = (span: Span): number => span.toMs ?? endedMs ?? Number.POSITIVE_INFINITY;
  const covers = (span: Span, writtenMs: number): boolean =>
    writtenMs >= span.fromMs - EARLY_WRITE_MS && writtenMs <= endOf(span);
  const named = (path: string): string => relative(checkout, resolve(checkout, path));
  return {
    sessionId,
    runEdits,
    call(view) {
      if (view.status === ToolCallStatus.Denied) {
        calls.delete(view.id);
        return;
      }
      if (!mayWriteFiles(view)) return;
      const startMs = Date.parse(view.startedAt);
      const edits =
        view.kind === ToolCallKind.Edit
          ? [view.path, view.movePath].flatMap((path) => (path === null ? [] : [named(path)]))
          : [];
      // An edit still running or one that failed has changed nothing yet.
      if (view.status === ToolCallStatus.Done) for (const path of edits) runEdits.add(path);
      calls.set(view.id, {
        fromMs: Math.min(calls.get(view.id)?.fromMs ?? startMs, startMs),
        toMs:
          view.status === ToolCallStatus.Running
            ? null
            : Math.max(startMs + (view.durationMs ?? 0), now()),
        edits,
      });
    },
    background(running) {
      const open = left.at(-1)?.toMs === null ? left.at(-1) : undefined;
      if (running && open === undefined) left.push({ fromMs: now(), toMs: null });
      else if (!running && open !== undefined) open.toMs = now();
    },
    end() {
      endedMs ??= now();
    },
    committed(paths) {
      const taken = paths.map(named);
      for (const path of runEdits) if (takesPath(taken, path)) runEdits.delete(path);
      return taken;
    },
    mayHaveWritten: (path, writtenMs) => {
      if (writtenMs <= startedMs) return true;
      for (const span of calls.values()) {
        if (covers(span, writtenMs)) return true;
        // An edit's own file is its whenever it was stamped, up to the edit's finish.
        if (span.edits.includes(path) && writtenMs <= endOf(span)) return true;
      }
      return left.some((span) => covers(span, writtenMs));
    },
  };
}

/**
 * Splits changed `paths` by when they were last modified: a path the session may have written then
 * (`mayHaveWritten`) is the run's own, any other another writer's. A path that is gone, or that
 * lstat can't read, is counted as the run's own: with no time to compare there is no telling, and it
 * is charged as it always was. lstat never opens the file or follows a link, so a pipe an agent left
 * behind can't stall it. Only the modification time is read, to the whole millisecond the clock
 * gives every call's times in (a write and a call's end in one millisecond compare as at once): the
 * change time moves with extended attributes the system writes.
 */
export function splitByWriter(
  checkout: string,
  paths: readonly string[],
  mayHaveWritten: (path: string, writtenMs: number) => boolean,
): { own: string[]; others: { path: string; writtenMs: number }[] } {
  const own: string[] = [];
  const others: { path: string; writtenMs: number }[] = [];
  for (const path of paths) {
    let writtenMs: number | null;
    try {
      const mtimeMs = lstatSync(join(checkout, path), { throwIfNoEntry: false })?.mtimeMs;
      writtenMs = mtimeMs === undefined ? null : Math.floor(mtimeMs);
    } catch {
      writtenMs = null;
    }
    if (writtenMs === null || mayHaveWritten(path, writtenMs)) own.push(path);
    else others.push({ path, writtenMs });
  }
  return { own, others };
}
