import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

/** How long Claude Code may take to say which settings it loaded. */
export const LOADED_SETTINGS_WAIT_MS = 30_000;

/** The parse errors quoted in a refusal, and the length each is cut to. */
const ERRORS_QUOTED = 3;
const ERROR_CHARS = 200;

/** Claude Code's answer to `get_settings`, as far as 10db reads it. */
const LoadedSettings = z.object({
  effective: z.record(z.string(), z.unknown()),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

const SandboxOn = z.object({ enabled: z.literal(true) });
const AskRules = z.object({ ask: z.array(z.string()) });

/**
 * Asks Claude Code which settings it runs with (`get_settings`). The SDK's `Query` object has the method,
 * but its types leave it out, so it is read off the object and its answer is parsed by
 * `laneSettingsProblem`. Undefined when this SDK has no such method.
 */
export function readLoadedSettings(q: Query): Promise<unknown> {
  return Promise.resolve().then((): unknown => {
    const getSettings: unknown = Reflect.get(q, 'getSettings');
    return typeof getSettings === 'function' ? Reflect.apply(getSettings, q, []) : undefined;
  });
}

/**
 * Why a sandboxed lane must not get its prompt, or null when its inline settings are in force. 10db's
 * sandbox and ask rules travel in one `--settings` object with the builder's harness settings, and Claude
 * Code skips the whole object when one value in it fails its schema. So the lane runs only once Claude
 * Code itself reports the sandbox on and every ask rule present; an answer that is missing, late or
 * unreadable counts as not loaded.
 */
export function laneSettingsProblem(answer: unknown, askRules: readonly string[]): string | null {
  const loaded = LoadedSettings.safeParse(answer);
  if (!loaded.success) return 'Claude Code did not say which settings it loaded';
  const { effective, errors = [] } = loaded.data;
  const ask = AskRules.safeParse(effective['permissions']);
  const inForce =
    SandboxOn.safeParse(effective['sandbox']).success &&
    askRules.every((rule) => ask.success && ask.data.ask.includes(rule));
  if (inForce) return null;
  const said = errors
    .slice(0, ERRORS_QUOTED)
    .map(({ path, message }) =>
      `${path === '' ? 'settings' : path}: ${message}`.slice(0, ERROR_CHARS),
    );
  return said.length === 0
    ? 'Claude Code reported no sandbox or not every ask rule'
    : `Claude Code skipped them (${said.join('; ')})`;
}
