import { Provider } from '@10db/contracts';

/** The name a card gives the agent that asks. */
export const AGENT_NAME: Readonly<Record<Provider, string>> = {
  [Provider.Claude]: 'Claude Code',
  [Provider.Codex]: 'Codex',
};

/** What the agent says a call is for, closed with a full stop where it has no end punctuation. */
export function closedReason(said: string): string {
  return said === '' || /[.!?…:;)"'”’]$/.test(said) ? said : `${said}.`;
}
