# Task 2: contracts and schema for a pass's copy, the editor setting and the setup tools

Read the index's Brief and Global Constraints first. Size: Core (data, a migration). Track A, first. About 300
lines. Removals are task 5's. `insertPass`'s new inputs and `PassDto.copy` are required, so this card patches
every caller and fixture that builds them (`pass-open.ts` passes a null copy id and `copy_state: gone` until task
3).

**Files.**

- `packages/contracts/src/passes.ts`: `PassCopyState`, `PassCopyStep`, `PassCopyDto`; `PassDto.copy`.
- `packages/contracts/src/chat.ts`: `EditorApp`, `EditorAppSchema`, `SessionsSettingsDto.editorApp` and its
  patch field.
- New `packages/contracts/src/copy-setup.ts` and its export from the entry: `SaveCopySetupInput`,
  `CannotSetUpCopyInput`. `PassLandStep` and `PassLandWait` in `passes.ts`.
- `packages/db/src/schema.ts`, `passes`: `copy_id` (text, nullable: a pass opened before this build has none,
  and `copyIdForBatch` answers null for it), `copy_state` (text,
  not null, default `'gone'` so a pass opened before this build reads as having no copy), `copy_ever_ready`
  (boolean), `copy_failed_step`, `copy_problem`, `copy_tried` (json, default `'[]'`), `copy_tail`, `app_port`
  (integer), `app_url`, `teardown_command`, `teardown_sha`, and the local landing's `land_step`, `land_base`,
  `land_candidate`, `land_attempt`, `land_wait`, `land_wait_detail` (json), `land_retry_at`.
- `packages/db/src/store/passes.ts`: `toPassDto` fills `copy` (`folder` is the batch's `worktree_path`);
  `patchPassCopy` (which sets `copy_ever_ready` when it writes `ready`), `passOfBatch`, `passCopyFacts`,
  `getPassLanding`, `setPassLanding`; `insertPass` takes `copyId` and the pinned teardown, and writes the
  `copy_state` it is given (`pass-open.ts` gives `gone` until task 3 gives `making`).
- `packages/db/AGENTS.md`, `packages/contracts` docs comments.
- A provisional forward migration (`pnpm --filter @10db/db generate`; Global Constraints; task 13 makes the
  real one).

**Implements** (index Interfaces): `PassCopyState`, `PassCopyStep`, `PassCopyDto`, `EditorApp`,
`EditorAppSchema`, `SaveCopySetupInput`, `CannotSetUpCopyInput`, `PassCopyPatch`, `patchPassCopy`,
`passOfBatch`, `passCopyFacts`, `PassCopyFacts`, `PassLandStep`, `PassLandWait`, `PassLanding`, `getPassLanding`,
`setPassLanding`.

**State-table rows:** none (data only).

**What to build.** The columns and readers above. `copy_tried` parses through `z.array(z.string())` on read; a
row that doesn't parse throws a typed error naming the pass (a boundary). `patchPassCopy` writes only the fields
given and emits nothing (callers emit `pass.changed` in their write). Bump `PROTOCOL_VERSION` only if
`PassDto.copy` being required breaks a client: the desktop is built with the daemon, so it should not.

**Tests:** none new (the store's readers are exercised by task 3's test). Run the db and contracts packages'
related tests and the drift check.

**Spec:** §3 (the copy, its states), §8 (Open Folders In).

**Done when** both packages typecheck, `make precheck` passes on the integration branch, and the provisional
migration applies to an empty database and to one made by `main` that holds pass rows.
