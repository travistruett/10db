import {
  parseClaudeHarnessSettings,
  TENDB_CLAUDE_ENV_NAMES,
  TENDB_CLAUDE_HOOK_EVENTS,
  TENDB_CLAUDE_KEYS,
} from './harness-settings';

/** The lane-only Claude Code settings 10db writes itself, under the builder's own (the daemon spreads this object). */
export const TENDB_CLAUDE_LANE_DEFAULTS = {
  /** A lane commits only through 10db's commit tool, so Claude Code's commit and PR guidance is never followed. */
  includeGitInstructions: false,
  /** Unset, Claude Code writes a 1-hour cache on a Claude plan, billed at 2x base input against 1.25x for 5 minutes. */
  promptCacheTtl: '5m',
  /** Compaction stays on as the emergency fallback, whatever the builder's own `~/.claude.json` says. */
  autoCompactEnabled: true,
  /** A lane's notes belong in its task, not in a memory shared across the builder's tasks. */
  autoMemoryEnabled: false,
} as const;

/** What a setting's value may be, for the editor's control. */
export type ClaudeSettingChoice = boolean | string;

/** A setting 10db decides a lane's value of, which the builder may change. */
export interface ClaudeDefaultSetting {
  readonly key: string;
  /** The value a lane runs with when the builder sets none. */
  readonly value: ClaudeSettingChoice;
  /** The values the editor offers, the default among them. */
  readonly choices: readonly ClaudeSettingChoice[];
  /** Why 10db chose it. */
  readonly why: string;
}

/** Every default the settings view shows, in the order shown. */
export const TENDB_CLAUDE_DEFAULT_SETTINGS: readonly ClaudeDefaultSetting[] = [
  {
    key: 'includeGitInstructions',
    value: TENDB_CLAUDE_LANE_DEFAULTS.includeGitInstructions,
    choices: [false, true],
    why: "A lane commits only through 10db's commit tool, so Claude Code's own commit and pull request guidance is never followed and only costs context.",
  },
  {
    key: 'disableBundledSkills',
    // 10db sets nothing: this is Claude Code's own value, which 10db chose to keep.
    value: false,
    choices: [false, true],
    why: "10db keeps Claude Code's bundled skills on: turning them off measured a larger starting context, not a smaller one.",
  },
  {
    key: 'promptCacheTtl',
    value: TENDB_CLAUDE_LANE_DEFAULTS.promptCacheTtl,
    choices: ['5m', '1h'],
    why: 'Left unset, Claude Code writes a 1-hour cache on a Claude plan, billed at 2x base input against 1.25x for 5 minutes. A lane calls every few seconds, so the 5-minute cache stays warm.',
  },
  {
    key: 'autoCompactEnabled',
    value: TENDB_CLAUDE_LANE_DEFAULTS.autoCompactEnabled,
    choices: [true, false],
    why: "Compaction stays on as the emergency fallback, whatever your own Claude Code's setting says.",
  },
  {
    key: 'autoMemoryEnabled',
    value: TENDB_CLAUDE_LANE_DEFAULTS.autoMemoryEnabled,
    choices: [false, true],
    why: "Auto memory would add your memory index to every call; a lane's notes belong in its task.",
  },
];

/** Why 10db keeps each top-level key it sets on every Claude lane. */
const KEPT_KEY_WHY: Readonly<Record<(typeof TENDB_CLAUDE_KEYS)[number], string>> = {
  sandbox:
    "The kernel sandbox is how 10db contains the agent; a lane's own settings can't loosen it.",
  permissions: "The ask rules are the sandbox's own; a lane's settings can't remove them.",
  autoMode: "The rules for Claude Code's classifier come from the project's policy.",
  disableAllHooks: "It would switch off 10db's guard, which judges every call.",
};

/** One setting a lane runs with, and who set it. */
export interface EffectiveSetting {
  readonly key: string;
  /** The value a lane runs with, as JSON text; null where 10db keeps a key whose value is built per lane. */
  readonly value: string | null;
  /** `tendb-default`: 10db's, and the builder may change it. `builder`: the builder's own. `tendb-kept`: 10db's, and can't be changed. */
  readonly source: 'tendb-default' | 'builder' | 'tendb-kept';
  /** Why 10db sets it (default and kept rows); the builder's own say nothing. */
  readonly why: string | null;
  /** What 10db's default is, where the builder's value replaces it. */
  readonly tendbDefault: string | null;
}

const OWNED_KEYS: ReadonlySet<string> = new Set(TENDB_CLAUDE_KEYS);

/** The settings object the editor's text holds; none (empty) for text that isn't one. */
function builderSettingsOf(text: string): Readonly<Record<string, unknown>> {
  try {
    return parseClaudeHarnessSettings(text.trim() === '' ? '{}' : text);
  } catch {
    return {};
  }
}

/**
 * What a Claude lane of the project runs with: 10db's defaults, the builder's settings over them, and the
 * keys 10db keeps. `text` is the project's stored settings, or the editor's text while the builder types: text
 * that isn't a settings object counts as none.
 */
export function effectiveClaudeSettings(text: string): readonly EffectiveSetting[] {
  const builder = builderSettingsOf(text);
  const defaults = new Set(TENDB_CLAUDE_DEFAULT_SETTINGS.map((setting) => setting.key));
  const defaultRows = TENDB_CLAUDE_DEFAULT_SETTINGS.map((setting): EffectiveSetting => {
    const own = Object.hasOwn(builder, setting.key);
    return {
      key: setting.key,
      value: JSON.stringify(own ? builder[setting.key] : setting.value),
      source: own ? 'builder' : 'tendb-default',
      why: setting.why,
      tendbDefault: own ? JSON.stringify(setting.value) : null,
    };
  });
  const builderRows = Object.entries(builder)
    .filter(([key]) => !defaults.has(key) && !OWNED_KEYS.has(key))
    .map(([key, value]): EffectiveSetting => ({
      key,
      value: JSON.stringify(value),
      source: 'builder',
      why: null,
      tendbDefault: null,
    }));
  const keptRows = TENDB_CLAUDE_KEYS.map((key): EffectiveSetting => ({
    key,
    value: null,
    source: 'tendb-kept',
    why: KEPT_KEY_WHY[key],
    tendbDefault: null,
  }));
  const hookRows = TENDB_CLAUDE_HOOK_EVENTS.map((event): EffectiveSetting => ({
    key: `hooks.${event}`,
    value: null,
    source: 'tendb-kept',
    why: 'The guard and its rechecks run on this event; a hook of yours could rewrite a call after the guard judged it. Your hooks on other events stay.',
    tendbDefault: null,
  }));
  const envRows = TENDB_CLAUDE_ENV_NAMES.map((name): EffectiveSetting => ({
    key: `env.${name}`,
    value: null,
    source: 'tendb-kept',
    why: "10db sets it on every lane for its sandbox or to stop Claude Code's own loading. The names the account and sandbox set are kept too.",
    tendbDefault: null,
  }));
  return [...defaultRows, ...builderRows, ...keptRows, ...hookRows, ...envRows];
}

/**
 * The editor's text with `key` set to `value`, or removed where `value` is undefined (back to 10db's default).
 * Text that isn't a settings object is replaced by one holding only the key. Pretty-printed as the editor shows it.
 */
export function withClaudeSetting(
  text: string,
  key: string,
  value: ClaudeSettingChoice | undefined,
): string {
  const others = Object.entries(builderSettingsOf(text)).filter(([name]) => name !== key);
  const next = Object.fromEntries(value === undefined ? others : [...others, [key, value]]);
  return Object.keys(next).length === 0 ? '' : JSON.stringify(next, null, 2);
}

/** A config key 10db passes to every Codex lane's thread, and why; the builder's switches don't reach these. */
export interface CodexLaneOverride {
  readonly key: string;
  readonly value: string;
  readonly why: string;
}

/**
 * What 10db passes in the per-session `config` of a Codex lane's thread (`codexThreadConfig`), other than the
 * features table, which Settings lists feature by feature.
 */
export const TENDB_CODEX_LANE_OVERRIDES: readonly CodexLaneOverride[] = [
  {
    key: 'permissions',
    value:
      "10db's lane profile: the checkout writable, the rest of the Mac as the lane sandbox allows",
    why: "The permission profile is how 10db contains the agent; the lane's sandbox is built for each session.",
  },
  {
    key: 'shell_environment_policy',
    value: "inherit none, and only the lane sandbox's own variables",
    why: "A command a lane runs never holds the builder's keys or 10db's server token.",
  },
  {
    key: 'mcp_servers',
    value: "the project's servers, yours, and 10db's own (approval mode approve)",
    why: "Every call goes to the guard's hook, so a server's own approval prompt is skipped.",
  },
  {
    key: 'web_search',
    value: "the project's web search setting, off when none",
    why: "It follows the project's Trust switches rather than a Codex switch.",
  },
  {
    key: 'skills.include_instructions',
    value: 'on when your setup brings skills',
    why: 'Codex tells the model of the skills 10db listed for the lane.',
  },
];

/** One Codex setting a lane runs with, and who set it. */
export interface EffectiveCodexSetting {
  readonly key: string;
  readonly value: string;
  readonly source: 'builder' | 'tendb-kept';
  readonly why: string | null;
}

/**
 * What a Codex lane of the project runs with beyond Codex's own state: the features the builder switched, then
 * 10db's config keys. A feature 10db pins (`CodexFeatureDto.tendb`) is shown in the feature list, not here.
 */
export function effectiveCodexSettings(
  features: Readonly<Record<string, boolean>>,
): readonly EffectiveCodexSetting[] {
  return [
    ...Object.entries(features).map(([name, on]): EffectiveCodexSetting => ({
      key: `features.${name}`,
      value: JSON.stringify(on),
      source: 'builder',
      why: null,
    })),
    ...TENDB_CODEX_LANE_OVERRIDES.map((override): EffectiveCodexSetting => ({
      key: override.key,
      value: override.value,
      source: 'tendb-kept',
      why: override.why,
    })),
  ];
}
