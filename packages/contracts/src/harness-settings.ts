import { z } from 'zod';

/**
 * Every top-level key of Claude Code's settings, as the Agent SDK's `Settings` type lists them. The daemon
 * checks this list against the SDK's type (`sessions/claude-settings-keys.ts`), so an SDK bump that adds or
 * drops a key fails its typecheck until the list follows.
 */
export const CLAUDE_SETTINGS_KEYS = [
  '$schema',
  'apiKeyHelper',
  'proxyAuthHelper',
  'awsCredentialExport',
  'awsAuthRefresh',
  'gcpAuthRefresh',
  'processWrapper',
  'policyHelper',
  'fileSuggestion',
  'respectGitignore',
  'cleanupPeriodDays',
  'desktopSessionCleanupPeriodDays',
  'syncClaudeAiSkills',
  'syncClaudeAiPlugins',
  'skillListingMaxDescChars',
  'skillListingBudgetFraction',
  'wslInheritsWindowsSettings',
  'env',
  'attribution',
  'attributionProject',
  'attributionProjectPolicy',
  'includeCoAuthoredBy',
  'includeGitInstructions',
  'permissions',
  'model',
  'fallbackModel',
  'availableModels',
  'enforceAvailableModels',
  'availableModelsMatch',
  'deniedModels',
  'modelOverrides',
  'modelPicker',
  'modelPricing',
  'enableAllProjectMcpServers',
  'enabledMcpjsonServers',
  'disabledMcpjsonServers',
  'disableClaudeAiConnectors',
  'skillOverrides',
  'disableBundledSkills',
  'managedMcpServers',
  'allowedMcpServers',
  'deniedMcpServers',
  'hooks',
  'worktree',
  'disableAllHooks',
  'disableAgentView',
  'disableRemoteControl',
  'disableWorkflows',
  'disableArtifact',
  'enableArtifact',
  'enableWorkflows',
  'workflowSizeGuideline',
  'workflowKeywordTriggerEnabled',
  'disableSkillShellExecution',
  'defaultShell',
  'bashEditDiffEnabled',
  'bashOutputMaxChars',
  'taskOutputMaxChars',
  'respondToBashCommands',
  'allowManagedHooksOnly',
  'allowedHttpHookUrls',
  'httpHookAllowedEnvVars',
  'allowManagedPermissionRulesOnly',
  'allowManagedMcpServersOnly',
  'allowAllClaudeAiMcps',
  'allowClaudeInChromeWithManagedMcp',
  'strictPluginOnlyCustomization',
  'statusLine',
  'prUrlTemplate',
  'footerLinksRegexes',
  'subagentStatusLine',
  'enabledPlugins',
  'prependPlugins',
  'appendPlugins',
  'extraKnownMarketplaces',
  'additionalMarketplaces',
  'strictKnownMarketplaces',
  'allowedMarketplaces',
  'blockedMarketplaces',
  'disableCommandPluginSources',
  'disableSideloadFlags',
  'pluginSuggestionMarketplaces',
  'forceLoginMethod',
  'forceLoginGatewayUrl',
  'gatewayInternalNetworks',
  'parentSettingsBehavior',
  'managedSourcesBehavior',
  'forceLoginOrgUUID',
  'allowedProviders',
  'forceRemoteSettingsRefresh',
  'otelHeadersHelper',
  'outputStyle',
  'viewMode',
  'language',
  'skipWebFetchPreflight',
  'sandbox',
  'feedbackSurveyRate',
  'feedbackDrafts',
  'spinnerTipsEnabled',
  'spinnerVerbs',
  'spinnerTipsOverride',
  'syntaxHighlightingDisabled',
  'maxProseWidth',
  'spellcheck',
  'terminalTitleFromRename',
  'promptCacheTtl',
  'subagentPromptCacheTtl',
  'alwaysThinkingEnabled',
  'effortLevel',
  'maxEffortLevel',
  'modelSettings',
  'ultracode',
  'autoCompactWindow',
  'advisorModel',
  'fastMode',
  'fastModePerSessionOptIn',
  'promptSuggestionEnabled',
  'emojiCompletionEnabled',
  'showClearContextOnPlanAccept',
  'askUserQuestionTimeout',
  'dialogExpiry',
  'agent',
  'companyAnnouncements',
  'pluginConfigs',
  'remote',
  'autoUpdatesChannel',
  'minimumVersion',
  'requiredMinimumVersion',
  'requiredMaximumVersion',
  'plansDirectory',
  'tui',
  'voice',
  'channelsEnabled',
  'allowedChannelPlugins',
  'prefersReducedMotion',
  'timeFormat',
  'timeZone',
  'autoMemoryEnabled',
  'autoMemoryDirectory',
  'autoDreamEnabled',
  'showThinkingSummaries',
  'skipDangerousModePermissionPrompt',
  'disableAutoMode',
  'sshConfigs',
  'sshHostCommands',
  'claudeMd',
  'claudeMdExcludes',
  'pluginTrustMessage',
  'theme',
  'editorMode',
  'keybindingFlavor',
  'vimInsertModeRemaps',
  'verbose',
  'preferredNotifChannel',
  'autoCompactEnabled',
  'precomputeCompactionEnabled',
  'idleCompaction',
  'switchModelsOnFlag',
  'autoContinueAtUsageLimit',
  'autoScrollEnabled',
  'wheelScrollAccelerationEnabled',
  'fileCheckpointingEnabled',
  'showTurnDuration',
  'showMessageTimestamps',
  'terminalProgressBarEnabled',
  'todoFeatureEnabled',
  'teammateMode',
  'remoteControlAtStartup',
  'isolatePeerMachines',
  'daemonColdStart',
  'crossSessionInbound',
  'autoUploadSessions',
  'inputNeededNotifEnabled',
  'agentPushNotifEnabled',
  'skipAutoPermissionPrompt',
  'useAutoModeDuringPlan',
  'autoMode',
  'disableDeepLinkRegistration',
  'voiceEnabled',
  'defaultView',
] as const;
export type ClaudeSettingsKey = (typeof CLAUDE_SETTINGS_KEYS)[number];

/** Top-level keys 10db sets on every Claude lane for its sandbox and permissions; a builder's value for them is dropped. */
export const TENDB_CLAUDE_KEYS = [
  'sandbox',
  'permissions',
  'autoMode',
  'disableAllHooks',
] as const satisfies readonly ClaudeSettingsKey[];

/**
 * Hook events 10db injects on a lane (the guard, its rechecks) or that answer a permission in its place; a
 * builder's hooks for them are dropped, since one could rewrite a call after the guard judged it.
 */
export const TENDB_CLAUDE_HOOK_EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'ConfigChange',
  'PermissionRequest',
] as const;

/**
 * Env names 10db sets on every Claude lane, named in the editor. The daemon also keeps every name the
 * session's account and sandbox set, which differ per account and are not listed here.
 */
export const TENDB_CLAUDE_ENV_NAMES = [
  'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB',
  'CLAUDE_CODE_DISABLE_CLAUDE_MDS',
  'DISABLE_AUTOUPDATER',
] as const;

/** The most text the editor stores, in UTF-16 code units. */
export const CLAUDE_HARNESS_SETTINGS_MAX = 16_384;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why the text is not a settings object, or null when it is one. */
function settingsProblem(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return `Not valid JSON: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (!isPlainObject(parsed)) return 'The settings must be a JSON object: { … }';
  const env = parsed['env'];
  if (env === undefined) return null;
  if (!isPlainObject(env)) return '"env" must be an object of names to text values';
  const bad = Object.entries(env).find(([, value]) => typeof value !== 'string');
  return bad === undefined ? null : `env.${bad[0]} must be text, in quotes`;
}

/** The builder's Claude settings JSON for a project's lanes, as they typed it. */
export const ClaudeHarnessSettingsText = z
  .string()
  .max(CLAUDE_HARNESS_SETTINGS_MAX)
  .superRefine((text, ctx) => {
    const problem = settingsProblem(text);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  });
export type ClaudeHarnessSettingsText = z.infer<typeof ClaudeHarnessSettingsText>;

/**
 * The settings object of text `ClaudeHarnessSettingsText` accepted. Throws on text it would refuse, so
 * call it only on stored or validated text.
 */
export function parseClaudeHarnessSettings(text: string): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(ClaudeHarnessSettingsText.parse(text));
  if (!isPlainObject(parsed)) throw new TypeError('Harness settings are not an object');
  return parsed;
}

/** What the editor says about the text: why it can't be saved, keys Claude Code doesn't know, and keys 10db sets. */
export interface ClaudeHarnessNotes {
  readonly invalid: string | null;
  readonly unknownKeys: readonly string[];
  /** `sandbox`, `hooks.PreToolUse`, `env.DISABLE_AUTOUPDATER`: what the lane runs with 10db's value of. */
  readonly tendbKeys: readonly string[];
}

const KNOWN_KEYS: ReadonlySet<string> = new Set(CLAUDE_SETTINGS_KEYS);
const OWNED_KEYS: ReadonlySet<string> = new Set(TENDB_CLAUDE_KEYS);
const OWNED_HOOKS: ReadonlySet<string> = new Set(TENDB_CLAUDE_HOOK_EVENTS);
const OWNED_ENV: ReadonlySet<string> = new Set(TENDB_CLAUDE_ENV_NAMES);

/** Notes on the builder's settings text. Any env name is accepted: Claude Code leaves `env` free-form. */
export function claudeHarnessNotes(text: string): ClaudeHarnessNotes {
  const invalid =
    text.length > CLAUDE_HARNESS_SETTINGS_MAX
      ? `At most ${String(CLAUDE_HARNESS_SETTINGS_MAX)} characters`
      : settingsProblem(text);
  if (invalid !== null) return { invalid, unknownKeys: [], tendbKeys: [] };
  const settings = parseClaudeHarnessSettings(text);
  const keys = Object.keys(settings);
  const hooks = settings['hooks'];
  const env = settings['env'];
  return {
    invalid: null,
    unknownKeys: keys.filter((key) => !KNOWN_KEYS.has(key)),
    tendbKeys: [
      ...keys.filter((key) => OWNED_KEYS.has(key)),
      ...(isPlainObject(hooks)
        ? Object.keys(hooks)
            .filter((event) => OWNED_HOOKS.has(event))
            .map((event) => `hooks.${event}`)
        : []),
      ...(isPlainObject(env)
        ? Object.keys(env)
            .filter((name) => OWNED_ENV.has(name))
            .map((name) => `env.${name}`)
        : []),
    ],
  };
}
