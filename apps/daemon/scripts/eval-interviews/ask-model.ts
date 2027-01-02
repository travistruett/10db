import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelTier, type Effort } from '@10db/contracts';
import { z } from 'zod';

/** What answers: an OpenRouter key, or the plan Claude Code or Codex is signed in to. */
export const Via = { OpenRouter: 'openrouter', Claude: 'claude', Codex: 'codex' } as const;
export type Via = (typeof Via)[keyof typeof Via];

export interface Answer {
  readonly text: string;
  /** The model that answered, as whatever served it names it. */
  readonly model: string;
  /** Dollars; for a plan, what the same tokens cost at list price, and null when it doesn't say. */
  readonly costUsd: number | null;
}

/** A model that gave no answer: signed out, refused, or too slow. */
export class NoAnswer extends Error {
  override readonly name = 'NoAnswer';
}

const TIMEOUT_MS = 240_000;

/** The model a step uses when none is named: the newest of Anthropic's line that fills its tier. */
const LINE_OF: Partial<Record<ModelTier, string>> = {
  [ModelTier.Balanced]: 'sonnet',
  [ModelTier.Capable]: 'opus',
};

function lineOf(tier: ModelTier): string {
  const line = LINE_OF[tier];
  if (line === undefined) throw new NoAnswer(`Name a model in EVAL_MODELS for the ${tier} tier.`);
  return line;
}

/** Runs a signed-in CLI in an empty folder, with the prompt on its input, and returns what it printed. */
async function run(command: string, args: readonly string[], prompt: string): Promise<string> {
  const cwd = mkdtempSync(join(tmpdir(), '10db-interviews-eval-'));
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, { cwd, timeout: TIMEOUT_MS });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
      child.on('error', (error) => {
        reject(new NoAnswer(`${command}: ${error.message}`));
      });
      child.on('close', (code) => {
        if (code === 0) resolve(out);
        else reject(new NoAnswer(`${command} ended with ${String(code)}: ${err.slice(-300)}`));
      });
      child.stdin.end(prompt);
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** What a service printed or sent, read as what it should be; anything else is no answer, in its own words. */
function readAs<T>(shape: z.ZodType<T>, from: string, text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const read = shape.safeParse(value);
  if (!read.success) throw new NoAnswer(`${from} sent no answer: ${text.slice(0, 300)}`);
  return read.data;
}

const ClaudeReply = z.object({
  /** True when the result is why there is no answer, such as a limit reached. */
  is_error: z.literal(false),
  result: z.string(),
  total_cost_usd: z.number().nullish(),
  modelUsage: z.record(z.string(), z.unknown()).default({}),
});

async function askClaude(prompt: string, model: string, effort: Effort): Promise<Answer> {
  const out = await run(
    'claude',
    [
      '-p',
      ...['--model', model, '--effort', effort, '--output-format', 'json', '--tools', ''],
      ...['--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'],
    ],
    prompt,
  );
  const reply = readAs(ClaudeReply, 'claude', out);
  return {
    text: reply.result,
    // Claude Code may use a small model beside the one asked for.
    model: Object.keys(reply.modelUsage).find((id) => id.includes(model)) ?? model,
    costUsd: reply.total_cost_usd ?? null,
  };
}

async function askCodex(prompt: string, model: string, effort: Effort): Promise<Answer> {
  const text = await run(
    'codex',
    [
      ...['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-m', model],
      ...['-c', `model_reasoning_effort="${effort}"`, '-'],
    ],
    prompt,
  );
  return { text, model, costUsd: null };
}

const OpenRouterReply = z.object({
  model: z.string(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ cost: z.number().nullish() }).nullish(),
});

async function askOpenRouter(
  prompt: string,
  model: string,
  effort: Effort,
  key: string,
): Promise<Answer> {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      reasoning: { effort },
      max_tokens: 20_000,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((error: unknown) => {
    throw new NoAnswer(`OpenRouter: ${error instanceof Error ? error.message : 'no answer'}`);
  });
  if (!response.ok) throw new NoAnswer(`OpenRouter answered HTTP ${String(response.status)}`);
  const reply = readAs(OpenRouterReply, 'OpenRouter', await response.text());
  return {
    text: reply.choices[0]?.message.content ?? '',
    model: reply.model,
    costUsd: reply.usage?.cost ?? null,
  };
}

/** Asks `model`, or the one a step on `tier` uses when none is named. */
export function askModel(
  via: Via,
  prompt: string,
  at: { readonly tier: ModelTier; readonly effort: Effort },
  model: string | null,
  key: string | undefined,
): Promise<Answer> {
  switch (via) {
    case Via.Claude:
      return askClaude(prompt, model ?? lineOf(at.tier), at.effort);
    case Via.Codex:
      if (model === null) throw new NoAnswer('Name the Codex model in EVAL_MODELS.');
      return askCodex(prompt, model, at.effort);
    case Via.OpenRouter:
      if (key === undefined) throw new NoAnswer('OPENROUTER_API_KEY is not set.');
      return askOpenRouter(
        prompt,
        model ?? `~anthropic/claude-${lineOf(at.tier)}-latest`,
        at.effort,
        key,
      );
  }
}
