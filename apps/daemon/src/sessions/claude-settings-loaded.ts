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
const DeniedReads = z.object({ filesystem: z.object({ denyRead: z.array(z.string()) }) });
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
 * What kind of problem a settings check found. Only `Skipped` can come from the builder's harness settings: a
 * late or unreadable answer, or a release that drops a read deny from what it reports, is not theirs to fix.
 */
export const SettingsProblemKind = {
  Unanswered: 'unanswered',
  Skipped: 'skipped',
  DeniesMissing: 'denies_missing',
} as const;
export type SettingsProblemKind = (typeof SettingsProblemKind)[keyof typeof SettingsProblemKind];

export interface SettingsProblem {
  readonly kind: SettingsProblemKind;
  /** What Claude Code said, or didn't, in a clause a refusal quotes. */
  readonly text: string;
}

/**
 * Why a sandboxed lane must not get its prompt, or null when its inline settings are in force. 10db's
 * sandbox and ask rules travel in one `--settings` object with the builder's harness settings, and Claude
 * Code skips the whole object when one value in it fails its schema. So the lane runs only once Claude
 * Code itself reports the sandbox on and every ask rule present; an answer that is missing, late or
 * unreadable counts as not loaded.
 */
export function laneSettingsProblem(
  answer: unknown,
  askRules: readonly string[],
): SettingsProblem | null {
  const loaded = LoadedSettings.safeParse(answer);
  if (!loaded.success) {
    return {
      kind: SettingsProblemKind.Unanswered,
      text:
        answer === undefined
          ? `Claude Code did not say within ${String(LOADED_SETTINGS_WAIT_MS / 1_000)} seconds which settings it loaded`
          : 'Claude Code did not say which settings it loaded in a form 10db reads',
    };
  }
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
  return {
    kind: SettingsProblemKind.Skipped,
    text:
      said.length === 0
        ? 'Claude Code reported no sandbox or not every ask rule'
        : `Claude Code skipped them (${said.join('; ')})`,
  };
}

/**
 * Why an open chat's read profile isn't in force, or null. It is `laneSettingsProblem`'s answer first. Then each
 * of `globs` (the name denies a `machine` profile carries) must be in the effective `sandbox.filesystem.denyRead`
 * as written: a release that lists no glob, or lists one it doesn't enforce, is caught by the release check
 * (`agent-cli-check.yml`), and one that drops the glob from what it reports is caught here.
 */
export function openReadsProblem(
  answer: unknown,
  askRules: readonly string[],
  globs: readonly string[],
): SettingsProblem | null {
  const problem = laneSettingsProblem(answer, askRules);
  if (problem !== null) return problem;
  const loaded = LoadedSettings.safeParse(answer);
  const denied = DeniedReads.safeParse(
    loaded.success ? loaded.data.effective['sandbox'] : undefined,
  );
  const present = denied.success ? denied.data.filesystem.denyRead : [];
  const missing = globs.filter((glob) => !present.includes(glob));
  return missing.length === 0
    ? null
    : {
        kind: SettingsProblemKind.DeniesMissing,
        text: `Claude Code reported its sandbox without the read denies ${missing.join(', ')}`,
      };
}
