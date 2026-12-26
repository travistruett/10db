import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { z } from 'zod';
import { openSandboxRoots } from '../src/daemon';
import { loadEnv } from '../src/env';
import { claimSandboxRoots } from '../src/sandbox';

/** Prints a row's observation, and appends it to `TENDB_LIVE_REPORT` when set: vitest hides console output. */
export function note(text: string): void {
  console.info(text);
  const file = loadEnv(process.env).TENDB_LIVE_REPORT;
  if (file !== undefined) appendFileSync(file, `${text}\n`);
}

/** The daemon's own roots, made private as its start makes them, with every root lanes write. */
export function sandboxRoots() {
  const roots = openSandboxRoots({}, homedir());
  if (roots.refusal !== null) throw roots.refusal;
  return roots;
}

/**
 * Marks the daemon's roots as a running daemon's while a describe's tests run, so a test daemon that
 * starts meanwhile leaves their files alone. Taken before a test makes anything there: a claim
 * removes every temp dir it finds unmarked.
 */
export function claimRootsWhileRunning(): void {
  let claim: ReturnType<typeof claimSandboxRoots> | null = null;
  beforeAll(() => {
    const roots = sandboxRoots();
    claim = claimSandboxRoots({ temps: [roots.temp, roots.codexLanes], files: roots.files });
  });
  afterAll(() => {
    claim?.release();
  });
}

const Block = z.looseObject({
  type: z.string(),
  id: z.string().optional(),
  name: z.string().optional(),
  input: z.unknown().optional(),
  tool_use_id: z.string().optional(),
  is_error: z.boolean().optional(),
  content: z.unknown().optional(),
});
const TranscriptLine = z.looseObject({
  message: z.looseObject({ content: z.union([z.string(), z.array(Block)]).optional() }).optional(),
});

export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
  readonly isError: boolean | null;
  /** The text of the call's result, or null when it had none. */
  readonly output: string | null;
}

/** The session's own transcript, which Claude Code keeps under its config dir; every tool result lands in it. */
export function transcriptOf(configDir: string, providerSessionId: string): string {
  const projects = join(configDir, 'projects');
  for (const dir of readdirSync(projects)) {
    const file = join(projects, dir, `${providerSessionId}.jsonl`);
    if (existsSync(file)) return readFileSync(file, 'utf8');
  }
  throw new Error('the session transcript was not found');
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  const parts = z.array(z.looseObject({ text: z.string().optional() })).safeParse(content);
  return parts.success ? parts.data.map((part) => part.text ?? '').join('\n') : '';
}

/** Every tool call in the transcript, with its result's text and whether it was an error (null when it had none). */
export function toolCalls(transcript: string): ToolCall[] {
  const blocks = transcript
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      const parsed = TranscriptLine.safeParse(JSON.parse(line));
      const content = parsed.success ? parsed.data.message?.content : undefined;
      return Array.isArray(content) ? content : [];
    });
  const results = new Map(
    blocks
      .filter((b) => b.type === 'tool_result' && b.tool_use_id !== undefined)
      .map((b) => [b.tool_use_id, { isError: b.is_error ?? false, text: textOf(b.content) }]),
  );
  return blocks
    .filter((b) => b.type === 'tool_use')
    .map((b) => {
      const result = results.get(b.id);
      return {
        name: b.name ?? '',
        input: b.input,
        isError: result?.isError ?? null,
        output: result?.text ?? null,
      };
    });
}

/** The `command` of a shell call's input, or ''. */
export function commandOf(input: unknown): string {
  const parsed = z.looseObject({ command: z.string() }).safeParse(input);
  return parsed.success ? parsed.data.command : '';
}
