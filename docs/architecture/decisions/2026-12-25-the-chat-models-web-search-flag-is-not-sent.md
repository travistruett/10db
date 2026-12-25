# The chat models' web search flag is no longer sent, so the protocol is bumped to 25

- **Date:** 2026-12-25

## Decision

`PROTOCOL_VERSION` goes from 24 to 25. `ChatModelsDto` loses `webSearch`. The hooks still decide a chat's web access
from the account, as before.

## Why

No client reads it, and a conversation's `capabilities` tell an agent the same. A window built against 24 requires the
field, so it could not read the models a chat offers; the handshake asks for the matching build instead
(`packages/contracts/AGENTS.md`).
