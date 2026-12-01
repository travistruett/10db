# Task 5: the QA checklist you see

Read the index's Brief and Global Constraints first. Size: Feature inside a Core milestone (two routes and a panel).
It gets one review that blocks only on bugs, and an e2e extension. Depends on task 4.

**Files:**

- `apps/daemon/src/api/app.ts` and `apps/daemon/src/api/auth-matrix.ts`: the two routes, with their bodies and
  queries parsed by zod.
- New `apps/desktop/src/daemon/qa-checklist-queries.ts`: `useQaChecklist(projectId, goalId)` and
  `useSetQaChecklistItemDone()`. A tick invalidates the list. No event is needed, since only the builder ticks.
- New `apps/desktop/src/views/goals/qa-checklist.tsx`: `QaChecklist` (props `projectId`, `goalId: GoalId | null`).
  Each item is a Mantine `Checkbox` with its step, and its task's title links to the task (`?task=<id>`, as goal
  tasks do). Done items sit behind a "Done (n)" fold. It renders nothing when the list is empty.
- `apps/desktop/src/views/goals/goal-page.tsx`: a `SideCard` titled "QA Checklist" with `goalId` set.
- `apps/desktop/src/views/factory/project-list.tsx`: in an opened project, after its work in no goal, a "QA
  checklist (n open)" fold with `goalId` null.
- `apps/desktop/src/views/inbox/acceptance-card.tsx`: a card whose `detail` names `ProductAndTaste`
  (`builderOwnsOf`) reads "Right As It Is", "Not Needed" and "Change It" instead of the BUILT Looks Done, Not
  Needed and Needs Work. Its stored choices are unchanged.
- `apps/desktop/e2e/loop.spec.ts` and `apps/desktop/e2e/inbox.spec.ts`: extend (below). Also
  `apps/daemon/scripts/seed-question-card.ts`, only if it can't already seed an out-of-moves detail.
- `apps/desktop/e2e/AGENTS.md`: the flow 2 and flow 3 rows.
- `apps/desktop/src/views/goals/AGENTS.md` and `apps/desktop/src/views/factory/AGENTS.md`: one line each.

**Implements**, exactly (index, Interfaces): `GET /projects/:projectId/qa-checklist`, `PATCH
/qa-checklist/:itemId`. **Calls:** `QaChecklistItemDto`, `QaChecklistQuery`, `QaChecklistItemPatch`,
`listQaChecklist`, `setQaChecklistItemDone`.

**State-table rows:** L4 (what the builder sees), C8 (the card's words).

**Tests (e2e only; no rendered-component test).**

- Flow 2, `loop.spec.ts` first test. Give the task a second criterion, "On your device: the greeting shows Hello".
  After the task reaches Done, open Factory and its project. The QA checklist shows that step. Tick it, reload, and
  it is still ticked under Done. The e2e daemon runs with the judge off, and that is enough: hands-only steps come
  from the task's own criteria, not from a judge read.
- Flow 3, `inbox.spec.ts`. Retarget `it('an acceptance card shows what it could not confirm and what Looks Done
  does')` to a seeded product-call card: its title starts "Your call:", and it offers Right As It Is, Not Needed and
  Change It. In the same test, seed an Unproven out-of-moves card. Its title names the attempts, and it offers
  Spend More Attempts, Change the Task (which needs a note) and Drop It. The answers' effects are task 4's test.
- Screenshots of the goal page and Factory with a checklist go to the builder with the pull request (the `screens`
  skill).

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullet "Try it"; "5. Human QA hand-off (M4)",
only as far as "the same document": M4 renders this table to Linear.
