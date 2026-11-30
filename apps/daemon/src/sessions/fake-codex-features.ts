import type { ListedCodexFeature } from './codex-features';

/** What `codex features list` answers where fake sessions run and no Codex is installed (the E2E, UI work). */
export const FAKE_CODEX_FEATURES: readonly ListedCodexFeature[] = [
  { name: 'code_mode', stage: 'under development', enabled: false },
  { name: 'hooks', stage: 'stable', enabled: true },
  { name: 'network_proxy', stage: 'experimental', enabled: false },
  { name: 'shell_snapshot', stage: 'stable', enabled: true },
  { name: 'undo', stage: 'removed', enabled: false },
];
