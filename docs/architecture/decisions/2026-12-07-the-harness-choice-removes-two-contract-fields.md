# The harness choice removes two contract fields, so the protocol is bumped to 19

- **Date:** 2026-12-07

## Decision

`PROTOCOL_VERSION` goes from 18 to 19. The release that lets a project choose its harness per account removes
two fields from strict contracts:

- `ProjectDto.provider`, replaced by `ProjectDto.harnesses` (a map from account to harness).
- `McpSignInsDto.accounts`, replaced by an optional `AccountDto.signInOpens` that the daemon's account list sets.

## Why

`packages/contracts/AGENTS.md` makes removing a field a protocol change. A UI built against 18 would read
`provider` and `accounts` that no longer arrive, so the handshake must refuse the mismatch and ask for the matching
build instead of showing a project without its harness.
