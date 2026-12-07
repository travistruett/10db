import { Provider } from './states';

/** What the builder reads for each harness. */
export const HARNESS_LABEL = {
  [Provider.Claude]: 'Claude Code',
  [Provider.Codex]: 'Codex',
} as const satisfies Record<Provider, string>;
