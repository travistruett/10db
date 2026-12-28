import { AgentCopyState } from '@10db/contracts';
import type { Provider } from '@10db/contracts';
import { AgentTool } from './agent-pins';
import { HARNESS_TRAITS } from './harness-traits';
import type { AgentTools } from './pinned-tools';

/** What readiness reads of a daemon's agent CLIs. */
interface ToolStatuses {
  statuses(): readonly Pick<
    ReturnType<AgentTools['statuses']>[number],
    'tool' | 'state' | 'path'
  >[];
}

/**
 * Whether the harness's CLI can run a session now: 10db's own copy of it is ready. A daemon that keeps no
 * copies runs a stand-in for Claude and no Codex.
 */
export function toolReadyOn(agents: ToolStatuses | undefined, harness: Provider): boolean {
  const { tool } = HARNESS_TRAITS[harness];
  if (agents === undefined) return tool === AgentTool.Claude;
  const status = agents.statuses().find((s) => s.tool === tool);
  return status?.state === AgentCopyState.Ready && status.path !== null;
}
