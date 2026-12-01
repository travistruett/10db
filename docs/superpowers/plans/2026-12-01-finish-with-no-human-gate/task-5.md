# Task 5: the QA checklist you see

Read the index's Brief and Global Constraints first. Size: Feature inside a Core milestone (two routes and a panel).
It gets one review that blocks only on bugs, and an e2e extension. Depends on task 4.

**Files:**

- `apps/daemon/src/api/app.ts` and `apps/daemon/src/api/auth-matrix.ts`: the two routes. Their bodies and queries
  are parsed by zod.
- New `apps/desktop/src/daemon/qa-checklist-queries.ts`: `useQaChecklist(projectId, goalId)` and
  `useSetQaChecklistItemDone()`. A tick invalidates the list.
- New `apps/desktop/src/views/goals/qa-checklist.tsx`: `QaChecklist`, with props `projectId` and `goalId: GoalId |
  null`.
  - Each item is a Mantine `Checkbox` with its step.
  - The task's title links to the task (`?task=<id>`).
  - Done items sit behind a "Done (n)" fold.
  - It renders nothing when the list is empty.
- `apps/desktop/src/views/goals/goal-page.tsx`: a `SideCard` titled "QA Checklist".
- `apps/desktop/src/views/factory/project-list.tsx`: in an opened project, after its work in no goal, a "QA
  checklist (n open)" fold.
- `apps/desktop/src/views/inbox/acceptance-card.tsx`: a card that `builderOwnsOf` names as `ProductAndTaste` reads
  "Right As It Is", "Not Needed" and "Change It". The stored choices are unchanged.
- `apps/desktop/e2e/loop.spec.ts` and `apps/desktop/e2e/inbox.spec.ts`: extend them, as described below. Touch
  `apps/daemon/scripts/seed-question-card.ts` only if it can't already seed an out-of-moves detail.
- `apps/desktop/e2e/AGENTS.md` (the flow 2 and 3 rows), `apps/desktop/src/views/goals/AGENTS.md` and
  `apps/desktop/src/views/factory/AGENTS.md`.

**Implements, exactly:**

- `GET /projects/:projectId/qa-checklist?goalId=` → `QaChecklistItemDto[]`, with query `QaChecklistQuery`.
- `PATCH /qa-checklist/:itemId`, with body `QaChecklistItemPatch` → `QaChecklistItemDto`.
- Both take the Board's credentials.

**Calls, exactly:**

```ts
export const QaChecklistItemDto = z.strictObject({
  id: QaChecklistItemId,
  projectId: ProjectId,
  goalId: GoalId.nullable(),
  taskId: TaskId,
  taskTitle: z.string(),
  step: z.string().min(1).max(2000),
  addedAt: z.iso.datetime(),
  doneAt: z.iso.datetime().nullable(),
});
export const QaChecklistQuery = z.strictObject({ goalId: GoalId.optional() });
export const QaChecklistItemPatch = z.strictObject({ done: z.boolean() });
export function listQaChecklist(
  db: DbReader,
  where: { readonly projectId: ProjectId; readonly goalId: GoalId | null },
): QaChecklistItemDto[];
export function setQaChecklistItemDone(
  ctx: WriteContext,
  id: QaChecklistItemId,
  done: boolean,
): QaChecklistItemDto;
```

**State-table rows:** L4 (what the builder sees), C8 (the card's words).

**Tests.** E2e only; no rendered-component test.

- **Flow 2, `loop.spec.ts`, first test.**
  - Give the task a second criterion: "On your device: the greeting shows Hello".
  - After Done, Factory's project shows that step in its QA checklist.
  - Tick it and reload: it is still ticked, under Done.
  - The e2e daemon's judge is off, which doesn't matter here: checklist steps come from the task's criteria.
- **Flow 3, `inbox.spec.ts`.** Retarget `it('an acceptance card shows what it could not confirm and what Looks
  Done does')`.
  - A seeded product-call card's title starts "Your call:", and it offers Right As It Is, Not Needed and Change It.
  - A seeded Unproven out-of-moves card names the attempts. It offers Spend More Attempts, Change the Task (which
    needs a note) and Drop It.
  - Task 4's test covers what the answers do.
- Screenshots of the goal page and of Factory with a checklist go to the builder with the pull request (the
  `screens` skill).

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullet "Try it". From "5. Human QA hand-off
(M4)", only "the same document": M4 renders this table to Linear.
