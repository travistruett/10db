# Task 4: MCP connect, sign-ins, Linear

Read the plan index's Brief, Global Constraints and Interfaces first, then the report of task 3. Decision: "How
a harness behaves is one daemon table".

## Files

Inventory D:
- `daemon/connect-service.ts`
- `daemon/linear-sign-ins.ts`, `daemon/figma-sign-ins.ts`
- `accounts/mcp-sign-ins.ts`
- `linear/lane-reads.ts`, `linear/reporter-guard.ts`, `linear/reporter-owner.ts`
- `daemon/trust-services.ts`

## Interfaces (quoted from the index)

```ts
export const HARNESS_TRAITS: { readonly [H in Provider]: HarnessTraits };
// fields used here: tool, mcpSignIn, claudeAiConnectors, skills
```

## Behaviour

- **The MCP connect flow** (`connect-service.ts`):
  - the CLI to run comes from `traits.tool`;
  - its arguments, env and config source are one exhaustive `switch (harness)` each, or a
    `Record<Provider, YourMcpSource>`;
  - the next step reads `mcpSignIn`.
- **Sign-in rows** (`linear-sign-ins`, `figma-sign-ins`, `mcp-sign-ins.ts:239/298`) read `mcpSignIn`.
  `'driven_by_10db'` is today's Codex path.
- **`mcp-sign-ins.ts:156/325`** pass the account's harness instead of the literal `Provider.Codex`. This works
  today because those code paths only see Codex accounts. Keep that filter, written as a `mcpSignIn` check.
- **Connector K rows** become `traits.claudeAiConnectors && kind === ClaudeSubscription`, with the same result
  as today.
- **`lane-reads.ts:83`** (server naming) becomes a switch.
- **The trust preview** (`trust-services.ts:304`) reads `skills`.

## Tests

None new. Run `vitest related` on the changed files, plus typecheck and lint. The connect-service, sign-in and
Linear tests are the guard.
