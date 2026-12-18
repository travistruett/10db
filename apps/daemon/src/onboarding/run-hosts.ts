import type { CopyId, OnboardingStep, PermissionRuleDto } from '@10db/contracts';
import type { GateRequest, GateResult, GateRunner } from '../verify';

// The network hosts an onboarding proof allows for itself, kept in memory and never as a stored rule:
// they last for one proof's copies and are gone with the daemon. A copy is watched from when it is cut,
// and every host its gate runs were refused is remembered, under the step the proof was at, for the proof
// to read.

const NETWORK_TOOL = 'SandboxNetworkAccess';

/** What a step's own commands were refused. */
export interface StepRefusal {
  /** The hosts refused, in the order first refused, each once. */
  readonly hosts: readonly string[];
  /** True when a command of the step that was refused a host then exited non-zero or ran out of time. */
  readonly failed: boolean;
}

export interface RunHosts {
  /**
   * Watches a copy, if it is not already, and lets its gate runs reach `hosts` as well; the hosts those
   * runs are refused are noted from then on.
   */
  allowForCopy(copyId: CopyId, hosts: readonly string[]): void;
  /** The proof is at `step`: the runs of the copy from now on are the step's, until it names another. */
  step(copyId: CopyId, step: OnboardingStep): void;
  /**
   * Stops watching `copyId` and answers, per step, what the commands run while the proof was at it were
   * refused. A step that ran no command is not there. A kept run's later refusals are read now.
   */
  release(copyId: CopyId): ReadonlyMap<OnboardingStep, StepRefusal>;
  /** A gate that applies this registry to the runs of the copies it watches. */
  gate(inner: GateRunner): GateRunner;
}

interface Refusals {
  readonly hosts: readonly string[];
  readonly failed: boolean;
  /** The hosts a kept run has been refused up to now, for the app's processes keep running after it. */
  readonly now: (() => readonly string[]) | undefined;
}

interface Watched {
  readonly allowed: Set<string>;
  step: OnboardingStep | null;
  readonly runs: Map<OnboardingStep, Refusals[]>;
}

export function createRunHosts(): RunHosts {
  const watched = new Map<CopyId, Watched>();

  const api: RunHosts = {
    allowForCopy(copyId, hosts) {
      const entry = watched.get(copyId) ?? {
        allowed: new Set<string>(),
        step: null,
        runs: new Map(),
      };
      watched.set(copyId, entry);
      for (const host of hosts) entry.allowed.add(host);
    },
    step(copyId, step) {
      const entry = watched.get(copyId);
      if (entry !== undefined) entry.step = step;
    },
    release(copyId) {
      const entry = watched.get(copyId);
      watched.delete(copyId);
      const refusals = new Map<OnboardingStep, StepRefusal>();
      for (const [step, runs] of entry?.runs ?? []) {
        const hosts = new Set<string>();
        for (const run of runs)
          for (const host of [...run.hosts, ...(run.now?.() ?? [])]) hosts.add(host);
        refusals.set(step, {
          hosts: [...hosts],
          failed: runs.some((run) => run.failed && run.hosts.length > 0),
        });
      }
      return refusals;
    },
    gate(inner) {
      return {
        async run(request: GateRequest): Promise<GateResult> {
          const entry = request.copyId == null ? undefined : watched.get(request.copyId);
          if (entry === undefined) return inner.run(request);
          const { step } = entry;
          // Built as `sandbox/project-access.ts` reads a stored host rule: a tool name and the host.
          const extra: Pick<PermissionRuleDto, 'toolName' | 'pattern'>[] = [...entry.allowed].map(
            (host) => ({ toolName: NETWORK_TOOL, pattern: host }),
          );
          const result = await inner.run({
            ...request,
            rules: [...request.rules, ...extra],
            reportEveryBlockedHost: true,
          });
          if (step !== null) {
            const runs = entry.runs.get(step) ?? [];
            runs.push({
              hosts: [...result.blockedHosts],
              failed: result.exitCode !== 0,
              now: result.blockedHostsNow,
            });
            entry.runs.set(step, runs);
          }
          return result;
        },
      };
    },
  };
  return api;
}
