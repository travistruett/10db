import { chmod, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { DeniedBy } from '@10db/contracts';
import { z } from 'zod';
import { PatchHunk } from '../trust';
import type { ClaudeDenial } from './claude-tool-calls';
import { patchChange } from './codex-patch-text';
import { codexWebCalls, isCodexWebTool } from './codex-web-call';
import { judgedVerdict } from './session-judge';
import type { AgentSessionCore, PatchedFile } from './types';

/** What Codex's `PreToolUse` hook sends: the keys 10db reads, with the rest passed over. */
export const HookInput = z.looseObject({
  tool_name: z.string(),
  tool_input: z.unknown(),
  tool_use_id: z.string().optional(),
  cwd: z.string().optional(),
});
export type HookInput = z.infer<typeof HookInput>;

export interface GuardCall {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  /** What the `apply_patch` hunk this edit came from does to its file; null for every other tool. */
  readonly hunk: PatchHunk | null;
}

const InputRecord = z.record(z.string(), z.unknown());
const BashInput = z.looseObject({ command: z.string() });
const PatchInput = z.looseObject({ command: z.string() });

const PATCH_HEADERS = ['*** Add File: ', '*** Update File: ', '*** Delete File: ', '*** Move to: '];

const HUNK_OF: Readonly<Record<string, PatchHunk>> = {
  '*** Add File: ': PatchHunk.Add,
  '*** Update File: ': PatchHunk.Update,
  '*** Delete File: ': PatchHunk.Delete,
};

/**
 * Lines of a patch that carry no path. Codex also defines `*** Environment ID: `; 10db has no use for
 * it, so it is read as unknown and the patch is refused.
 */
const PATCH_MARKERS = ['*** Begin Patch', '*** End Patch', '*** End of File'];

const WHITE_SPACE = /^\p{White_Space}$/u;

/** Codex's `trim`: Unicode White_Space, which includes U+0085 and leaves U+FEFF alone. A single pass, never a regex over the run. */
function trimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && WHITE_SPACE.test(text.charAt(start))) start += 1;
  while (end > start && WHITE_SPACE.test(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

interface PatchEntry {
  readonly path: string;
  hunk: PatchHunk;
  /** The lines under the hunk's header, as the patch has them, with its end-of-file marks. */
  readonly body: string[];
}

interface ReadPatch {
  readonly entries: readonly PatchEntry[];
  /** A line is a hunk header or marker line that 10db cannot account for. */
  readonly unknownMarker: boolean;
}

type Hunk = 'none' | 'add' | 'update' | 'delete';

/**
 * Reads a patch hunk by hunk. Codex trims a line before it reads a header, but inside an Update hunk
 * a line that starts with whitespace is context, so only a line that starts with `***` counts there.
 * A `+` or `-` line is a body line and never a header.
 */
function readPatch(patch: string): ReadPatch {
  const entries: PatchEntry[] = [];
  let unknownMarker = false;
  let hunk: Hunk = 'none';
  /** The hunk whose body the next lines are; null outside a patch and under a header that names no path. */
  let under: PatchEntry | null = null;
  for (const raw of patch.split('\n')) {
    const line = trimmed(raw);
    if (!line.startsWith('***') || (hunk === 'update' && !raw.startsWith('***'))) {
      under?.body.push(raw);
      continue;
    }
    const header = PATCH_HEADERS.find((prefix) => line.startsWith(prefix));
    if (header === undefined) {
      if (!PATCH_MARKERS.includes(line)) unknownMarker = true;
      if (line === '*** Begin Patch' || line === '*** End Patch') {
        hunk = 'none';
        under = null;
      } else under?.body.push(line);
      continue;
    }
    // Codex keeps whitespace after the prefix as part of the path.
    const path = line.slice(header.length);
    if (header === '*** Move to: ') {
      // A move takes the file away from where it was and writes it where it lands: both read as a move.
      const from = entries.at(-1);
      if (from !== undefined) from.hunk = PatchHunk.Move;
      if (path !== '') entries.push({ path, hunk: PatchHunk.Move, body: [] });
      continue;
    }
    under = path === '' ? null : { path, hunk: HUNK_OF[header] ?? PatchHunk.Update, body: [] };
    if (under !== null) entries.push(under);
    if (header === '*** Add File: ') hunk = 'add';
    else if (header === '*** Delete File: ') hunk = 'delete';
    else if (header === '*** Update File: ') hunk = 'update';
  }
  return { entries, unknownMarker };
}

/** Every path a patch adds, updates, deletes or moves, in order. */
export function patchPaths(patch: string): readonly string[] {
  return readPatch(patch).entries.map((e) => e.path);
}

/** A patch hook's hunks, each path resolved against the hook's `cwd`; null when the patch can't be read fully. */
function patchEntries(hook: HookInput): readonly PatchEntry[] | null {
  const input = PatchInput.safeParse(hook.tool_input);
  if (!input.success) return null;
  const { entries, unknownMarker } = readPatch(input.data.command);
  if (unknownMarker) return null;
  const { cwd } = hook;
  return cwd === undefined ? entries : entries.map((e) => ({ ...e, path: resolve(cwd, e.path) }));
}

/** Every file of a patch hook with what the patch does to it; undefined for any other call. */
function patchedFiles(hook: HookInput): readonly PatchedFile[] | undefined {
  if (hook.tool_name !== 'apply_patch') return undefined;
  return patchEntries(hook)?.map(({ path, hunk, body }) => ({
    path,
    change: patchChange(hunk, body),
  }));
}

/**
 * The calls the guard judges for one hook call. A patch is one `Edit` per path, resolved against the
 * hook's `cwd`; `null` is a tool 10db doesn't know, input it cannot read or a patch it cannot read
 * fully, which is refused.
 */
export function guardCalls(hook: HookInput): readonly GuardCall[] | null {
  const name = hook.tool_name;
  if (name === 'Bash') {
    const input = BashInput.safeParse(hook.tool_input);
    return input.success ? [{ toolName: name, input: input.data, hunk: null }] : null;
  }
  if (name === 'apply_patch') {
    const entries = patchEntries(hook);
    return (
      entries?.map(({ path, hunk }) => ({ toolName: 'Edit', input: { file_path: path }, hunk })) ??
      null
    );
  }
  if (name.startsWith('mcp__')) {
    const input = InputRecord.safeParse(hook.tool_input ?? {});
    return input.success ? [{ toolName: name, input: input.data, hunk: null }] : null;
  }
  if (isCodexWebTool(name)) return codexWebCalls(hook.tool_input);
  return null;
}

export type GuardAnswer =
  | { readonly allow: true }
  | { readonly allow: false; readonly reason: string; readonly interrupt: boolean };

const NO_REASON = '10db refused this call.';

/** Codex runs a call whose `deny` has no reason, so a refusal always carries one. */
const refuse = (reason: string, interrupt = false): GuardAnswer => ({
  allow: false,
  reason: trimmed(reason) === '' ? NO_REASON : reason,
  interrupt,
});

function ranForBuilder(ran: { command: string; exitCode: number; output: string }): string {
  const ended = `10db ran this for the builder: ${ran.command}\nIt ended with exit code ${String(ran.exitCode)}`;
  return ran.output === ''
    ? `${ended} and printed nothing.`
    : `${ended} and printed:\n${ran.output}`;
}

function unreadable(toolName: string): string {
  if (toolName === 'apply_patch') return '10db could not read this patch, so it was refused.';
  if (toolName === 'Bash' || toolName.startsWith('mcp__') || isCodexWebTool(toolName))
    return '10db could not read this call, so it was refused.';
  return `10db does not allow the tool "${toolName}" in this session.`;
}

/** Who refused a hook call, told for the call's tool item once Codex reports it declined. */
export type OnDenied = (toolUseId: string, denial: ClaudeDenial, hook: HookInput) => void;

const refusedByTenDb = (reason: string): ClaudeDenial => ({
  by: DeniedBy.TenDb,
  reason,
  limit: null,
  soft: null,
});

/**
 * Runs the session's guard and broker over one hook call. Every call a patch holds must pass; a tool
 * 10db doesn't know, and a patch that names no path, are refused rather than read as nothing to judge.
 */
export async function judgeHookCall(
  spec: Pick<AgentSessionCore, 'preToolUse' | 'canUseTool' | 'judgeCall'>,
  hook: HookInput,
  signal: AbortSignal,
  onDenied: OnDenied = () => undefined,
): Promise<GuardAnswer> {
  const refused = (denial: ClaudeDenial, interrupt = false): GuardAnswer => {
    if (hook.tool_use_id !== undefined) onDenied(hook.tool_use_id, denial, hook);
    return refuse(denial.reason, interrupt);
  };
  const calls = guardCalls(hook);
  if (calls === null) return refused(refusedByTenDb(unreadable(hook.tool_name)));
  if (calls.length === 0 && !isCodexWebTool(hook.tool_name))
    return refused(refusedByTenDb('10db found no file path in this patch, so it was refused.'));
  // The first refused path ends the patch, so each path's call carries every file of it.
  const patch = patchedFiles(hook);
  for (const call of calls) {
    if (signal.aborted)
      return refused(refusedByTenDb('The session ended before this call was checked.'));
    const req = {
      toolName: call.toolName,
      input: call.input,
      ...(hook.cwd === undefined ? {} : { cwd: hook.cwd }),
    };
    // The guard and the session's judge see each file of a patch, with what its hunk does to it.
    const verdict = await judgedVerdict(
      spec,
      spec.preToolUse({
        ...req,
        ...(hook.tool_use_id === undefined ? {} : { toolUseId: hook.tool_use_id }),
        ...(patch === undefined ? {} : { patch, hunk: call.hunk }),
      }),
      { ...req, toolUseId: hook.tool_use_id ?? null, signal, hunk: call.hunk },
    );
    if (verdict.decision === 'deny')
      return refused(
        verdict.judged !== undefined
          ? {
              by: DeniedBy.Judge,
              reason: verdict.reason,
              limit: verdict.judged.limit,
              // A judge's refusal that reaches the hook is final: an attended limit is a card, not a deny.
              soft: false,
            }
          : refusedByTenDb(verdict.reason),
      );
    if (verdict.decision === 'allow') continue;
    // A Codex hook cannot change a call, so the broker's `updatedInput` is not used.
    const decision = await spec.canUseTool({
      toolName: call.toolName,
      input: call.input,
      toolUseId: hook.tool_use_id ?? null,
      escalated: false,
      signal,
      ...(hook.cwd === undefined ? {} : { cwd: hook.cwd }),
    });
    if (decision.behavior === 'deny')
      return refused(
        { by: decision.by, reason: decision.message, limit: null, soft: null },
        decision.interrupt === true,
      );
    // Codex would run its own copy of a call 10db already ran, which fails, and the agent retries:
    // the refusal carries the result instead.
    if (decision.ranForBuilder !== undefined) return refuse(ranForBuilder(decision.ranForBuilder));
  }
  return signal.aborted
    ? refused(refusedByTenDb('The session ended before this call was checked.'))
    : { allow: true };
}

export interface GuardSocket {
  readonly path: string;
  close(): Promise<void>;
}

/** The most of a hook call's body the socket reads. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

const MODE_SOCKET = 0o600;

class BodyTooLarge extends Error {
  override readonly name = 'BodyTooLarge';
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge('the hook call is too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: string): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, body === '' ? {} : { 'content-type': 'application/json' });
  res.end(body);
}

function denyBody(reason: string): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  });
}

/**
 * Listens on the Unix socket `path` for the guard hook's posts. An allowed call answers 200 with an
 * empty body, a refused one a `deny` document, and anything else (a bad request, a judge that throws)
 * 500, which the hook script's `curl --fail` turns into exit 2. A file already at `path` is removed:
 * a session's socket path is its own. Closing aborts every call still being judged.
 */
export async function openGuardSocket(
  path: string,
  judge: (hook: HookInput, signal: AbortSignal) => Promise<GuardAnswer>,
  onError: (code: string) => void = () => undefined,
): Promise<GuardSocket> {
  const closed = new AbortController();

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST' || req.url !== '/pre-tool-use') {
      send(res, 404, '');
      return;
    }
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    try {
      const hook = HookInput.parse(JSON.parse(await readBody(req)));
      const answer = await judge(hook, AbortSignal.any([closed.signal, gone.signal]));
      send(res, 200, answer.allow ? '' : denyBody(answer.reason));
    } catch {
      send(res, 500, '');
    }
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });
  await rm(path, { force: true });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(path, () => {
      server.off('error', fail);
      done();
    });
  });
  // A failed accept (too many open files) emits `error`; unhandled it would end the daemon.
  server.on('error', (error: NodeJS.ErrnoException) => {
    onError(error.code ?? error.name);
  });
  try {
    await chmod(path, MODE_SOCKET);
  } catch (error) {
    server.close();
    throw error;
  }

  return {
    path,
    close: async () => {
      closed.abort();
      await new Promise<void>((done) => {
        server.close(() => {
          done();
        });
        server.closeAllConnections();
      });
      await rm(path, { force: true });
    },
  };
}
