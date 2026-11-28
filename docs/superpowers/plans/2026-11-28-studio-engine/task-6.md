# Task 6: accounts sign in on the host, with the same words for every account kind

Read the index's Brief, Global Constraints and Provider parity first. Size: Feature. Goal task
`tsk_01a21a42-37af-71ab-b789-ed299b85dc54`. Builds on task 4. No Rust.

**Files:** `apps/desktop/src/daemon/account-queries.ts` (near `openSignInPage(started.authUrl)`);
`views/settings/accounts/connect-account.tsx`, `sign-in-steps.tsx`;
`views/settings/sign-ins/connect-service-button.tsx` (MCP sign-ins) and `figma-card.tsx`;
`daemon/github-queries.ts` and `sign-ins/github-sign-in.tsx` (read only, see below);
`apps/daemon/src/accounts/AGENTS.md`. Read, don't change: `apps/daemon/src/shape/figma.ts` and
`sessions/codex-mcp-sign-in.ts`, which both run `/usr/bin/open` on the host.

**Calls:** `useRemoteHost()`, quoted at the end of this card. The ssh command's host is
`new URL(host.url).hostname` (the tailnet name), never `host.name`, which is a label.

**State-table rows:** none.

**First, two checks** (read the code; write what you find in `accounts/AGENTS.md`).

1. GitHub's sign-in is `gh auth login`'s device code (`github/login.ts`): the page is GitHub's own and the host's
   `gh` waits for it, so it completes from the laptop's browser. If that holds, change nothing for GitHub.
2. How a Claude plan's sign-in completes: today `sign-in-steps.tsx` gives terminal steps. Whether any step opens
   a browser on the Mac where the command runs decides the words. A real remote check waits for the Studio; say
   "not verified on a second Mac" in the note.

**In a remote window.**

| Sign-in | What it shows |
| --- | --- |
| API key, Bedrock, OpenRouter | unchanged |
| ChatGPT/Codex plan | "Sign in on <name>": use Screen Sharing and press Connect there; or Copy Command (`ssh -N -L 1455:localhost:1455 <tailnet name>`, "needs Remote Login turned on in <name>'s System Settings › Sharing") and Copy Sign-In Link, to finish in this Mac's browser. Nothing opens by itself |
| Claude plan | its terminal steps, headed "Run these in a terminal on <name>" |
| MCP sign-in on a Codex account (`sessions/codex-mcp-sign-in.ts`) | the daemon opens the page on the host's own screen, so before it starts: "This opens a browser on <name>. Finish it there (Screen Sharing)." A Claude account's terminal command is headed as the Claude plan's |
| Figma (`shape/figma.ts`) | the same: the page opens on the host's screen, and the window says so before it starts |
| GitHub | as today, if check 1 holds |

- The same sentence shape for every kind: where to sign in, then how. The host's name, never "the Studio".
- The page follows `account.changed` as today, so an account signed in on the host shows as connected here with
  no reload. Check it, and fix it if the query is not invalidated.
- `openSignInPage` is never called for a ChatGPT plan or a Codex MCP sign-in in a remote window.

**Tests.** No unit or component test, and no e2e step: the fake adapter signs nothing in. Write a scratch spec, kept in
the scratch folder and never committed, that opens the e2e's second window on each kind's Connect and saves a
screenshot; put the ChatGPT plan's panel in the pull request.

**Spec:** "10. Per provider".

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// apps/desktop/src/daemon/connection.ts
export interface HostRef { readonly name: string; readonly url: string }
export interface DaemonConnection { /* url, token, readOnly?, fetch? as today */
  /** The Mac this window shows when it is not this one. */ readonly host?: HostRef;
  /** A frame drawing a screen over the window's own token: the daemon holds it to a screen's reads. */
  readonly screenRead?: boolean;
}
/**
 * In the app, the first call of a load pins `HostState.selected`. A later call that reads another selection
 * reloads the window and never resolves, so a client is never swapped onto another Mac in place.
 */
export const resolveConnection: ConnectionResolver;
// apps/desktop/src/hosts/remote-host.ts
export function remoteHost(): HostRef | null; // set once per load by resolveConnection
export function useRemoteHost(): HostRef | null;
```
