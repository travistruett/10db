# Task 2: the contracts, the ids, the three tables and their store, the provisional migration

Read the index's Brief and Global Constraints first. Size: Core (data, a migration). Track B, first; runs
beside task 1. About 230 lines. Every later card codes against what this one lands.

**Files.**

- `packages/contracts/src/review.ts`, `ids.ts`, `entities.ts`, `sandbox-env-names.ts` (if the guest's
  variables are listed there), `index.ts`, and what `pnpm --filter @10db/contracts generate` writes.
- `packages/db/src/schema.ts`; new `packages/db/src/store/review-links.ts`; the store's entry;
  `packages/db/src/store/projects.ts` (the guest columns in the project's read and patch);
  `packages/db/drizzle/` (one provisional file, below).
- `apps/daemon/src/sandbox/env-allowlist.ts`: `TENDB_GUEST_ID`, `TENDB_REVIEW_GENERATION` and
  `TENDB_REVIEW_SHELL_ORIGIN` join the allowlist beside `TENDB_COPY_ID`.
- `apps/daemon/src/api/app.ts` only where the project patch's fields are listed.

**Implements:** the index's "Contracts" and "Rows", quoted at the end.

**What to build.**

- **Contracts.** The constants and schemas in the quote. `ReviewLinkDto` never carries the secret, its hash or
  the commands. `CreateReviewLinkBody.route` uses the door table's rule for a route (a path, no `//`, no
  backslash, at most `REVIEW_ROUTE_MAX`). `GuestAdapter`'s defaults are the spec's for `picker`, `serviceWorker` and `data`; the spec gives `framing`
  none, and it defaults to `rewrite` (the index's call 11). A project with no adapter stored reads as all four
  defaults. The project's patch refuses a guest command that isn't a `ProjectCommand`.
- **Ids.** `ReviewLinkId` (`rl`) and `ReviewGenerationId` (`rg`) through the ID module's `idSchema`. The
  router's note id stays `ReviewNoteId` from `review.ts`: it is the row's key, checked by its pattern.
- **The schema.** The three tables as the spec's "8. Data and contracts" lists them, with these types and
  additions:
  - `review_links`: `label` unique; `secret_hash` text; `epoch` integer default 0; `mode` default `builder`;
    `guest_decides`, `triage_acting` default false; `following` default true; `commands` and `adapter` JSON as
    built; `failure` text null; `quota_from` text; `bytes_used` and `bytes_run` integer default 0;
    `router_told_at` null. An index on `(state)`.
  - `review_generations`: unique `(link_id, number)`; `host` text; `cookies` JSON; `worktree` text;
    `through_turn` references `pass_turns.id`, null.
  - `review_notes`: the primary key is the router's id; `late` boolean default false; an index on
    `(link_id, received_at)`.
  - `projects`: `guest_build_command`, `guest_start_command`, `guest_teardown_command`, `guest_login_command`
    (text null), `guest_docker` (default false), `guest_browser_hosts` (JSON, default `[]`), `guest_adapter`
    (JSON null: null reads as the default adapter).
  - `stakeholder_id` references `people.id`, null. Every column the spec lists and this card doesn't type is
    nullable text with no foreign key; the two `state` columns are text, NOT NULL, typed by the contract's
    constants.
  - Every new column is nullable or has a default, so the migration is `CREATE TABLE` and `ALTER TABLE … ADD`
    only, never a rebuild (`packages/db/AGENTS.md`, "A column a rebuild needs").
- **The store** (`store/review-links.ts`), plain functions over a `WriteCtx` or a `DbReader`, as
  `store/local-copies.ts` is: insert a link with its first generation; read by id, by label, all, and those not
  Ended; set a link's state with its failure; set a generation's state, port, host, cookies and worktree; end a
  link (state, `ended_at`); mark the router told; fold and set the quota fields; insert a note if its id is new
  (answering whether it was); count a link's Sends in the last hour and in all (distinct `send_id`); delete a
  link's notes, generations and row. No function takes a secret.
- **The provisional migration.** Run `pnpm --filter @10db/db generate` and commit the one file it writes with
  its journal entry and snapshot. It exists so every later card's tests have the tables. It never reaches
  `main` as it is: task 7 deletes it and generates the real one. Write in the commit's body, and add to the
  integration pull request's body (#1071), that the file is provisional, yields to every other pull request
  and that nobody waits on it. Never start a daemon from this branch on the builder's data directory while
  the file is provisional; a `.dev/data` database that ran it is deleted, not kept. If `main` is
  merged into the integration branch and brings a migration with the same number, take `main`'s files, delete
  ours, and generate again.

**Tests.** None new. The contracts' existing parse test (`packages/contracts/src/review.test.ts`) gains one
case: a `CreateReviewLinkBody` whose route starts `//` is refused, and one with eight days is refused. The
migration is covered by the existing migration tests once the file exists. The store is exercised by tasks 5
and 6 through real SQLite.

**Until this lands,** tasks 3 to 6 can't start.

**Spec:** "8. Data and contracts"; "3.4 The preview adapter" (the adapter's fields and defaults); the old
spec's "5.4 The guest build and server" (the settings table).

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// packages/contracts/src/review.ts
/** On a refusal the door itself made (value `1`); the door removes it from an app's answer. */
export const DOOR_REFUSED_HEADER = 'x-10db-door-refused';
export const ReviewLinkState = { Creating: 'creating', Ready: 'ready', Failed: 'failed',
  Broken: 'broken', Ended: 'ended' } as const;
export const ReviewGenerationState = { Queued: 'queued', Building: 'building', Live: 'live',
  Draining: 'draining', Failed: 'failed', Ended: 'ended' } as const;
export const ReviewLinkMode = { Builder: 'builder', Triage: 'triage' } as const;
export const GuestAdapter: z.ZodType<…>; // { framing: 'app' | 'rewrite', picker: 'inject' | 'off',
//   serviceWorker: 'refuse' | 'allow', data: 'perGeneration' | 'shared' }; the spec's defaults
export const CreateReviewLinkBody = z.strictObject({ taskId: TaskId, route, name: z.string().min(1).max(80),
  stakeholderId: PersonId.nullable(), expiresInDays: z.int().min(1).max(7),
  password: z.string().min(8).max(200).nullable() });
export const ReviewLinkDto: z.ZodType<…>; // { id, projectId, passId, taskId, route, name, label, hostname,
//   state, failure: string | null, following, passwordSet, liveGeneration: number | null, createdAt,
//   expiresAt, endedAt: string | null, routerToldAt: string | null }
export const CreateReviewLinkAnswer: z.ZodType<…>; // { link: ReviewLinkDto, url }: the secret's one trip out

// packages/contracts/src/ids.ts
export const ReviewLinkId; // rl_…
export const ReviewGenerationId; // rg_…

// packages/contracts/src/entities.ts: ProjectDto and its patch gain
// guestBuildCommand, guestStartCommand, guestTeardownCommand, guestLoginCommand (ProjectCommand, nullable),
// guestDocker (boolean), guestBrowserHosts (string[]), guestAdapter (GuestAdapter)
```

The spec's "8. Data and contracts" tables `review_links`, `review_generations` and `review_notes`, whole, and
the `projects` guest columns. Beyond the spec: `review_links.failure`, `quota_from`, `bytes_used`, `bytes_run`;
`review_generations.host`, `cookies` (JSON), `worktree`; `review_notes.late`. `stakeholder_id` references
`people.id`. `pass_turns` is untouched (R4's).
