# packages/contracts

- `linear-reads.ts` separates revision-checked credential edits from public connection metadata and
  live comparisons. State types remain open strings so a new Linear category can still be displayed.

- `PassCopyStep.PutBack` keeps a failed restore retryable in place. The header and capture service share the verdict rule. `ProjectAppStatusDto.copyStartAvailable` includes a usable proved draft.

- `WorkbenchSetupDto.current` and the proposal share one input revision. Include it with Apply, Add or
  Dismiss as `ProjectPatch.workbenchRevision`. Changing the project’s account is a separate action.
  `workbenchProjectInputs` is shared by the write check and the rescan hint.

- `ReviewLinkDto.hasLaterTurns` reports later work on the same page and pass. `following` stays
  false for fixed snapshots. `ReviewNoteDto.openingRouteOnly` qualifies an unconfirmed location. The stored builder message may carry `reviewNoteIds` as its receipt.

zod schemas are the single source of truth for everything that crosses a process boundary: the
HTTP API, the event stream, MCP tool inputs and outputs. TypeScript types are `z.infer` of them;
never hand-write a parallel interface.

- One file per concept (`health.ts`, later `events.ts`, `mcp-tools.ts`). Export the schema and its
  type under the same name.
- Register every externally visible schema in `CONTRACT_SCHEMAS` (`src/json-schema.ts`).
  `pnpm --filter @10db/contracts generate` writes `generated/*.schema.json`; commit the output.
  `make gate` fails on drift.
- Changes are additive. Removing or narrowing a field is a protocol change: bump
  `PROTOCOL_VERSION` and record a decision.
- This package depends on zod and uuid only. It never imports another workspace package, never
  imports `node:*` (the UI bundles it), and holds no I/O.
- Pure domain rules shared by the daemon and the UI live here too: the workstream state machine
  (`workflow.ts`) and the vocabularies (`states.ts`).
- `review-fragment.ts` is the dependency-free browser leaf for the review link fragment codec. The review
  shell's builder resolves its package-root import to that leaf so it does not bundle the schemas and Zod.
- `visible-line.ts`: `visibleLine` shows agent text on one line (a line feed as `⏎`, every other hidden
  character as `\u{hex}`), `visibleBlock` does the same but keeps line feeds, for a command's own code block
  (`CommandBlock`), and `commandParagraph` is a card's labelled `Command:` paragraph; the daemon's permission
  cards and the desktop's command cards share them.
- `assumptions.ts` (`AssumptionDto`, `AssumptionOutcome`, `HoldCause`, `AuthoringPrompt`), `criterion-marks.ts` (`CriterionMark`: who checks an acceptance criterion and when, advice only) and `branch-hold.ts` (`endedOnBranch`: HELD with a `held`, `builder_review` or `plan_approval` next action, the run that holds only its branch on one card): the data behind a lane's question that no longer stops its run. `TaskDto.criterionMarks` and `ProjectDto.authoringPrompts` default to `[]`; the task list's rows leave marks out, as they do criteria.
- `task-row.ts`: `GET /projects/:id/tasks` sends `TaskRowDto` rows (`toTaskRow`), not `TaskDto`s: no description, criteria (a `criteriaCount` instead) or rigor reasons, and a task done and merged (`settled`) is cut to its title, why, order, run and links. The desktop reads each back with `fromTaskRow`, so a field a row left out reads as empty or its default; `GET /tasks/:taskId` is the task whole, and a drawer or form that shows or edits one of those fields reads it there (`useTask`). A field a list view starts to need goes in `LiveRow` (or `SettledRow`), and the project's list stays under about 500 KB for 1,400 tasks.
- Separate copies (`local-copy.ts`, spec `~/Agents/notes/10db/specs/2026-11-24-10db-local-copy-landing-design.md`): `ProjectDto`/`ProjectPatch` carry `localCopies`, `copiesRunApp` (copies run `appStartCommand` for an app of their own; `copyStartCommand` in `app-commands.ts` is the one reader, null when off; a `10db.json` `copy` profile (`copy-profile.ts`) turns it on and makes `copyStartCommand` and `copySignInCommand` build the compose start and sign-in commands from it) and `copyTeardownCommand` (the refine and `NAME_COPY_TEARDOWN` require a command while copies are on); `LocalCopyDto`, `CopyStep`, `CopyWait` and the branded `CopyId` describe a copy's journal row; `COPY_ID_VARIABLE` (`TENDB_COPY_ID`) is the variable a copy's commands carry it in, which the sandbox sets and the judge's policy names; `PLACE_VARIABLE` (`TENDB_PLACE`, one of `Place`: `folder` or `copy`) is what a command branches on, set on every command; `COMPOSE_PROJECT_VARIABLE` (`TENDB_COMPOSE_PROJECT`, `composeProjectFor`: the copy's name, else `10db-<id>`) names its compose stack; `COPY_NAME_VARIABLE` (`TENDB_COPY_NAME`) carries its readable name, the branded `CopyName` (`<project>-10db-<title words>-<4 hex of the id>`, `[a-z0-9-]`, at most 40), made by the pure `copyNameFor`, which throws `CopyNameTakenError` when every candidate is taken, and is in no DTO; `APP_URL_VARIABLE` (`TENDB_APP_URL`, `entities.ts`) names the address a dev login signs in on; `COPY_NEEDS_REVIEW` is the refusal for a task whose process runs no review.
- One command per intent (`app-commands.ts`): `foldCommands` folds a folder and a copy variant into one command that branches on `TENDB_COPY_ID` (each side run by `sh -c` in single quotes, so neither can break into the other) and `unfoldCommand` reads the copy side back; migration 0174 folds stored pairs the same way in SQL. `AppCommandIntent`, `CommandRunPlace`, `CommandTestStep` and `ProjectCommandsDto` (`GET /projects/:id/commands`) describe each intent's last run and a Test in a Copy.
- `harnesses.ts`: `HARNESS_RULES` is the one table of which harness may run on which account kind (each pair allowed, or a `HarnessLimit` and the sentence Settings shows); `harnessesOf`, `harnessRule`, `signInHarnessOf` and `projectHarness` read it, and a stored pair it later refuses reads as the kind's first harness. `ProjectHarnesses` (account id to harness) is the project's map; account settings carry no harness. Adding a kind or a harness means deciding every pair, and typecheck fails until it is.
