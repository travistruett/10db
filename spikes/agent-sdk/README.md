# Agent SDK spikes

A throwaway probe that tests the Agent SDK assumptions in the 10db spec (§14) against the installed `claude` and
the builder's own subscription. It is not part of the pnpm workspace, and nothing imports it.

- Node: the project targets Node 26 (M0 pins it). Any Node ≥ 24 runs it.
- Install from the repo root: `pnpm --dir spikes/agent-sdk install --ignore-workspace`
- Run the accounts probe: `pnpm --dir spikes/agent-sdk spike:12 <identity | identity-one | refresh | keyed <kind>>`
- Child envs are built from an allowlist. The subscription modes check the session is billed to the
  subscription: `apiKeySource` is `none`, `apiProvider` is `firstParty`, and `subscriptionType` is set.
- Short probes are bounded by a 180 s abort and `maxBudgetUsd: 0.5`; `refresh` runs long, under its own limits.
- `pnpm --dir spikes/agent-sdk typecheck` checks the probe against the SDK types without calling a model.
- Evidence goes to `out/` (gitignored). Results are written up in `~/Agents/notes/10db/research/spike-*.md`.
