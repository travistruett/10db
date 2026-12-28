# Generated files are kept only when something reads them

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-11-12-codex-protocol-types-are-generated-and-stamped.md`,
  `decisions/2026-12-01-a-project-declares-its-generated-paths.md` and
  `decisions/2026-10-30-a-batch-settles-its-own-conflicts-with-main.md`

## Decision

- **No JSON Schema copy of the contracts.** `packages/contracts/generated/`, its registry (`CONTRACT_SCHEMAS`) and its
  generator are gone. The zod schemas in `packages/contracts/src` are the only source. The one directory of 10db's
  own that a catch-up regenerates is `packages/db/drizzle/`; a project's declared paths work as before.
- **Only recent migration snapshots.** `packages/db/drizzle/meta/` keeps the newest dozen snapshots or so. Every
  `.sql` file and the journal stay, so any older database still migrates.
- **Only the Codex types in use.** `generate:codex` keeps each generated type 10db's code or its protocol test
  imports, with the files those import, and no longer the whole request and notification unions. It checks each sampled
  payload against its JSON schema as it writes, and keeps one schema, `ItemCompletedNotification`, which the test
  reads the item types from.

## Why

Together these were about 1.8 million lines that no program, test or person read, in every clone, search and
review, and the snapshots were copied into every built app. `drizzle-kit` compares against the newest snapshot only: with
twelve left it reports no changes and writes the same next migration.

What is lost: a contract change no longer shows a second diff in JSON Schema, and a Codex upgrade no longer shows new
requests and notifications 10db does not use. The type test still fails when a type 10db does use changes. Keeping the
folders and hiding them from search was turned down: they would still be regenerated, checked and merged.
