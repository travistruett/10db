import type { Settings } from '@anthropic-ai/claude-agent-sdk';
import { CLAUDE_SETTINGS_KEYS, type ClaudeSettingsKey } from '@10db/contracts';

/** The keys a type names itself, without its index signature. */
type NamedKeys<T> = keyof {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K];
};

type SdkKey = NamedKeys<Settings>;

/** Takes a key list only when it names every SDK key (`missing` names those it lacks) and no other key. */
const everySdkKey = <K extends SdkKey>(
  keys: readonly K[] &
    ([Exclude<SdkKey, K>] extends [never] ? object : { readonly missing: Exclude<SdkKey, K> }),
): ReadonlySet<string> => new Set(keys);

/**
 * The contracts' key list, checked against the SDK's `Settings`: a key the SDK adds or drops fails
 * typecheck here, naming it, so an SDK bump brings the editor's list along.
 */
const KNOWN = everySdkKey<ClaudeSettingsKey>(CLAUDE_SETTINGS_KEYS);

/** Top-level keys of harness settings that Claude Code's settings don't list; it ignores them. */
export function unknownClaudeSettingsKeys(
  settings: Readonly<Record<string, unknown>> | null,
): string[] {
  return settings === null ? [] : Object.keys(settings).filter((key) => !KNOWN.has(key));
}
