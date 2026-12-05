# Each separate copy has a readable name beside its id

- **Date:** 2026-12-04

## Decision

Every command a separate copy runs gets `TENDB_COPY_NAME` beside `TENDB_COPY_ID`:
`<project>-10db-<title words>-<4 hex of the copy id>`, such as `amps-10db-e2e-repair-3f2a`. The same on a
Claude plan, Bedrock or an API key, and Codex: 10db's sandboxes build the env.

- **The rule** (`copyNameFor`, `@10db/contracts`): lowercase `[a-z0-9-]`, at most 40 characters. The project
  part is its name's slug, cut to 12. The words are up to three whole words of the title that fit, filler words
  (a, an, the, of, to and the like) dropped; `task` when none remain; only a first word too long on its own is
  cut. The four hex digits start the copy id, taken from elsewhere in it when a live copy holds the name.
- **Stored, not derived**: `copy_name` on `local_copies` and `passes`, written with the copy, so renaming the
  task or the project changes nothing. It is unique among live copies of every project. A live copy with no
  name is named at daemon start. No DTO carries it.
- **When a recipe uses which**: the name for what a person sees (compose project names, databases, volumes),
  so Docker Desktop and OrbStack show which task owns each stack, with `-` written as `_` where a database name
  takes no dashes; the id where a fixed 12-hex token is needed.
- **Teardown**: a command that names either variable and takes something down is a teardown
  (`looksLikeTeardown`). The judge counts resources whose names hold the copy's id or its whole name as the
  copy's own; part of a name marks nothing.
- **Removal is unchanged**: 10db finds a copy's compose stacks by their labels and working folder, so it finds
  them under either name. Nothing is ever removed by matching a name pattern.

## Why

A compose project named by 12 hex digits says nothing about the task that owns it. The id stays for what
already uses it and for the places that need a token of one shape, including the copy's run folder.

Deriving the name from the title at each launch was turned down: a title or project can be renamed mid-copy,
and what the copy had started would no longer answer to its name. Removing stacks by name pattern was turned
down: a person's own stack can match a pattern, and removal can't be undone.
