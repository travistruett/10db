# Task 3: story contracts and stores

**Size:** Core (schema of what drives the browser, and migrations). Migrations are forward-only (`v0.1.0` is released):
never regenerate the baseline.

## Files

- `packages/contracts/src/page-story.ts` (new), exported from the package entry: `STORY_STEPS_MAX`,
  `STORY_CAPTION_MAX`, `STORY_VALUE_MAX`, `StoryRole`, `StoryKey`, `StoryTarget`, `StoryStep`, `PageStory`,
  `StoryStepResult`, `RehearsalOutcome`, `StoryRehearsal`, `StoryStatus`, `StoryAnswer`, `RouteSteps`,
  `PictureFormat`, `StoryFailure`, `STORY_FAILURE_TEXT`. `StoryStep` is a `z.discriminatedUnion('action', …)` of six `z.strictObject`s:
  `click {target}`, `fill {target, value: max STORY_VALUE_MAX}`, `select {target, value: min 1}`,
  `press {target?, key: StoryKey}`, `wait_for {target}`, `goto {route: string 1..512}`, each with
  `caption: z.string().min(1).max(STORY_CAPTION_MAX)`. Give each field a `.describe()` an agent can act on (targets
  "by role and accessible name, label, visible text or test id; never a CSS selector").
- `StoryStepResult.why` is `z.enum(StoryFailure).nullable()` and `RouteSteps.why` the same: `StoryFailure`'s values are
  its KEYS (`'NoMatch'`, ...), so a stored row holds a kind, never a sentence or free text. `STORY_FAILURE_TEXT`
  (`Record<StoryFailure, string>`) holds the fixed sentence per key, looked up when text is written.
- `packages/contracts/src/task-screens.ts`: `RoutePictureVerdict` gains `steps: RouteSteps.nullable().optional()`
  (old rows have none).
- `packages/contracts/src/mcp-tools.ts`: `McpToolInputs.report_pages` gains
  `stories: z.array(PageStory).max(REPORTED_ROUTES_MAX).optional()` described as "Optional: up to 12 steps per route
  that show the change behind clicks; name each story's route in routes too. The steps run twice (a rehearsal now
  and a replay when the task is done) as the dev login's test user, so they must be safe to repeat."
  `McpToolOutputs.report_pages` gains `stories: z.array(StoryAnswer).optional()`. Regenerate
  `packages/contracts/generated/` with its generator, never by hand.
- `packages/db/src/schema.ts`:
  - `task_page_reports` gains `story` (json `StoryStep[]`, nullable), `story_at` (text, nullable), `rehearsal`
    (json `StoryRehearsal`, nullable).
  - `task_picture_composites`: `before_id` nullable; `format` (text `PictureFormat`, not null, default `'png'`).
- Migrations, generated here so later tasks' DB tests and the drift check run, in this order:
  1. With `format` added (and `before_id` still not null) and the `task_page_reports` columns added:
     `pnpm --filter @10db/db generate --name page_stories_and_composite_format`. Plain `ALTER TABLE … ADD COLUMN`s.
  2. Then make `before_id` nullable: `pnpm --filter @10db/db generate --name composite_before_optional`. drizzle-kit
     writes a rebuild of `task_picture_composites`, which copies `format` from the step before
     (`packages/db/AGENTS.md`: a column a rebuild needs comes in an earlier migration).
  Commit both with the schema. Read the rebuild's SQL once: it must keep every row and the index.
- `packages/db/src/store/task-page-reports.ts`: `setTaskPageStory`, `keepStoryRehearsal`, `getTaskPageReport`
  (signatures in the index). `setTaskPageStory` writes the steps, a fresh `story_at` (`ctx.now`) and clears
  `rehearsal`; `keepStoryRehearsal` writes only when the row's `story_at` equals `rehearsal.storyAt`. Rows read back
  parse `story` and `rehearsal` with zod (a row that fails to parse reads as no story).
- `packages/db/src/store/picture-verdicts.ts`: `NewPictureComposite` gains `format`; `beforeId: TaskScreenId | null`.
  Update every caller (`pictures.ts` `keepVerdict` passes `PictureFormat.Png` for today's composites).
- `docs/architecture/db-storage.md`: the two stores' entries.

## Interfaces

Implements, as quoted in the index: everything under `packages/contracts/src/page-story.ts` (with `StoryFailure`), `RoutePictureVerdict.steps`,
the `report_pages` input and output fields, `setTaskPageStory`, `keepStoryRehearsal`, `getTaskPageReport`, and
`NewPictureComposite`'s `format` and nullable `beforeId`.

## States handled

None at run time; it holds what "Story reported", "A second story for the same route" (one row per route per turn or
run; a newer story overwrites it) and "Daemon restart" (`rehearsal` null) read.

## Tests

None: schemas and stores with no rule of their own. Typecheck and lint the three packages and the daemon.

## Spec

§4.1 "The story and its limits".
