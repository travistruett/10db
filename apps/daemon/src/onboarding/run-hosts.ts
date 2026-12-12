import type { CopyId, PermissionRuleDto } from '@10db/contracts';
import type { GateRequest, GateResult, GateRunner } from '../verify';

// The network hosts an onboarding proof allows for itself, kept in memory and never as a stored rule:
// they last for one proof's copies and are gone with the daemon. A copy is watched from when it is cut,
// and every host its gate runs were refused is remembered for the proof to read.

const NETWORK_TOOL = 'SandboxNetworkAccess';

export interface RunHosts {
  /**
   * Watches a copy, if it is not already, and lets its gate runs reach `hosts` as well; the hosts those
   * runs are refused are noted from then on.
   */
  allowForCopy(copyId: CopyId, hosts: readonly string[]): void;
  /**
   * Stops watching `copyId` and answers the hosts its latest run was refused, in the order first refused: the
   * proof's steps run one after another, so the last command to run is the failed step's.
   */
  release(copyId: CopyId): readonly string[];
  /** A gate that applies this registry to the runs of the copies it watches. */
  gate(inner: GateRunner): GateRunner;
}

interface Watched {
  readonly allowed: Set<string>;
  refused: string[];
}

export function createRunHosts(): RunHosts {
  const watched = new Map<CopyId, Watched>();

  const api: RunHosts = {
    allowForCopy(copyId, hosts) {
      const entry = watched.get(copyId) ?? { allowed: new Set<string>(), refused: [] };
      watched.set(copyId, entry);
      for (const host of hosts) entry.allowed.add(host);
    },
    release(copyId) {
      const refused = watched.get(copyId)?.refused ?? [];
      watched.delete(copyId);
      return refused;
    },
    gate(inner) {
      return {
        async run(request: GateRequest): Promise<GateResult> {
          const entry = request.copyId == null ? undefined : watched.get(request.copyId);
          if (entry === undefined) return inner.run(request);
          // Built as `sandbox/project-access.ts` reads a stored host rule: a tool name and the host.
          const extra: Pick<PermissionRuleDto, 'toolName' | 'pattern'>[] = [...entry.allowed].map(
            (host) => ({ toolName: NETWORK_TOOL, pattern: host }),
          );
          const result = await inner.run({
            ...request,
            rules: [...request.rules, ...extra],
            reportEveryBlockedHost: true,
          });
          entry.refused = [...result.blockedHosts];
          return result;
        },
      };
    },
  };
  return api;
}
