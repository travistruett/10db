// The Shape module (spec ~/Agents/notes/10db/specs/2026-11-02-10db-brainstorm-chat-design.md): a
// conversation's read-only session, its plan drafts and Convert. `createShapeService` (service.ts)
// joins the composition root with the HTTP routes (daemon/shape-services.ts).

export { copyFiles } from './dropped-files';
export { planningSwitch } from './planning-switch';
export { shapeAgentModels } from './agent-models';
export {
  judgePlanTool,
  judgeReviewerCall,
  judgeShapeCall,
  privateHostProblem,
  startsBackgroundJob,
  unofferedAgentModel,
  type ShapeAccess,
} from './confinement';
export type { ShapeLaunch } from './session-launch';
export { gitTrackedFiles, readTrackedFiles } from './ceremony';
export {
  SHAPE_AGENTS,
  SHAPE_ALLOWED_TOOLS,
  SHAPE_BUILT_IN_TOOLS,
  SHAPE_DISALLOWED_TOOLS,
  PLANNING_STUB,
  owedPlanningRules,
  shapeSystemPrompt,
  shapeToolset,
} from './policy';
export { recordOpinionFinding } from './review';
export { PIN_IMPORTED, reconcileDraft } from './rounds';
export { reviewerHooks } from './reviewer-owner';
export type { ReviewerRuns } from './reviewer-runs';
export type { PlanParts } from './plan-parts';
export { createShapeJev, shadowAgreement, shadowTruths } from './jev';
export {
  createShapeService,
  type ShapePrepared,
  type ShapePrepareInput,
  type ShapeService,
} from './service';
export { sizingMeasure } from './sizing';
export { START_CAP, startCounts } from './start-counts';
export { mergedTasks } from './task-merge';
