import {
  DeniedBy,
  EditChange,
  OUTPUT_TAIL_CHARS,
  PREVIEW_CHARS,
  REPORT_CHARS,
  SubagentRunStatus,
  ToolCallStatus,
  cutWhole,
  type LimitName,
  type SubagentRun,
  type ToolCallHunk,
  type ToolCallView,
} from '@10db/contracts';
import { isAbsolute, relative } from 'node:path';
import { z } from 'zod';
import { BEFORE_TEXT_MAX_BYTES, type BeforeText } from './before-text';
import { partialStrings } from './claude-partial-input';
import { EDIT_LINES_CAP, hunksOfTexts, unifiedPatch, type EditHunks } from './hunks';
import { preview, titled, type Common, type UntitledToolCall } from './tool-target';
import { PlanStepStatus, type PlanStep, type SessionEvent } from './types';
import { remember } from './bounded-map';

// Sessions spec §5.2: a Claude Code tool use and its result, as the typed view every card reads.

export interface ClaudeToolUse {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  /** The tool use of the subagent that made this call; null for the session's own. */
  readonly parentId: string | null;
}

/** A tool use that has begun streaming: what its block's start names. */
export type ClaudeToolStart = Pick<ClaudeToolUse, 'id' | 'name' | 'parentId'>;

/** The shortest time between two provisional updates of one call; input deltas can come per token. */
export const PROVISIONAL_UPDATE_MS = 100;

/** The most of a streaming input kept to read its target from; the target leads the input. */
export const PROVISIONAL_INPUT_CHARS = 16_384;

/** Who denied a call and why; `limit` and `soft` only when the judge did. */
export interface ClaudeDenial {
  readonly by: DeniedBy;
  readonly reason: string;
  readonly limit: LimitName | null;
  readonly soft: boolean | null;
}

export interface ClaudeToolResult {
  readonly isError: boolean;
  readonly denial: ClaudeDenial | null;
  /** A string, or content blocks of which only text blocks are read. */
  readonly content: unknown;
  /** The call goes on in the background: a command has no exit code yet. */
  readonly unfinished?: boolean;
}

/** What Claude Code says of a subagent's run: which one, and what it now says about it. */
export interface ClaudeRunReport {
  readonly taskId: string;
  /** The call that started the run; a report may name the run alone. */
  readonly toolUseId?: string | undefined;
  /** The run began, or a resumed one began again. */
  readonly started?: boolean;
  readonly status?: SubagentRunStatus | undefined;
  readonly background?: boolean | undefined;
  readonly durationMs?: number | undefined;
  /** The subagent's own last message. */
  readonly report?: string | undefined;
  /** A line about how it ended, for a background run with no report of its own. */
  readonly summary?: string | undefined;
}

type SubagentView = Extract<ToolCallView, { kind: 'subagent' }>;

const reportOf = (text: string): string | null =>
  text.trim() === '' ? null : cutWhole(text, REPORT_CHARS);

/** The run as a report leaves it; null for news of a run that was never seen to start. */
function nextRun(call: SubagentView, news: ClaudeRunReport, now: Date): SubagentRun | null {
  if (news.started === true)
    return {
      taskId: news.taskId,
      status: SubagentRunStatus.Running,
      background: news.background ?? false,
      durationMs: null,
      report: null,
    };
  const was = call.run;
  if (was?.taskId !== news.taskId) return null;
  const status = news.status ?? was.status;
  const background = news.background ?? was.background;
  const ends = was.status === SubagentRunStatus.Running && status !== SubagentRunStatus.Running;
  return {
    taskId: was.taskId,
    status,
    background,
    durationMs:
      news.durationMs === undefined
        ? ends
          ? Math.max(0, now.getTime() - Date.parse(call.startedAt))
          : was.durationMs
        : Math.round(news.durationMs),
    report:
      news.report === undefined
        ? (was.report ?? (background ? reportOf(news.summary ?? '') : null))
        : reportOf(news.report),
  };
}

const UNREAD: BeforeText = { kind: 'unread' };

// SDK tool input is untyped: each tool's shape is checked loosely, so an added field still passes.
const Text = z.string();
const Path = z.string().min(1);
const BashInput = z.looseObject({
  command: Text,
  description: z.string().optional().catch(undefined),
});
const EditInput = z.looseObject({
  file_path: Path,
  old_string: Text,
  new_string: Text,
  replace_all: z.boolean().optional(),
});
const MultiEditInput = z.looseObject({
  file_path: Path,
  edits: z.array(
    z.looseObject({ old_string: Text, new_string: Text, replace_all: z.boolean().optional() }),
  ),
});
const WriteInput = z.looseObject({ file_path: Path, content: Text });
const NotebookInput = z.looseObject({ notebook_path: Path });
const ReadInput = z.looseObject({
  file_path: Path,
  offset: z.int().nonnegative().optional(),
  limit: z.int().positive().optional(),
});
const SearchInput = z.looseObject({ pattern: Text, path: Path.optional() });
const SubagentInput = z.looseObject({
  // Claude Code lets an agent call name no type, and starts this one then.
  subagent_type: z.string().min(1).default('general-purpose'),
  description: z.string().optional().catch(undefined),
  // Empty while the input streams: the call is a subagent from its block's start.
  prompt: Text.default(''),
  model: z.string().min(1).optional(),
});
const FetchInput = z.looseObject({ url: z.string().min(1) });
const SearchWebInput = z.looseObject({ query: z.string().min(1) });
const TodoInput = z.looseObject({
  todos: z.array(z.looseObject({ content: Text, status: z.enum(PlanStepStatus) })),
});
const TextBlock = z.looseObject({ type: z.literal('text'), text: Text });
const AskInput = z.looseObject({
  questions: z
    .array(
      z.looseObject({
        question: Text,
        options: z.array(z.looseObject({ label: Text })).default([]),
      }),
    )
    .min(1),
});

/** A question with the labels it offered, so the row still says what was offered once answered. */
function askedLine(q: { question: string; options: readonly { label: string }[] }): string {
  return q.options.length === 0
    ? q.question
    : `${q.question} (${q.options.map((o) => o.label).join(' / ')})`;
}

/** The tools whose target's previous text an edit card diffs against. */
const DIFFED = new Set(['Write', 'Edit', 'MultiEdit']);
const FilePathInput = z.looseObject({ file_path: Path });
/** The before-texts kept for calls whose use hasn't been mapped yet. */
const BEFORE_TEXTS_KEPT = 256;

/** The line `needle` starts on in `text`, or 1 when the text is unread or holds no such string. */
function lineOf(text: string | null, needle: string): number {
  if (text === null || needle === '') return 1;
  const at = text.indexOf(needle);
  if (at < 0) return 1;
  let line = 1;
  for (let i = 0; i < at; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * The UTF-8 size of `text` with every `old` replaced by `next`, worked out without building it: an agent's
 * short match and long replacement can multiply a file many times over. Matches are counted as
 * `replaceAll` finds them, left to right and never overlapping.
 */
function replacedBytes(text: string, old: string, next: string): number {
  let count = 0;
  for (let at = text.indexOf(old); at >= 0; at = text.indexOf(old, at + old.length)) count += 1;
  return Buffer.byteLength(text) + count * (Buffer.byteLength(next) - Buffer.byteLength(old));
}

/** One stretch of text an edit changed, from which its whole patch can be made again. */
interface Piece {
  readonly before: string;
  readonly after: string;
  readonly firstLine: number;
}

/** An edit's hunks with the texts they were made from, so a cut edit's whole patch can be kept. */
interface Diffed extends EditHunks {
  readonly pieces: readonly Piece[];
}

function diffed(before: string, after: string, firstLine = 1): Diffed {
  return { ...hunksOfTexts(before, after, firstLine), pieces: [{ before, after, firstLine }] };
}

/**
 * A replace_all edit of `current`, which holds `old`: the whole file diffed when its result fits in `room`
 * bytes, and otherwise only the one replacement, flagged as part of the edit, with the result never built
 * (`after` null).
 */
function replacedOrOne(
  current: string,
  old: string,
  next: string,
  room: number,
): { readonly part: Diffed; readonly after: string | null; readonly bytes: number } {
  const bytes = replacedBytes(current, old, next);
  if (bytes > room)
    return {
      part: { ...diffed(old, next, lineOf(current, old)), truncated: true },
      after: null,
      bytes,
    };
  const after = current.replaceAll(old, () => next);
  return { part: diffed(current, after), after, bytes };
}

/** Several edits' hunks as one: whole edits, in order, while their changed lines fit the cap. */
function joined(parts: readonly Diffed[]): Diffed {
  const hunks: ToolCallHunk[] = [];
  let budget = EDIT_LINES_CAP;
  let full = false;
  let truncated = false;
  for (const part of parts) {
    const changed = part.addedLines + part.removedLines;
    if (full || changed > budget) {
      full = true;
      truncated = true;
      continue;
    }
    budget -= changed;
    truncated ||= part.truncated;
    hunks.push(...part.hunks);
  }
  return {
    hunks,
    addedLines: parts.reduce((sum, p) => sum + p.addedLines, 0),
    removedLines: parts.reduce((sum, p) => sum + p.removedLines, 0),
    truncated,
    pieces: parts.flatMap((p) => p.pieces),
  };
}

/** Takes an edit's whole patch when its hunks were cut. */
type KeepPatch = (patch: string) => void;

function editOf(
  common: Common,
  path: string,
  change: EditChange,
  edit: Diffed,
  keep: KeepPatch,
): UntitledToolCall {
  if (edit.truncated && edit.pieces.length > 0)
    keep(edit.pieces.map((p) => unifiedPatch(p.before, p.after, p.firstLine)).join(''));
  return {
    ...common,
    kind: 'edit',
    path,
    change,
    movePath: null,
    hunks: [...edit.hunks],
    addedLines: edit.addedLines,
    removedLines: edit.removedLines,
    truncated: edit.truncated,
  };
}

function untitled(
  use: ClaudeToolUse,
  common: Common,
  before: (path: string) => BeforeText,
  keep: KeepPatch,
): UntitledToolCall {
  const other: UntitledToolCall = {
    ...common,
    kind: 'other',
    name: use.name,
    inputPreview: preview(use.input),
  };
  switch (use.name) {
    case 'Bash': {
      const input = BashInput.safeParse(use.input);
      if (!input.success) return other;
      const said = cutWhole((input.data.description ?? '').trim(), PREVIEW_CHARS);
      return {
        ...common,
        kind: 'command',
        command: input.data.command,
        description: said === '' ? null : said,
        cwd: null,
        outputTail: '',
        outputBytes: 0,
        exitCode: null,
      };
    }
    case 'Edit': {
      const input = EditInput.safeParse(use.input);
      if (!input.success) return other;
      const { file_path: path, old_string: old, new_string: next } = input.data;
      const read = before(path);
      const current = read.kind === 'text' ? read.text : null;
      // Every occurrence changes under replace_all: the whole file is diffed when its text is known
      // and the result fits the before-text limit; past the limit, or without the text, the one
      // replacement shown is flagged as only part of the edit.
      const part =
        input.data.replace_all !== true || old === ''
          ? diffed(old, next, lineOf(current, old))
          : current?.includes(old) === true
            ? replacedOrOne(current, old, next, BEFORE_TEXT_MAX_BYTES).part
            : { ...diffed(old, next, lineOf(current, old)), truncated: true };
      return editOf(common, path, EditChange.Update, part, keep);
    }
    case 'MultiEdit': {
      const input = MultiEditInput.safeParse(use.input);
      if (!input.success) return other;
      const read = before(input.data.file_path);
      let current = read.kind === 'text' ? read.text : null;
      // The whole-file results the call's replace_all edits build share one before-text limit, so many
      // such edits can't each build a file near it.
      let room = BEFORE_TEXT_MAX_BYTES;
      const parts = input.data.edits.map((edit) => {
        const { old_string: from, new_string: to } = edit;
        if (edit.replace_all === true && from !== '' && current?.includes(from) === true) {
          // Every occurrence changes, as Edit's do; one that doesn't fit leaves the text after it unknown.
          const replaced = replacedOrOne(current, from, to, room);
          if (replaced.after !== null) room -= replaced.bytes;
          current = replaced.after;
          return replaced.part;
        }
        const part = diffed(from, to, lineOf(current, from));
        if (current?.includes(from) === true && from !== '')
          current = current.replace(from, () => to);
        return part;
      });
      return editOf(common, input.data.file_path, EditChange.Update, joined(parts), keep);
    }
    case 'Write': {
      const input = WriteInput.safeParse(use.input);
      if (!input.success) return other;
      const read = before(input.data.file_path);
      const change = read.kind === 'absent' ? EditChange.Add : EditChange.Update;
      // 10db won't read what was there for an unread file, so the whole new file shows as added.
      const was = read.kind === 'text' ? read.text : '';
      return editOf(common, input.data.file_path, change, diffed(was, input.data.content), keep);
    }
    case 'NotebookEdit': {
      const input = NotebookInput.safeParse(use.input);
      if (!input.success) return other;
      return editOf(
        common,
        input.data.notebook_path,
        EditChange.Update,
        {
          hunks: [],
          addedLines: 0,
          removedLines: 0,
          truncated: false,
          pieces: [],
        },
        keep,
      );
    }
    case 'Read': {
      const input = ReadInput.safeParse(use.input);
      if (!input.success) return other;
      const { offset, limit } = input.data;
      return {
        ...common,
        kind: 'read',
        path: input.data.file_path,
        range:
          offset === undefined && limit === undefined
            ? null
            : { offset: offset ?? 0, limit: limit ?? null },
      };
    }
    case 'Grep':
    case 'Glob': {
      const input = SearchInput.safeParse(use.input);
      if (!input.success) return other;
      return {
        ...common,
        kind: 'search',
        pattern: input.data.pattern,
        paths: input.data.path === undefined ? null : [input.data.path],
        matchCount: null,
      };
    }
    case 'Task':
    case 'Agent': {
      const input = SubagentInput.safeParse(use.input);
      if (!input.success) return other;
      const asked = cutWhole((input.data.description ?? '').trim(), PREVIEW_CHARS);
      return {
        ...common,
        kind: 'subagent',
        agent: input.data.subagent_type,
        description: asked === '' ? null : asked,
        promptPreview: input.data.prompt.slice(0, PREVIEW_CHARS),
        model: input.data.model ?? null,
        run: null,
      };
    }
    case 'AskUserQuestion': {
      const input = AskInput.safeParse(use.input);
      if (!input.success) return other;
      return {
        ...other,
        inputPreview: input.data.questions.map(askedLine).join(' · ').slice(0, PREVIEW_CHARS),
      };
    }
    case 'WebFetch': {
      const input = FetchInput.safeParse(use.input);
      if (!input.success) return other;
      return { ...common, kind: 'web', query: null, url: input.data.url };
    }
    case 'WebSearch': {
      const input = SearchWebInput.safeParse(use.input);
      if (!input.success) return other;
      return { ...common, kind: 'web', query: input.data.query, url: null };
    }
    default: {
      if (!use.name.startsWith('mcp__')) return other;
      const rest = use.name.slice('mcp__'.length);
      const split = rest.indexOf('__');
      if (split <= 0 || split + 2 >= rest.length) return other;
      return {
        ...common,
        kind: 'mcp',
        server: rest.slice(0, split),
        tool: rest.slice(split + 2),
        argumentsPreview: preview(use.input),
        resultTail: null,
        error: null,
      };
    }
  }
}

/** A Claude Code tool use as a running call. Pure given `before`, and never throws. */
export function claudeToolCall(
  use: ClaudeToolUse,
  ctx: {
    readonly startedAt: Date;
    readonly before: (path: string) => BeforeText;
    /** Takes an edit's whole patch when its hunks were cut. */
    readonly patch?: (patch: string) => void;
    /** The session's working directory: a path inside it is shown relative to it. */
    readonly cwd?: string;
  },
): ToolCallView {
  const common: Common = {
    id: use.id,
    harnessTool: use.name,
    status: ToolCallStatus.Running,
    startedAt: ctx.startedAt.toISOString(),
    durationMs: null,
    parentId: use.parentId,
    refusal: null,
    deniedBy: null,
    limit: null,
    soft: null,
    failure: null,
  };
  const call = untitled(use, common, ctx.before, ctx.patch ?? (() => undefined));
  return titled(ctx.cwd === undefined ? call : withRelativePaths(call, ctx.cwd));
}

/** `path` relative to `cwd` when it is inside it, else as it is. */
function insideOf(path: string, cwd: string): string {
  if (!isAbsolute(path) || !isAbsolute(cwd)) return path;
  const rel = relative(cwd, path);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? path : rel;
}

/** A file call's paths as the builder knows them: relative to the checkout the session works in. */
function withRelativePaths(call: UntitledToolCall, cwd: string): UntitledToolCall {
  if (call.kind === 'edit')
    return {
      ...call,
      path: insideOf(call.path, cwd),
      movePath: call.movePath === null ? null : insideOf(call.movePath, cwd),
    };
  if (call.kind === 'read') return { ...call, path: insideOf(call.path, cwd) };
  return call;
}

/** A result's text: the string, or its text blocks joined by newlines. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .flatMap((block) => {
      const parsed = TextBlock.safeParse(block);
      return parsed.success ? [parsed.data.text] : [];
    })
    .join('\n');
}

const tail = (text: string): string => text.slice(-OUTPUT_TAIL_CHARS);

/**
 * A Bash call's exit code from its tool result. Claude Code answers a command that exits
 * non-zero as an error result whose text starts with an "Exit code <n>" line; a result that is no error
 * ran to a zero exit. An error result without that line (an interrupt, a timeout) says no code.
 */
function bashExitCode(isError: boolean, text: string): number | null {
  // A command started in the background has not finished: its result says so, and no code yet.
  if (!isError) return text.startsWith('Command running in background') ? null : 0;
  const named = /^Exit code (-?\d+)/.exec(text);
  return named?.[1] === undefined ? null : Number(named[1]);
}

/** The call once its result came back: its status, duration and output. */
export function claudeToolResult(
  call: ToolCallView,
  result: ClaudeToolResult,
  endedAt: Date,
): ToolCallView {
  const denial = result.denial;
  const judged = denial?.by === DeniedBy.Judge;
  const ended = {
    status:
      denial !== null
        ? ToolCallStatus.Denied
        : result.isError
          ? ToolCallStatus.Failed
          : ToolCallStatus.Done,
    durationMs: Math.max(0, endedAt.getTime() - Date.parse(call.startedAt)),
    refusal: denial?.reason ?? null,
    deniedBy: denial?.by ?? null,
    limit: judged ? denial.limit : null,
    soft: judged ? denial.soft : null,
  };
  const text = resultText(result.content);
  switch (call.kind) {
    case 'command':
      return {
        ...call,
        ...ended,
        outputTail: tail(text),
        outputBytes: Buffer.byteLength(text, 'utf8'),
        // A denied call never ran.
        exitCode:
          denial === null && result.unfinished !== true ? bashExitCode(result.isError, text) : null,
      };
    case 'mcp':
      return result.isError
        ? { ...call, ...ended, resultTail: null, error: tail(text) }
        : { ...call, ...ended, resultTail: tail(text), error: null };
    case 'edit':
    case 'read':
    case 'search':
    case 'subagent':
    case 'web':
    case 'other':
      // A failed call's result is its error: kept so its row can say why.
      return { ...call, ...ended, failure: result.isError && denial === null ? tail(text) : null };
  }
}

/** `TodoWrite`'s todos as plan steps, or null when the input isn't that shape. */
export function claudePlanSteps(input: unknown): readonly PlanStep[] | null {
  const parsed = TodoInput.safeParse(input);
  return parsed.success
    ? parsed.data.todos.map((todo) => ({ text: todo.content, status: todo.status }))
    : null;
}

/** The before-texts of calls about to write, read before the tool runs and taken once mapped or ended. */
export interface BeforeTexts {
  capture(toolUseId: string, toolName: string, input: unknown, cwd: string): void;
  take(toolUseId: string): BeforeText;
  /** Whether a capture is kept for the call. */
  has(toolUseId: string): boolean;
  /** Drops the call's capture, taken or not. */
  discard(toolUseId: string): void;
  /** Drops every capture. */
  clear(): void;
}

export function createBeforeTexts(read: (cwd: string, path: string) => BeforeText): BeforeTexts {
  const kept = new Map<string, BeforeText>();
  return {
    capture(toolUseId, toolName, input, cwd) {
      if (!DIFFED.has(toolName)) return;
      const parsed = FilePathInput.safeParse(input);
      if (!parsed.success) return;
      remember(kept, toolUseId, read(cwd, parsed.data.file_path), BEFORE_TEXTS_KEPT);
    },
    take(toolUseId) {
      const text = kept.get(toolUseId) ?? UNREAD;
      kept.delete(toolUseId);
      return text;
    },
    has: (toolUseId) => kept.has(toolUseId),
    discard(toolUseId) {
      kept.delete(toolUseId);
    },
    clear() {
      kept.clear();
    },
  };
}

export interface ClaudeToolCalls {
  /**
   * `TodoWrite` gives its plan; any other tool its running call. A use seen before gives nothing.
   * A call that writes waits for its before-text (`capture`) or its result, whichever comes first,
   * because Claude Code may send the frame before the hook that reads the file.
   */
  use(use: ClaudeToolUse): SessionEvent[];
  /**
   * A tool use whose block has begun streaming: a running call at once, then again as the streamed
   * input names its target. `json` is the input's JSON so far. At most one update per
   * `PROVISIONAL_UPDATE_MS` per call unless `last`, the block's end, which sends what the input
   * named at once; the call's whole `use` replaces it under the same id.
   */
  starting(start: ClaudeToolStart, json: string, last?: boolean): SessionEvent[];
  /**
   * Ends the calls shown for a parent's streaming blocks whose use never came, as a stream that
   * began again leaves them.
   */
  abandon(parentId: string | null): SessionEvent[];
  /**
   * Reads the file a writing call is about to change, in the PreToolUse hook. Gives the call's
   * running view when its use was already waiting for this.
   */
  capture(toolUseId: string, toolName: string, input: unknown, cwd: string): SessionEvent[];
  /** A running call 10db is moving to the background, or (`moved` false) did not move after all. */
  backgrounded(toolUseId: string, moved: boolean): void;
  /** A kept call's final view; nothing for an id never seen or already final. */
  result(toolUseId: string, result: Omit<ClaudeToolResult, 'denial'>): SessionEvent[];
  /**
   * Records who denied a call, for its result. A call whose result already came is corrected at
   * once: its final view again, denied, since Claude Code may report a denial after the result.
   */
  deny(toolUseId: string, denial: ClaudeDenial): SessionEvent[];
  /**
   * A turn ended: the calls that never reported a result are forgotten, except those started in the
   * background and a background subagent's, whose result may come in a later turn. The calls shown
   * while their input streamed, or while they waited for the before-text, whose result never came end
   * failed, except a background subagent's, which still runs.
   */
  turnEnded(): SessionEvent[];
  /**
   * A subagent's run started, changed or ended: its call again with the run on it, marked `later`
   * since the call may have returned and its turn ended long ago. Nothing for a run of no call.
   */
  run(news: ClaudeRunReport): SessionEvent[];
  /**
   * An interrupt is going out. It ends the subagents running now, and Claude Code may report nothing
   * for them.
   */
  interrupting(): void;
  /**
   * The tasks Claude Code now lists as running in the background: a run the interrupt found going that
   * is no longer listed was stopped by it.
   */
  listed(taskIds: ReadonlySet<string>): SessionEvent[];
  /** The session is ending, and takes every run still going with it. */
  stopRuns(): SessionEvent[];
  /** The session ended: nothing is kept. */
  clear(): void;
}

/** The denials kept for results still to come, and the final calls kept for a denial that follows. */
const DENIALS_KEPT = 256;

/**
 * A streaming tool input as a complete one, with what is known of its target and a blank for the
 * rest, so `claudeToolCall` gives the real kind once the target is read and `other` before.
 */
function provisionalInput(name: string, json: string): unknown {
  const fields = partialStrings(json);
  const done = (key: string): string | undefined => {
    const field = fields.get(key);
    return field?.complete === true && field.value !== '' ? field.value : undefined;
  };
  switch (name) {
    case 'Write': {
      const file_path = done('file_path');
      return file_path === undefined ? {} : { file_path, content: '' };
    }
    case 'Edit': {
      const file_path = done('file_path');
      return file_path === undefined ? {} : { file_path, old_string: '', new_string: '' };
    }
    case 'MultiEdit': {
      const file_path = done('file_path');
      return file_path === undefined ? {} : { file_path, edits: [] };
    }
    case 'NotebookEdit': {
      const notebook_path = done('notebook_path');
      return notebook_path === undefined ? {} : { notebook_path };
    }
    case 'Read': {
      const file_path = done('file_path');
      return file_path === undefined ? {} : { file_path };
    }
    case 'Bash': {
      const command = fields.get('command')?.value;
      return command === undefined || command === '' ? {} : { command };
    }
    case 'Grep':
    case 'Glob': {
      const pattern = done('pattern');
      const path = done('path');
      return pattern === undefined ? {} : { pattern, ...(path === undefined ? {} : { path }) };
    }
    case 'WebFetch': {
      const url = done('url');
      return url === undefined ? {} : { url };
    }
    case 'WebSearch': {
      const query = done('query');
      return query === undefined ? {} : { query };
    }
    case 'Task':
    case 'Agent': {
      // Only whole values: a half-streamed type or description would name the wrong thing.
      const description = done('description');
      const subagent_type = done('subagent_type');
      return {
        ...(description === undefined ? {} : { description }),
        ...(subagent_type === undefined ? {} : { subagent_type }),
        prompt: fields.get('prompt')?.value ?? '',
      };
    }
    default:
      return {};
  }
}

const BackgroundInput = z.looseObject({ run_in_background: z.literal(true) });
/** An agent runs in the background unless its input says otherwise. */
const ForegroundInput = z.looseObject({ run_in_background: z.literal(false) });
const AGENT_CALLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

/** One session's tool calls, from each use to its result. */
export function createClaudeToolCalls(deps: {
  now(): Date;
  /** Reads the file a call is about to write, relative to the call's cwd. */
  read(cwd: string, path: string): BeforeText;
  /** The session's working directory, which a call's paths are shown relative to. */
  readonly cwd?: string;
}): ClaudeToolCalls {
  const texts = createBeforeTexts((cwd, path) => deps.read(cwd, path));
  const running = new Map<string, ToolCallView>();
  /** The ids in `running` that were started in the background. */
  const background = new Set<string>();
  /**
   * The agent calls whose subagent runs on past the turn, and the agent calls those subagents make. Kept
   * after the call's own result, which a background agent's gets at once.
   */
  const backgroundAgents = new Set<string>();
  const ofBackgroundAgent = (parentId: string | null): boolean =>
    parentId !== null && backgroundAgents.has(parentId);
  /** Writing calls whose use came before their before-text, with when it came. */
  const waiting = new Map<
    string,
    {
      readonly use: ClaudeToolUse;
      readonly startedAt: Date;
      /** The provisional view shown for it, if one was. */
      readonly shown: ToolCallView | null;
    }
  >();
  const plans = new Set<string>();
  /** Each subagent call as it last was, by call id: its run outlasts its result and its turn. */
  const subagents = new Map<string, SubagentView>();
  /** The call of each run seen to start, by task id. */
  const runs = new Map<string, string>();
  /** The task ids of the runs an interrupt found going. */
  const interrupted = new Set<string>();
  /** Whether the call was made under the agent call `id`, at any depth. */
  const under = (call: ToolCallView, id: string): boolean => {
    for (let up = call.parentId; up !== null; up = subagents.get(up)?.parentId ?? null)
      if (up === id) return true;
    return false;
  };
  /**
   * A run that ended sends no result for a call it was still making, so each ends with it. A command it
   * started in the background may outlive it and is left to report.
   */
  const cutOff = (id: string): SessionEvent[] =>
    [...running].flatMap(([callId, call]) => {
      if (background.has(callId) || !under(call, id)) return [];
      running.delete(callId);
      patches.delete(callId);
      texts.discard(callId);
      return [
        {
          type: 'tool_call' as const,
          call: {
            ...call,
            status: ToolCallStatus.Failed,
            durationMs: Math.max(0, deps.now().getTime() - Date.parse(call.startedAt)),
          },
          later: true as const,
        },
      ];
    });
  const run = (news: ClaudeRunReport): SessionEvent[] => {
    const id =
      news.toolUseId !== undefined && subagents.has(news.toolUseId)
        ? news.toolUseId
        : runs.get(news.taskId);
    const call = id === undefined ? undefined : subagents.get(id);
    if (id === undefined || call === undefined) return [];
    // A resumed run is a new one, which no earlier interrupt found going.
    if (news.started === true) interrupted.delete(news.taskId);
    const next = nextRun(call, news, deps.now());
    if (next === null || JSON.stringify(next) === JSON.stringify(call.run)) return [];
    const view: SubagentView = { ...call, run: next };
    subagents.set(id, view);
    remember(runs, next.taskId, id, DENIALS_KEPT);
    return [
      { type: 'tool_call', call: view, later: true },
      ...(next.status === SubagentRunStatus.Running ? [] : cutOff(id)),
    ];
  };
  /**
   * A subagent call's result with its run: one the call waited for ends with it, and reports by it.
   * `unfinished` is a result that came because the call was moved to the background: a run still going
   * goes on there, whether or not a report has said so yet.
   */
  const withRun = (
    call: ToolCallView,
    isError: boolean,
    output: string,
    unfinished: boolean,
  ): ToolCallView => {
    if (call.kind !== 'subagent') return call;
    let held = subagents.get(call.id)?.run ?? null;
    if (unfinished && held?.status === SubagentRunStatus.Running)
      held = { ...held, background: true };
    if (held !== null && !held.background) {
      // The error an interrupt leaves on a call the turn waited for is no failure of the subagent.
      const errored = interrupted.has(held.taskId)
        ? SubagentRunStatus.Stopped
        : SubagentRunStatus.Failed;
      const ended = isError ? errored : SubagentRunStatus.Completed;
      held = {
        ...held,
        status: held.status === SubagentRunStatus.Running ? ended : held.status,
        durationMs: held.durationMs ?? call.durationMs,
        report: held.report ?? (isError ? null : reportOf(output)),
      };
    }
    const view: SubagentView = { ...call, run: held };
    if (subagents.has(call.id)) subagents.set(call.id, view);
    return view;
  };
  /**
   * Calls shown while their input still streams: when each began, when it was last sent and the
   * title it was sent with. A call leaves this at its `use`, or at the turn's end.
   */
  const provisional = new Map<
    string,
    {
      readonly start: ClaudeToolStart;
      readonly startedAt: Date;
      lastAt: number;
      sent: ToolCallView;
    }
  >();
  /** The whole patch of each running edit whose hunks were cut. */
  const patches = new Map<string, string>();
  const denials = new Map<string, ClaudeDenial>();
  /** Each final call with when it ended, until a denial corrects it or it ages out. */
  const finals = new Map<
    string,
    {
      readonly call: ToolCallView;
      readonly result: Omit<ClaudeToolResult, 'denial'>;
      readonly endedAt: Date;
    }
  >();
  const begin = (use: ClaudeToolUse, startedAt: Date): ToolCallView => {
    const call = claudeToolCall(use, {
      startedAt,
      ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
      before: () => texts.take(use.id),
      patch: (patch) => {
        remember(patches, use.id, patch, DENIALS_KEPT);
      },
    });
    remember(running, use.id, call, DENIALS_KEPT);
    if (call.kind === 'subagent') remember(subagents, use.id, call, DENIALS_KEPT);
    if (BackgroundInput.safeParse(use.input).success) background.add(use.id);
    if (
      AGENT_CALLS.has(use.name) &&
      (ofBackgroundAgent(use.parentId) || !ForegroundInput.safeParse(use.input).success)
    )
      backgroundAgents.add(use.id);
    return call;
  };
  const start = (use: ClaudeToolUse, startedAt: Date): SessionEvent[] => [
    { type: 'tool_call', call: begin(use, startedAt) },
  ];
  const failedUnseen = (call: ToolCallView): SessionEvent => ({
    type: 'tool_call',
    call: {
      ...call,
      status: ToolCallStatus.Failed,
      durationMs: Math.max(0, deps.now().getTime() - Date.parse(call.startedAt)),
    },
    provisional: true,
  });
  return {
    abandon(parentId) {
      const events: SessionEvent[] = [];
      for (const [id, held] of provisional) {
        if (held.start.parentId !== parentId) continue;
        provisional.delete(id);
        events.push(failedUnseen(held.sent));
      }
      return events;
    },
    starting(start, json, last = false) {
      if (running.has(start.id) || plans.has(start.id) || waiting.has(start.id)) return [];
      // A plan shows as its steps, never as a call.
      if (start.name === 'TodoWrite') return [];
      const held = provisional.get(start.id);
      const at = deps.now();
      if (!last && held !== undefined && at.getTime() - held.lastAt < PROVISIONAL_UPDATE_MS)
        return [];
      const startedAt = held?.startedAt ?? at;
      const call = claudeToolCall(
        { ...start, input: provisionalInput(start.name, json) },
        { startedAt, before: () => UNREAD, ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }) },
      );
      if (held !== undefined) {
        held.lastAt = at.getTime();
        if (held.sent.kind === call.kind && held.sent.title === call.title) return [];
        held.sent = call;
      } else {
        provisional.set(start.id, { start, startedAt, lastAt: at.getTime(), sent: call });
      }
      return [{ type: 'tool_call', call, provisional: true }];
    },
    use(use) {
      const began = provisional.get(use.id);
      provisional.delete(use.id);
      if (running.has(use.id) || plans.has(use.id) || waiting.has(use.id)) return [];
      if (use.name === 'TodoWrite') {
        plans.add(use.id);
        const steps = claudePlanSteps(use.input);
        return steps === null ? [] : [{ type: 'plan_update', steps }];
      }
      const startedAt = began?.startedAt ?? deps.now();
      if (
        DIFFED.has(use.name) &&
        FilePathInput.safeParse(use.input).success &&
        !texts.has(use.id)
      ) {
        remember(waiting, use.id, { use, startedAt, shown: began?.sent ?? null }, DENIALS_KEPT);
        return [];
      }
      return start(use, startedAt);
    },
    capture(toolUseId, toolName, input, cwd) {
      texts.capture(toolUseId, toolName, input, cwd);
      const held = waiting.get(toolUseId);
      if (held === undefined) return [];
      waiting.delete(toolUseId);
      return start(held.use, held.startedAt);
    },
    backgrounded(toolUseId, moved) {
      if (!moved) {
        background.delete(toolUseId);
        return;
      }
      background.add(toolUseId);
      // Its subagent's calls outlive the turn, as a subagent started in the background's do.
      if (AGENT_CALLS.has(running.get(toolUseId)?.harnessTool ?? ''))
        backgroundAgents.add(toolUseId);
    },
    result(toolUseId, result) {
      plans.delete(toolUseId);
      const held = waiting.get(toolUseId);
      // The result came before any before-text: the call is mapped now, as the fail-safe shows it.
      if (held !== undefined) waiting.delete(toolUseId);
      const call = held === undefined ? running.get(toolUseId) : begin(held.use, held.startedAt);
      texts.discard(toolUseId);
      const denial = denials.get(toolUseId) ?? null;
      denials.delete(toolUseId);
      if (call === undefined) return [];
      running.delete(toolUseId);
      const inBackground = background.delete(toolUseId);
      const patch = patches.get(toolUseId);
      patches.delete(toolUseId);
      const endedAt = deps.now();
      if (denial === null) remember(finals, toolUseId, { call, result, endedAt }, DENIALS_KEPT);
      const output = resultText(result.content);
      const unfinished = inBackground && !result.isError;
      const full = {
        ...((call.kind === 'command' || call.kind === 'mcp') && output.length > OUTPUT_TAIL_CHARS
          ? { output }
          : {}),
        ...(patch === undefined ? {} : { patch }),
      };
      return [
        {
          type: 'tool_call',
          call: withRun(
            claudeToolResult(call, { ...result, denial, unfinished }, endedAt),
            result.isError,
            output,
            unfinished,
          ),
          ...(Object.keys(full).length === 0 ? {} : { full }),
        },
      ];
    },
    deny(toolUseId, denial) {
      const final = finals.get(toolUseId);
      if (final === undefined) {
        remember(denials, toolUseId, denial, DENIALS_KEPT);
        return [];
      }
      finals.delete(toolUseId);
      return [
        {
          type: 'tool_call',
          call: claudeToolResult(final.call, { ...final.result, denial }, final.endedAt),
        },
      ];
    },
    turnEnded() {
      const ended = [...waiting].filter(([, held]) => !ofBackgroundAgent(held.use.parentId));
      const abandoned = [
        ...[...provisional.values()]
          .filter((held) => !ofBackgroundAgent(held.start.parentId))
          .map((held) => failedUnseen(held.sent)),
        ...ended.flatMap(([, held]) => (held.shown === null ? [] : [failedUnseen(held.shown)])),
      ];
      for (const [id, held] of provisional)
        if (!ofBackgroundAgent(held.start.parentId)) provisional.delete(id);
      for (const [id, call] of [...running]) {
        if (background.has(id) || ofBackgroundAgent(call.parentId)) continue;
        running.delete(id);
        patches.delete(id);
        texts.discard(id);
      }
      for (const [id] of ended) {
        texts.discard(id);
        waiting.delete(id);
      }
      return abandoned;
    },
    run,
    interrupting() {
      for (const call of subagents.values())
        if (call.run?.status === SubagentRunStatus.Running) interrupted.add(call.run.taskId);
    },
    listed(taskIds) {
      return [...interrupted].flatMap((taskId) => {
        if (taskIds.has(taskId)) return [];
        const call = subagents.get(runs.get(taskId) ?? '');
        // A run the turn waits for is never listed: its call's result ends it. One that reported its own
        // end since has said how it ended.
        return call?.run?.background === true && call.run.status === SubagentRunStatus.Running
          ? run({ taskId, status: SubagentRunStatus.Stopped })
          : [];
      });
    },
    stopRuns() {
      return [...subagents.values()].flatMap((call) => {
        if (call.run?.status !== SubagentRunStatus.Running) return [];
        // A call that waits for the run ends with it: no result will come.
        if (call.status === ToolCallStatus.Running)
          subagents.set(call.id, {
            ...call,
            status: ToolCallStatus.Failed,
            durationMs: Math.max(0, deps.now().getTime() - Date.parse(call.startedAt)),
          });
        return run({ taskId: call.run.taskId, status: SubagentRunStatus.Stopped });
      });
    },
    clear() {
      subagents.clear();
      runs.clear();
      interrupted.clear();
      provisional.clear();
      running.clear();
      patches.clear();
      background.clear();
      backgroundAgents.clear();
      waiting.clear();
      texts.clear();
    },
  };
}
