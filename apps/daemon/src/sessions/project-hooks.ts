import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { type HookReview, TENDB_CLAUDE_HOOK_EVENTS } from '@10db/contracts';
import { z } from 'zod';
import {
  readRepoConfigFileIn,
  RepoConfigFileError,
  type RepoConfigReader,
} from './repo-config-file';

const SETTINGS_FILE = join('.claude', 'settings.json');

/**
 * The hook kinds Claude Code reads, each with the field it needs. A sandboxed session refuses to start on a
 * settings error, so a hook of any other shape never reaches one.
 */
const HookObject = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('command'), command: z.string() }),
  z.looseObject({ type: z.literal('prompt'), prompt: z.string() }),
  z.looseObject({ type: z.literal('agent'), prompt: z.string() }),
  z.looseObject({ type: z.literal('http'), url: z.string() }),
  z.looseObject({ type: z.literal('mcp_tool'), server: z.string(), tool: z.string() }),
]);
const HookGroup = z.looseObject({
  matcher: z.string().optional(),
  hooks: z.array(HookObject),
});
const SettingsHooks = z.looseObject({
  hooks: z.record(z.string(), z.array(HookGroup)).optional(),
});

/** One hook the repo declares: the card's view of it, and the object Claude Code is given once approved. */
export interface ProjectHook {
  readonly review: HookReview;
  readonly hook: Readonly<Record<string, unknown>>;
}

/** The repo's hooks, or none and why its settings file could not be read. */
export interface ProjectHooks {
  readonly hooks: readonly ProjectHook[];
  readonly problem: string | null;
}

/** The same value with every object's keys sorted, so equal hooks hash the same however they are written. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, canonical(Reflect.get(value, key))]),
  );
}

function hookHash(event: string, matcher: string, hook: object): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical({ event, matcher, hook })))
    .digest('hex');
}

const ownedEvents: ReadonlySet<string> = new Set(TENDB_CLAUDE_HOOK_EVENTS);

/**
 * The whole hook as JSON with its keys sorted: every field the approval covers and Claude Code is given,
 * such as an http hook's headers or a command hook's shell, not only what it runs.
 */
const shownOf = (hook: object): string => JSON.stringify(canonical(hook));

const none = (problem: string): ProjectHooks => ({ hooks: [], problem });

/**
 * The hooks a checkout's `.claude/settings.json` declares, one per hook object, each with its own hash. A file
 * that is missing gives none; one that can't be read or isn't a settings file gives none and says why. A
 * project's registered path is read with `readRegisteredConfigFileIn`.
 */
export function readProjectHooks(
  checkout: string,
  read: RepoConfigReader = readRepoConfigFileIn,
): ProjectHooks {
  let text: string | null;
  try {
    text = read(checkout, SETTINGS_FILE);
  } catch (error) {
    if (!(error instanceof RepoConfigFileError)) throw error;
    return none(`${SETTINGS_FILE} could not be read (${error.message})`);
  }
  if (text === null) return { hooks: [], problem: null };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return none(`${SETTINGS_FILE} is not valid JSON`);
  }
  const parsed = SettingsHooks.safeParse(json);
  if (!parsed.success)
    return none(`${SETTINGS_FILE} has hooks in a shape Claude Code doesn't read`);
  const hooks: ProjectHook[] = [];
  for (const [event, groups] of Object.entries(parsed.data.hooks ?? {})) {
    for (const group of groups) {
      const matcher = group.matcher ?? '';
      for (const hook of group.hooks) {
        hooks.push({
          hook,
          review: {
            hash: hookHash(event, matcher, hook),
            event,
            matcher,
            type: hook.type,
            shown: shownOf(hook),
            owned: ownedEvents.has(event),
          },
        });
      }
    }
  }
  return { hooks, problem: null };
}

/** A matcher group of Claude Code's `hooks` setting. */
export interface HookGroupSetting {
  matcher?: string;
  hooks: Readonly<Record<string, unknown>>[];
}

/** The `hooks` setting that runs exactly these hooks, grouped by event and matcher in the repo's order. */
export function hooksSettings(
  approved: readonly ProjectHook[],
): Record<string, HookGroupSetting[]> {
  const settings: Record<string, HookGroupSetting[]> = {};
  for (const { review, hook } of approved) {
    const groups = (settings[review.event] ??= []);
    let group = groups.find((g) => (g.matcher ?? '') === review.matcher);
    if (group === undefined) {
      group = review.matcher === '' ? { hooks: [] } : { matcher: review.matcher, hooks: [] };
      groups.push(group);
    }
    group.hooks.push(hook);
  }
  return settings;
}
