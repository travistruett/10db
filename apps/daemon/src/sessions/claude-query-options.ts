import type { Options } from '@anthropic-ai/claude-agent-sdk';
import {
  BUILDER_MCP_SERVER,
  isPlainObject,
  RULES_FILE,
  RULES_LINK,
  TENDB_CLAUDE_ENV_NAMES,
  TENDB_CLAUDE_LANE_DEFAULTS,
  TENDB_CLAUDE_HOOK_EVENTS,
  TENDB_CLAUDE_KEYS,
} from '@10db/contracts';
import type { LaneSandboxSpec, SkillOverrides } from '../sandbox';
import type { ClaudeAutoModeSettings } from './claude-auto-mode';
import { setupPromptText } from './setup-prompt';
import type { FullAccessSettings, LanePermissionMode, ShapeAgentDefinition } from './types';
import { REPLY_RULE } from './unanswered-messages';

/** What the builder's setup adds to a session (trust line §6): its instructions, plugin dirs and listings. */
export interface ClaudeProfileSetup {
  readonly instructions: string | null;
  readonly plugins: readonly string[];
  /** How each of the setup's skills is listed (`SessionSetup.skillOverrides`); a Full access chat ignores it. */
  readonly skillOverrides: SkillOverrides;
}

/**
 * The listing settings a lane and Plan run with: the setup's skill overrides, and Claude Code's own sync of
 * claude.ai plugins off, since 10db brings each synced plugin itself, as the builder's Trust switches have it.
 */
function listingSettings(setup: ClaudeProfileSetup) {
  return {
    syncClaudeAiPlugins: false,
    ...(Object.keys(setup.skillOverrides).length === 0
      ? {}
      : { skillOverrides: { ...setup.skillOverrides } }),
  };
}

/** What a Claude session is for: a lane that works on a task, or Plan's read-only conversation. */
export type ClaudeProfile =
  | {
      readonly kind: 'lane';
      readonly allowedTools: readonly string[];
      /** Built-in tools the lane starts without; the sandbox's own denylist is added to them. */
      readonly disallowedTools: readonly string[];
      /** The mode a sandboxed lane runs in, already resolved (`laneMode`); an unsandboxed one runs in default. */
      readonly permissionMode: LanePermissionMode;
      readonly pluginDir: string;
      /** The session's policy as auto mode's rules; Claude Code reads them only while it runs in auto mode. */
      readonly autoMode: ClaudeAutoModeSettings;
      readonly setup: ClaudeProfileSetup;
      /** Days Claude Code keeps the session's transcript, over the builder's own setting; absent leaves theirs. */
      readonly transcriptDays?: number;
      /** The project's harness settings, merged into the inline settings with 10db's own keys kept; null for none. */
      readonly builderSettings: Readonly<Record<string, unknown>> | null;
      /** The repo's approved hooks, run after the builder's when the lane is sandboxed; null for none. */
      readonly projectHooks?: Readonly<Record<string, unknown>> | null;
      /** Env names the session sets itself (its account's, tool search, the updater switch), kept from the builder's env. */
      readonly tendbEnvNames: readonly string[];
    }
  | {
      readonly kind: 'explore';
      readonly systemPrompt: string;
      readonly tools: readonly string[];
      readonly allowedTools: readonly string[];
      readonly disallowedTools: readonly string[];
      readonly agents: Readonly<Record<string, ShapeAgentDefinition>>;
      readonly setup: ClaudeProfileSetup;
      /** Whether Claude Code keeps each edited file's earlier versions, so the builder can rewind. */
      readonly fileCheckpointing?: boolean;
      /** The window Claude Code compacts the session at, in tokens; absent leaves its own, or the builder's. */
      readonly contextWindow?: number;
      /**
       * The attended policy as auto mode's rules where the session's judge is native (trust line §8):
       * it then runs in auto mode. Null keeps default mode, in which a call no rule covers is carded.
       */
      readonly autoMode: ClaudeAutoModeSettings | null;
      /** The repo's approved hooks; null for none. A Full access chat loads the repo's settings itself. */
      readonly projectHooks?: Readonly<Record<string, unknown>> | null;
    };

export type ClaudeProfileOptions = Pick<
  Options,
  | 'settingSources'
  | 'strictMcpConfig'
  | 'settings'
  | 'settingsDelivery'
  | 'plugins'
  | 'sandbox'
  | 'systemPrompt'
  | 'tools'
  | 'allowedTools'
  | 'disallowedTools'
  | 'agents'
  | 'permissionMode'
  | 'includePartialMessages'
  | 'enableFileCheckpointing'
> & {
  /** Merged over the session env, before AUTOUPDATE_OFF: the sandbox's env and the scrub switch, and a lane's `LANE_ENV`. */
  readonly sandboxEnv: Readonly<Record<string, string>>;
};

/**
 * Claude Code forces `default` mode while `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` is `1`, so a session in
 * auto mode sets it to `0`. The lane profile already denies every non-allowlisted name to Bash by
 * name, and the processes outside the sandbox hold no lane-writable code.
 */
function sandboxEnv(
  sandbox: LaneSandboxSpec,
  mode: LanePermissionMode,
): Readonly<Record<string, string>> {
  return { ...sandbox.env, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: mode === 'auto' ? '0' : '1' };
}

/**
 * A lane's and Plan's inline settings, with the sandbox merged into them, go to Claude Code over stdin. The SDK's default puts them
 * on its command line, which any local account can read, and the builder's `env` can hold a credential.
 */
const SETTINGS_OFF_ARGV = { settingsDelivery: 'initialize' } as const;

const localPlugins = (paths: readonly string[]) =>
  paths.map((path) => ({ type: 'local' as const, path }));

const OWNED_KEYS: ReadonlySet<string> = new Set(TENDB_CLAUDE_KEYS);
const OWNED_HOOKS: ReadonlySet<string> = new Set(TENDB_CLAUDE_HOOK_EVENTS);

const without = (
  record: Readonly<Record<string, unknown>>,
  drop: (key: string) => boolean,
): Record<string, unknown> => Object.fromEntries(Object.entries(record).filter(([k]) => !drop(k)));

/**
 * The builder's harness settings less what 10db keeps: its sandbox, permission and auto mode keys, the hook
 * events it injects (a builder hook there could rewrite a call after the guard judged it), and every env name
 * the session sets itself. Claude Code applies inline settings' env over the process env, so a name left in
 * would replace 10db's value. Every other key is the builder's, unknown ones included.
 */
function builderPart(
  settings: Readonly<Record<string, unknown>>,
  ownedEnv: ReadonlySet<string>,
): Record<string, unknown> {
  const kept = without(settings, (key) => OWNED_KEYS.has(key));
  const { env, hooks } = settings;
  if (isPlainObject(env)) kept['env'] = without(env, (name) => ownedEnv.has(name));
  if (isPlainObject(hooks)) kept['hooks'] = without(hooks, (event) => OWNED_HOOKS.has(event));
  return kept;
}

/**
 * The `hooks` setting with the repo's approved hooks after the builder's, event by event. The events 10db
 * owns are dropped again, whatever the approval holds.
 */
function withProjectHooks(
  builderHooks: unknown,
  projectHooks: Readonly<Record<string, unknown>> | null | undefined,
): Record<string, unknown> | undefined {
  const base = isPlainObject(builderHooks) ? builderHooks : {};
  if (projectHooks === null || projectHooks === undefined)
    return isPlainObject(builderHooks) ? { ...base } : undefined;
  const merged: Record<string, unknown> = { ...base };
  for (const [event, groups] of Object.entries(projectHooks)) {
    if (OWNED_HOOKS.has(event) || !Array.isArray(groups)) continue;
    const earlier = merged[event];
    const before: readonly unknown[] = Array.isArray(earlier) ? earlier : [];
    const added: readonly unknown[] = groups;
    merged[event] = [...before, ...added];
  }
  return merged;
}

function laneOptions(
  profile: Extract<ClaudeProfile, { kind: 'lane' }>,
  sandbox: LaneSandboxSpec | null,
): ClaudeProfileOptions {
  // A lane's base prompt is the SDK's empty custom prompt; the setup adds to it, never the preset.
  const setupPrompt = setupPromptText(profile.setup.instructions, profile.setup.plugins);
  // Inline settings outrank the user's, whose cleanupPeriodDays still reaches the session.
  const kept =
    profile.transcriptDays === undefined ? {} : { cleanupPeriodDays: profile.transcriptDays };
  // A lane commits only through 10db's commit tool, so Claude Code's commit and PR guidance in Bash's
  // description is never followed. Bundled skills stay on: `disableBundledSkills: true` measured about
  // 4k more starting context, not less (`measure:lane-context`).
  // A plugin's and a claude.ai-synced skill's description cost every call; listed by name they stay invocable.
  // Unset, Claude Code writes 1-hour cache on a Claude plan, billed at 2x base input against 1.25x for
  // 5 minutes. A lane calls every few seconds, so the 5-minute cache stays warm and refreshes free.
  // The defaults come from `TENDB_CLAUDE_LANE_DEFAULTS`, which Settings shows the builder beside their own.
  const trimmed = {
    ...TENDB_CLAUDE_LANE_DEFAULTS,
    ...listingSettings(profile.setup),
  };
  const env = sandbox
    ? { ...sandboxEnv(sandbox, profile.permissionMode), ...LANE_ENV }
    : { ...LANE_ENV };
  const builder: Record<string, unknown> =
    profile.builderSettings === null
      ? {}
      : builderPart(
          profile.builderSettings,
          new Set([...profile.tendbEnvNames, ...Object.keys(env), ...TENDB_CLAUDE_ENV_NAMES]),
        );
  // The builder's listing of a skill wins for that skill; every other skill keeps the setup's listing.
  const listed = builder['skillOverrides'];
  if (isPlainObject(listed))
    builder['skillOverrides'] = { ...profile.setup.skillOverrides, ...listed };
  // An unsandboxed lane loads the repo's settings file itself, hooks included, so only a sandboxed one adds them.
  if (sandbox) {
    const hooks = withProjectHooks(builder['hooks'], profile.projectHooks);
    if (hooks !== undefined) builder['hooks'] = hooks;
  }
  return {
    // Never 'user' or 'local': user hooks and plugins stay out (spec §3), and settings.local.json can switch billing.
    // A sandboxed session loads no settings file at all, so the repo can't loosen its sandbox or its permissions.
    // 'project' would also load CLAUDE.md and .claude/rules, which the setup prompt already holds as the Trust
    // switches allow; the lane env turns Claude Code's own loading off (`LANE_ENV`).
    settingSources: sandbox ? [] : ['project'],
    // Claude Code reads no MCP config itself. No `mcpServers` here either: the SDK would put them on claude's
    // command line, readable by any local account. They arrive over the control channel (setMcpServers).
    strictMcpConfig: true,
    ...SETTINGS_OFF_ARGV,
    // Set explicitly: the builder's own autoCompactEnabled: false (global ~/.claude.json) reaches the session despite
    // settingSources. Compaction stays on as the emergency fallback. Claude Code reads `autoMode` only from user,
    // managed or inline settings, never the repository's, so a repository cannot loosen the classifier's rules. The
    // SDK's `settings` type has no `autoMode`; the object comes from `renderClaudeAutoMode`, which validates it.
    // Auto memory loads whatever settingSources says, so a lane turns it off: it adds the builder's memory
    // index to every call, and a lane's own notes belong in its task, not in a memory shared across tasks.
    // The builder's harness settings come over these defaults and under the keys 10db keeps (`builderPart`).
    settings: sandbox
      ? {
          ...trimmed,
          ...kept,
          ...builder,
          permissions: { ask: [...sandbox.askRules] },
          autoMode: profile.autoMode,
        }
      : { ...trimmed, ...kept, ...builder },
    ...(sandbox ? { sandbox: sandbox.settings } : {}),
    disallowedTools: [...profile.disallowedTools, ...(sandbox?.disallowedTools ?? [])],
    ...(setupPrompt === null ? {} : { systemPrompt: { type: 'custom', prompt: setupPrompt } }),
    // The harness first, then the setup's: never a plugin's install path (`sandbox/setup-dir.ts`).
    plugins: [{ type: 'local', path: profile.pluginDir }, ...localPlugins(profile.setup.plugins)],
    allowedTools: [...profile.allowedTools],
    // In default mode what no allow rule covers reaches canUseTool. Only a sandboxed lane may run in
    // auto mode, whose classifier approves calls itself; an unsandboxed session never does.
    permissionMode: sandbox ? profile.permissionMode : 'default',
    // The partial frames carry the text and reasoning deltas the session reports as they arrive.
    includePartialMessages: true,
    sandboxEnv: env,
  };
}

/**
 * A lane's instructions come only from 10db's reader, which honours the Trust switches, path-scoped rules and
 * the size cap; Claude Code loading CLAUDE.md and the rules itself would send them twice, or past a switch.
 */
const LANE_ENV = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } as const;

/** An agent with no model of its own runs on the session's; a call may still name one. */
const agentsOf = (profile: Extract<ClaudeProfile, { kind: 'explore' }>) =>
  Object.fromEntries(
    Object.entries(profile.agents).map(([name, agent]) => [
      name,
      {
        description: agent.description,
        prompt: agent.prompt,
        tools: [...agent.tools],
        model: agent.model ?? 'inherit',
      },
    ]),
  );

/** Compaction for a session the builder attends: always on, at Claude Code's own window unless the session names one. */
const compactionSettings = ({ contextWindow }: Extract<ClaudeProfile, { kind: 'explore' }>) => ({
  autoCompactEnabled: true,
  ...(contextWindow === undefined ? {} : { autoCompactWindow: contextWindow }),
});

/** What a chat's or Plan's prompt carries after Claude Code's own: its own, the reply rule, the setup's. */
const exploreAppend = (systemPrompt: string, setupAppend: string | null): string =>
  [systemPrompt, REPLY_RULE, setupAppend].filter(Boolean).join('\n\n');

/**
 * Plan's options (Shape spec §5.2): no settings file and never the harness (its skills and personas are
 * for lanes), only the setup's plugin dirs; commands in a read-only lane sandbox. On a native judge it
 * runs in auto mode under the attended policy; otherwise in `default` mode, in which a call no allow
 * rule covers reaches the permission broker.
 */
function exploreOptions(
  profile: Extract<ClaudeProfile, { kind: 'explore' }>,
  sandbox: LaneSandboxSpec | null,
): ClaudeProfileOptions {
  const setupAppend = setupPromptText(profile.setup.instructions, profile.setup.plugins);
  const mode: LanePermissionMode = profile.autoMode === null ? 'default' : 'auto';
  // Claude Code reads `autoMode` only from inline settings here, never the repository's.
  const autoMode = profile.autoMode === null ? {} : { autoMode: profile.autoMode };
  const listing = listingSettings(profile.setup);
  const projectHooks = withProjectHooks(undefined, profile.projectHooks);
  // Passed through as the lane passes the builder's settings: Claude Code validates it and reports errors.
  const hooks: Record<string, unknown> = projectHooks === undefined ? {} : { hooks: projectHooks };
  return {
    settingSources: [],
    strictMcpConfig: true,
    ...SETTINGS_OFF_ARGV,
    settings: sandbox
      ? {
          ...compactionSettings(profile),
          permissions: { ask: [...sandbox.askRules] },
          ...autoMode,
          ...listing,
          ...hooks,
        }
      : { ...compactionSettings(profile), ...autoMode, ...listing, ...hooks },
    ...(sandbox ? { sandbox: sandbox.settings } : {}),
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: exploreAppend(profile.systemPrompt, setupAppend),
    },
    ...(profile.setup.plugins.length === 0 ? {} : { plugins: localPlugins(profile.setup.plugins) }),
    ...(profile.fileCheckpointing === true ? { enableFileCheckpointing: true } : {}),
    tools: [...profile.tools],
    allowedTools: [...profile.allowedTools],
    disallowedTools: [...profile.disallowedTools, ...(sandbox?.disallowedTools ?? [])],
    agents: agentsOf(profile),
    permissionMode: mode,
    includePartialMessages: true,
    // Claude Code forces default mode while the scrub is on, so auto mode turns it off; in default mode
    // it keeps the processes outside the sandbox free of the session's variables.
    sandboxEnv: sandbox ? sandboxEnv(sandbox, mode) : {},
  };
}

/**
 * A Full access chat's options: Claude Code as the builder's terminal runs it. Every settings file loads
 * (`user`, `project`, `local`), Claude Code reads the MCP config, plugins and hooks itself, and its own
 * checks decide what to ask, in auto mode where it runs and in `default` where a key is in the env. There is
 * no sandbox and no ask rule; Claude Code's default tools stay. Only an account whose config folder is not
 * the builder's own gets 10db's relay of the builder's plugins and instructions, since `user` is then the
 * account's folder and holds none of them.
 */
export function fullAccessOptions(
  profile: Extract<ClaudeProfile, { kind: 'explore' }>,
  full: FullAccessSettings,
): ClaudeProfileOptions {
  const setupAppend = full.ownSetup
    ? null
    : setupPromptText(profile.setup.instructions, profile.setup.plugins);
  return {
    settingSources: ['user', 'project', 'local'],
    strictMcpConfig: false,
    // These hold no secret (the helper names a Keychain item), and sent over stdin Claude Code leaves
    // `apiKeySource` out of the account it reports, by which `checkAccount` knows the helper is in use.
    settingsDelivery: 'argv',
    settings: {
      ...compactionSettings(profile),
      // The builder's settings hold the server 10db adds for their own sessions; a chat has 10db's tools already.
      // Claude Code joins this list with theirs.
      deniedMcpServers: [{ serverName: BUILDER_MCP_SERVER }],
      // So has it the rules file 10db keeps for those sessions: this chat's prompt holds the same rules already.
      claudeMdExcludes: [`**/${RULES_FILE}`, `**/${RULES_LINK}`],
      ...(full.apiKeyHelper === null ? {} : { apiKeyHelper: full.apiKeyHelper }),
    },
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: exploreAppend(profile.systemPrompt, setupAppend),
    },
    ...(full.ownSetup || profile.setup.plugins.length === 0
      ? {}
      : { plugins: localPlugins(profile.setup.plugins) }),
    enableFileCheckpointing: true,
    allowedTools: [...profile.allowedTools],
    disallowedTools: [...profile.disallowedTools],
    agents: agentsOf(profile),
    permissionMode: full.permissionMode,
    includePartialMessages: true,
    sandboxEnv: full.scrub ? { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' } : {},
  };
}

/** Every SDK option that depends on the profile and the sandbox; the session adds the rest. */
export function claudeQueryOptions(
  profile: ClaudeProfile,
  sandbox: LaneSandboxSpec | null,
): ClaudeProfileOptions {
  switch (profile.kind) {
    case 'lane':
      return laneOptions(profile, sandbox);
    case 'explore':
      return exploreOptions(profile, sandbox);
  }
}
