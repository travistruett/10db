import { harnessesOf } from '@10db/contracts';
import { getAccountRow, listAccounts, type DbReader } from '@10db/db';
import { HARNESS_TRAITS, type AgentTool, type AgentTrial, type Launcher } from '../environment';
import { checkAccount, type AgentAdapter } from '../sessions';
import { unready } from './readiness';
import type { StartGate } from './start-gate';

export interface AgentTrialDeps {
  readonly db: DbReader;
  readonly launcher: Pick<Launcher, 'probe'>;
  readonly startGate: Pick<StartGate, 'acquire'>;
  readonly dataDir: string;
  /** An adapter on the copy at `path`, built as sessions build theirs; stopped after the check. */
  readonly adapterFor: (tool: AgentTool, path: string) => AgentAdapter;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The account check 10db makes before a session, run on a candidate copy before new sessions use it: on
 * a ready account of the harness that runs the tool, the default first (Claude Code for a Claude plan,
 * Bedrock or an API key; Codex for a ChatGPT plan). With no ready account the copy passes on its
 * `--version` alone, so a builder who has not signed in yet is not held back.
 */
export function createAgentTrial(deps: AgentTrialDeps): AgentTrial {
  return async (tool, path) => {
    const candidates = listAccounts(deps.db)
      .filter((account) => {
        const harness = harnessesOf(account.kind)[0];
        return harness !== undefined && HARNESS_TRAITS[harness].tool === tool;
      })
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    for (const account of candidates) {
      const row = getAccountRow(deps.db, account.id);
      if (unready(row) !== null) continue;
      let launch: ReturnType<Launcher['probe']>;
      try {
        launch = deps.launcher.probe(row);
      } catch {
        // A locked Keychain or a missing secret says nothing about the release: try the next account.
        continue;
      }
      const adapter = deps.adapterFor(tool, path);
      const release = await deps.startGate.acquire(account.id);
      try {
        const seen = await adapter.probeAccount({
          kind: row.kind,
          harness: launch.expect.harness,
          cwd: deps.dataDir,
          env: launch.env,
        });
        const refusal = checkAccount(launch.expect, seen);
        return refusal === null ? { ok: true } : { ok: false, reason: refusal.message };
      } catch (error) {
        // The account could not be read at all, which a provider that can't be reached causes too: no
        // verdict on the release, so it is tried again at the next poll.
        return {
          ok: false,
          unreachable: true,
          reason: `it could not read account "${account.label}": ${messageOf(error)}`,
        };
      } finally {
        release();
        await adapter.stop?.();
      }
    }
    return { ok: true };
  };
}
