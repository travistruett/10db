# An account's key reaches its agent over stdin, not in its environment

- **Date:** 2026-12-23
- **Amends:** `decisions/2026-11-21-openrouter-runs-agents-on-codex.md`, where the OpenRouter key travels

## Decision

The daemon still reads a keyed account's secret into the launch's env, so the lane sandbox is built knowing the
name it denies. The key leaves that env only where the adapter starts the agent.

| Account                                | How the agent gets the key                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| Anthropic API key                      | `settings.env` over stdin (`sessions/claude-key-delivery.ts`); nothing stays in the env      |
| Bedrock, stored key                    | the same; `10db-key-not-delivered` stays in the env in the key's place                       |
| OpenRouter                             | an `Authorization` header in the thread config over stdin (`sessions/codex-key-delivery.ts`) |
| A plan, ChatGPT, a Bedrock AWS profile | no key, unchanged                                                                            |

- 10db's MCP server token reaches Codex as a header in the same thread config.
- Claude Code's settings go by `settingsDelivery: 'initialize'` whenever they hold a key, a Full access chat's
  included: the SDK's other way puts them on the command line.
- A Codex process 10db starts has no account key in its env. A session's or a one-shot question's also has no name
  that reads like a secret; a Full access chat keeps the login's, since its shell is the builder's own. The account's
  kind decides what counts as its key: on a ChatGPT account the builder's own `OPENROUTER_API_KEY` is neither sent
  to Codex nor taken from the chat.
- Codex quotes a config value it refuses, so whichever of the key and the token a thread config held is replaced in
  everything read from that process's stdout and stderr.
- A chat opened in the terminal is unchanged: its script still reads the key into that terminal's environment.

## Why

On macOS a process's starting arguments and environment can be read by the same user's other programs, so a key is
kept out of them where it can be.

The Bedrock placeholder: the account check reports only that the session runs on Bedrock, so it passes without a
key, and Claude Code then signs with whatever AWS login the Mac has. An invalid value in the env makes Amazon
refuse instead, and the real key in the settings wins over it. An Anthropic key needs none: with no key the check
refuses before the prompt. OpenRouter answers 401.
