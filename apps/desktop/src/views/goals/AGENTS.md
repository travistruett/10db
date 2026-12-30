# apps/desktop/src/views/goals

Goals (`/goals`, the rail's first project item, above Board): the chosen project's goals, and one goal's page.

- `goals-view.tsx` is the route's view. With no `goal` it shows the chosen project's list; with `?goal=<id>` it
  reads the goal (`useGoal`, `GET /goals/:goalId`) to learn its project and makes that project the chosen one,
  so a link from any project's page opens it and its Board and All Goals links stay in its project, then that project's `useGoals` for its summary. `?task=<id>` mounts the Board's `ProjectTaskDrawer` over
  either, as Factory does; closing drops `task` with `replace`. A goal that is gone (removed, or its project
  removed) shows "This goal is gone" with All Goals, not an error. Opening a goal's page reads its digest once
  (`useOpenGoal`), which moves its "since you last looked" mark.
- `goals-list.tsx` is the list on the shared data table (`KnowledgeTable`, as Knowledge's lists): Open and Done
  tabs in `PageIntro` (Done's goals are not in Open), then the columns Goal (dot and title, the link), Progress
  (bar and merged/total), Status (the word; sorts and filters), Next step (the few words), Updated (sorts) and
  an actions column whose header holds the Columns menu. The goals come whole from the client, so the list
  sorts, filters and pages them itself (`usePaging`, 25 a page); the default sort is the status order
  (Failed and Waiting on You first, then moving, then Not Started), the newest first within a status. A row
  click opens the page. The title's `HoverCard` holds the objective and the session it was planned in
  (`useShapeOf`). The action is Start Ready Tasks (the goal's `BatchSheet`), Answer (Inbox), Open Board
  (`/board?goal=`) or Retry (the goal's page, where Stopped has each failed run's Retry).
- `goal-next-step.ts` (`nextStep`) is the one rule for what a goal's next step is, by status and ready count:
  a sentence for the page, a few words for the list, and the action. A draft says how many of its tasks are
  ready and what the rest wait on.
- `goal-page.tsx`: the title row holds only the title and the project (`ScopeBadge`), and the content never
  repeats the title (DESIGN.md); All Goals, Work on This (`workbench/work-on-this.tsx`, only once the goal's tasks
  committed in a page), Discuss and the ⋯ menu (Edit Goal, Show on Board, Remove Draft Goal) share one line. The left
  column is `goal-standing.tsx` (where it stands, what holds it up, the goal's button) and `goal-tasks.tsx`; the right is
  About This Goal, Done When, the QA checklist and More: `BriefRow` lines, the window of changes (`goal-since.tsx`) among
  them. A run with an open Inbox card stands as its question, never also as a stop.
- Rows come from `factory/task-rows.ts` (`taskRows`), which gives each its `group`, the Board card's name and its
  line (`cardLine`); the list is ordered by it and the bar counts it, so the two never disagree. The groups draw no
  headings; each is a `list` named for a screen reader, and Merged folds while other work is open.
- `qa-checklist.tsx` (`QaChecklist`, props `projectId` and `goalId: GoalId | null`) is what no agent could check and what the builder asked to, read with
  `useQaChecklist` (`GET /projects/:projectId/qa-checklist?goalId=`, `daemon/qa-checklist-queries.ts`) and ticked with
  `useSetQaChecklistItemDone` (`PATCH /qa-checklist/:itemId`, which invalidates the list; the tick appends no event). Each step is a
  Mantine `Checkbox` with why it is the builder's (`note`) and its task's title under it, the title as a link that opens the task's drawer (`?task=`); a step ticked here
  stays in place until the list is next opened, and the ones done before sit behind a "Done (n)" fold; with no steps it draws nothing. The goal page wraps it in a "QA Checklist" section, which is not drawn
  while the list is empty; with `goalId` null it is the project's steps in no goal, which Factory shows. Nothing waits on a tick.
  The landed sweep adds the steps (`acceptance/landed.ts`), and `task` and `workstream` events refresh the lists.
- `discuss-button.tsx` is Discuss: `useDiscussGoal` (`POST /goals/:goalId/discuss`), then the new session. The one that
  planned the goal opens from Planned in. A refusal's words show beside it.
- `goal-edit-form.tsx` is Edit Goal (the ⋯ menu and the pencil on About This Goal): the page swaps About and Done
  When for the form in place, and `useEditGoal` sends `PATCH /goals/:goalId` (`GoalPatch`). Title, objective, what
  matters most (empty clears it), the notes and the unproven criteria change; a criterion's check kind does not
  (an added one is `accept`), and a proven one is shown read-only. Tasks are not editable here. A refusal shows
  the daemon's words in the form. Its `goal.changed` event refreshes the goal queries.
- `task-goal-link.tsx` is "Goal · <title>" under a task drawer's title, a link to the goal's page.
- Ways in: the rail; a goal's row in Factory (the row is the link); the Board's goal line (Open Goal); a Plan's accepted goal
  row (Open Goal); the Accept modal, which stays open when the Accept made a goal, names it and offers Open
  Goal; and a task drawer's goal line. `e2e/sessions-plan.spec.ts` (New Plan) walks Accept, the list, the page and
  a task's drawer.
- `goal-edit-form.tsx` reports unsaved words to the frame's guard (`useReportUnsaved`), so a rail click or
  link while editing asks before it discards them; the form is keyed by the goal, so it never saves onto
  another.
