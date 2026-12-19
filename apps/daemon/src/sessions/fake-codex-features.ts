import type { ListedCodexFeature } from './codex-features';

/** What `codex features list` answers where fake sessions run and no Codex is installed (the E2E, UI work). */
export const FAKE_CODEX_FEATURES: readonly ListedCodexFeature[] = [
  { name: 'code_mode', stage: 'under development', enabled: false, title: null, description: null },
  { name: 'hooks', stage: 'stable', enabled: true, title: null, description: null },
  {
    name: 'network_proxy',
    stage: 'experimental',
    enabled: false,
    title: 'Network proxy',
    description:
      'Apply network proxy restrictions to sandboxed sessions that already have network access.',
  },
  { name: 'shell_snapshot', stage: 'stable', enabled: true, title: null, description: null },
  { name: 'undo', stage: 'removed', enabled: false, title: null, description: null },
];
