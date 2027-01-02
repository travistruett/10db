import {
  AgentSkillNotInstallable,
  errorText,
  EventType,
  type AgentSkillStatus,
} from '@10db/contracts';
import { readAppSetting, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import {
  inspectAgentSkill,
  installAgentSkill,
  readSkillVersion,
  uninstallAgentSkill,
} from './install';
import type { McpRegistration } from './mcp-registration';
import { inspectRules, installRules, uninstallRules } from './rules-file';

export { installedSkillDir } from './install';
export { openSkillMailbox, type SkillMailbox } from './mailbox';
export { appBridge, createMcpRegistration, type BridgeCommand } from './mcp-registration';

export const AGENT_SKILL_SETTING = 'agent_skill_enabled';

/** Whether this daemon may write the skill into the builder's home, and where the shipped copy is. */
export type AgentSkillPlacement =
  | { readonly kind: 'installable'; readonly shippedDir: string }
  | {
      readonly kind: 'not_installable';
      readonly reason: AgentSkillNotInstallable;
      readonly shippedDir: string | null;
    };

/**
 * A run from source has no shipped copy; a daemon on a data dir other than the app's is a throwaway one
 * (a test, a second instance) and must not write into the builder's home; the app's own daemon installs.
 */
export function agentSkillPlacement(
  shippedDir: string | null,
  dataDir: string,
  appDataDir: string,
): AgentSkillPlacement {
  if (shippedDir === null)
    return { kind: 'not_installable', reason: AgentSkillNotInstallable.FromSource, shippedDir };
  if (dataDir !== appDataDir)
    return { kind: 'not_installable', reason: AgentSkillNotInstallable.OtherDataDir, shippedDir };
  return { kind: 'installable', shippedDir };
}

export interface AgentSkill {
  status(): AgentSkillStatus;
  /** Saves the setting, then installs or uninstalls when this daemon may; otherwise only saves it. */
  setEnabled(enabled: boolean): AgentSkillStatus;
  /** Installs when enabled and installable. A failure is logged and kept for `status`, never thrown. */
  atStart(): void;
  /** Settles 10db's MCP server in each agent tool, in the background; called once the daemon serves. */
  onceServing(): void;
  /** Writes the builder's rules for every project again, after one changed. */
  rulesChanged(): void;
  /** Waits a short while for a change to an agent tool's settings that is under way. */
  stop(): Promise<void>;
  /** The version the app ships; null when it ships none. */
  shippedVersion(): string | null;
}

const StoredEnabled = z.boolean();

export function createAgentSkill(deps: {
  readonly state: StateStore;
  readonly placement: AgentSkillPlacement;
  readonly home: string;
  /** Null where the app's bridge or its agent CLIs are missing: from source, in a test, on fake sessions. */
  readonly servers: McpRegistration | null;
  /** The builder's rules for every project, as the file their own sessions load; null when there are none. */
  readonly rules: () => string | null;
  readonly logger: Logger;
}): AgentSkill {
  const { placement, home } = deps;
  // Under the skill's own placement rule: a throwaway daemon must not write into the builder's tools either.
  const servers = placement.kind === 'installable' ? deps.servers : null;
  let lastError: string | null = null;
  let rulesError: string | null = null;

  const enabled = (): boolean => {
    return readAppSetting(deps.state.db, AGENT_SKILL_SETTING, StoredEnabled, true);
  };
  // Read once: the daemon enforces this version, so Settings and GET /agent-skill report it too.
  const version = placement.shippedDir === null ? null : readSkillVersion(placement.shippedDir);
  const shippedVersion = (): string | null => version;

  const applyRules = (): void => {
    if (placement.kind !== 'installable') return;
    try {
      const text = enabled() ? deps.rules() : null;
      if (text === null) uninstallRules(home);
      else installRules(home, text);
      rulesError = null;
    } catch (error) {
      rulesError = `The rules for your own sessions: ${errorText(error)}`;
      deps.logger.warn({ error: rulesError }, 'rules file failed');
    }
  };

  const applySkill = (): void => {
    if (placement.kind !== 'installable') return;
    try {
      if (enabled()) {
        if (readSkillVersion(placement.shippedDir) !== version) {
          lastError =
            'The shipped skill changed on disk since 10db started; restart 10db to install it.';
          return;
        }
        const failed = installAgentSkill(home, placement.shippedDir);
        lastError = failed?.message ?? null;
        if (failed) deps.logger.warn({ error: failed.message }, 'agent skill link failed');
      } else {
        uninstallAgentSkill(home);
        lastError = null;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      deps.logger.warn({ error: lastError }, 'agent skill install failed');
    }
  };

  const apply = (): void => {
    applySkill();
    applyRules();
  };

  const status = (): AgentSkillStatus => {
    const found = inspectAgentSkill(home);
    return {
      enabled: enabled(),
      installable: placement.kind === 'installable' ? true : { reason: placement.reason },
      version: shippedVersion(),
      installedVersion: found.installedVersion,
      links: found.links,
      rules: placement.kind === 'installable' ? inspectRules(home) : null,
      servers: servers?.servers() ?? [],
      error: lastError ?? rulesError,
    };
  };

  return {
    status,
    setEnabled(next) {
      deps.state.write((ctx) => {
        setAppSetting(ctx, AGENT_SKILL_SETTING, next);
        ctx.emit({
          type: EventType.SettingsChanged,
          entityType: 'app_setting',
          entityId: AGENT_SKILL_SETTING,
          data: { enabled: next },
        });
      });
      apply();
      servers?.apply(next);
      return status();
    },
    atStart: apply,
    rulesChanged: applyRules,
    onceServing() {
      servers?.apply(enabled());
    },
    async stop() {
      await servers?.stop();
    },
    shippedVersion,
  };
}
