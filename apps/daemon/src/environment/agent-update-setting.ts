import type { AgentUpdatesDto } from '@10db/contracts';
import { deleteAppSetting, getAppSetting, setAppSetting, type DbReader } from '@10db/db';
import type { StateStore } from '../events';

/** The switch for adopting newer agent CLI releases: the builder's choice, absent until they make one. */
export const AGENT_UPDATE_ENABLED_KEY = 'agent_update.enabled';

/** On until the builder turns it off; a new major is never adopted by itself either way. */
export function agentUpdateSetting(db: DbReader): AgentUpdatesDto {
  const stored = getAppSetting(db, AGENT_UPDATE_ENABLED_KEY);
  return typeof stored === 'boolean'
    ? { enabled: stored, isDefault: false }
    : { enabled: true, isDefault: true };
}

/** Stores the builder's choice; null forgets it, so the default applies again. */
export function setAgentUpdateChoice(state: StateStore, enabled: boolean | null): void {
  state.write((ctx) => {
    if (enabled === null) deleteAppSetting(ctx, AGENT_UPDATE_ENABLED_KEY);
    else setAppSetting(ctx, AGENT_UPDATE_ENABLED_KEY, enabled);
  });
}
