import {
  FigmaPressInput,
  PlanExportInput,
  PlanImportInput,
  PlanRecordQuery,
  ShapeApprovalInput,
  ShapeConvertInput,
  ShapeDismissInput,
  ShapeEditInput,
  ShapeRehearseInput,
  ShapeStartCountsQuery,
  ShapeUnpinInput,
  ShapeWithdrawInput,
} from '@10db/contracts';
import { ShapeFileQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const PLANS_ACTIONS = {
  'GET /projects/:projectId/shapes': {
    name: 'plans.list',
    says: "List a project's Plans",
    who: Who.Agent,
  },
  'GET /shapes/:shapeId': {
    name: 'plans.get',
    says: 'Get a Plan with its proposed goals, tasks and decisions',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/shape': {
    name: 'plans.find-for-task',
    says: 'Find the Plan that made a task',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/plan-context': {
    name: 'plans.get-task-context',
    says: "Get the part of a Plan that a task's agent was given",
    who: Who.Agent,
  },
  'POST /projects/:projectId/plans/import': {
    name: 'plans.import',
    says: 'Bring a written plan into 10db as a Plan',
    who: Who.Agent,
    body: { kind: 'json', schema: PlanImportInput },
    dryRun: true,
  },
  'POST /shapes/:shapeId/export': {
    name: 'plans.export',
    says: "Write a Plan's record as Markdown into a folder",
    who: Who.Agent,
    body: { kind: 'json', schema: PlanExportInput },
  },
  'GET /shapes/:shapeId/record': {
    name: 'plans.get-record',
    says: "Get a Plan's documents and how much its record holds",
    who: Who.Agent,
  },
  'GET /shapes/:shapeId/record/:list': {
    name: 'plans.list-record',
    says: "List one part of a Plan's record, a page at a time",
    who: Who.Agent,
    query: PlanRecordQuery,
  },
  'GET /shapes/:shapeId/documents/:documentId/revisions/:number': {
    name: 'plans.get-document',
    says: "Get one revision of a Plan's document",
    who: Who.Agent,
  },
  'PATCH /shapes/:shapeId/proposals/:proposalId': {
    name: 'plans.edit-row',
    says: 'Change a proposed goal, task or decision in a Plan',
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeEditInput },
  },
  'POST /shapes/:shapeId/proposals/:proposalId/unpin': {
    name: 'plans.unpin-row',
    says: 'Let the planning agent change an edited row of a Plan again',
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeUnpinInput },
  },
  'POST /shapes/:shapeId/proposals/:proposalId/restore': {
    name: 'plans.restore-row',
    says: 'Bring back an earlier row of a Plan',
    who: Who.Agent,
  },
  'POST /shapes/:shapeId/proposals/:proposalId/drop': {
    name: 'plans.drop-row',
    says: 'Drop a row from a Plan',
    who: Who.Agent,
  },
  'POST /shapes/:shapeId/rehearse': {
    name: 'plans.rehearse',
    says: "Have an agent read a Plan's tasks as if it were about to build them",
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeRehearseInput },
  },
  'POST /shapes/:shapeId/review': {
    name: 'plans.review',
    says: 'Have a Plan reviewed for problems',
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeRehearseInput },
  },
  'POST /shapes/:shapeId/design-review': {
    name: 'plans.review-design',
    says: "Have a Plan's look reviewed from pictures of the app",
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeRehearseInput },
  },
  'POST /shapes/:shapeId/findings/:findingId/dismiss': {
    name: 'plans.dismiss-finding',
    says: "Dismiss something a Plan's review found",
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeDismissInput },
  },
  'GET /shapes/:shapeId/start-counts': {
    name: 'plans.get-start-counts',
    says: 'See what accepting and starting rows of a Plan would do',
    who: Who.Agent,
    query: ShapeStartCountsQuery,
  },
  'POST /shapes/:shapeId/convert': {
    name: 'plans.accept',
    says: 'Accept rows of a Plan and turn them into goals, tasks and decisions',
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: ShapeConvertInput },
  },
  'POST /shapes/:shapeId/accepts/:acceptId/undo': {
    name: 'plans.undo-accept',
    says: "Take back a Plan's latest accept, while nothing has started",
    who: Who.Agent,
  },
  'POST /shapes/:shapeId/tasks/:taskId/split': {
    name: 'plans.split-task',
    says: 'Split a task that was made from several rows of a Plan',
    who: Who.Agent,
  },
  'POST /shapes/:shapeId/decisions/:decisionId/withdraw': {
    name: 'plans.withdraw-decision',
    says: 'Withdraw a decision a Plan recorded, saying why',
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeWithdrawInput },
  },
  'POST /shapes/:shapeId/principles/:principleId/withdraw': {
    name: 'plans.withdraw-principle',
    says: 'Withdraw a principle a Plan recorded, saying why',
    who: Who.Agent,
    body: { kind: 'json', schema: ShapeWithdrawInput },
  },
  'POST /shapes/:shapeId/files': {
    name: 'plans.add-file',
    says: 'Give a Plan a file, such as a mock-up or a document',
    who: Who.Agent,
    body: { kind: 'file' },
    query: ShapeFileQuery,
  },
  'GET /shapes/:shapeId/attachments/:attachmentId/image': {
    name: 'plans.get-mockup',
    says: 'Get the picture of a mock-up in a Plan',
    who: Who.Agent,
  },
  'POST /shapes/:shapeId/attachments/:attachmentId/approval': {
    name: 'plans.approve-mockup',
    says: 'Approve a mock-up as the look to build, or take that back',
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: ShapeApprovalInput },
  },
  'POST /shapes/:shapeId/attachments/:attachmentId/figma': {
    name: 'plans.send-mockup-to-figma',
    says: 'Copy a mock-up to Figma, or bring it back',
    who: Who.Agent,
    body: { kind: 'json', schema: FigmaPressInput },
  },
  'POST /shapes/:shapeId/attachments/:attachmentId/figma/open': {
    name: 'plans.open-figma',
    says: "Open a mock-up's Figma frame in the browser on this Mac",
    who: Who.Agent,
  },
  'GET /shapes/:shapeId/screens/:name': {
    name: 'plans.get-screenshot',
    says: 'Get a screenshot of the app that a planning session took',
    who: Who.Agent,
  },
  'GET /shape-measures': {
    name: 'plans.get-measures',
    says: "See how often 10db's sizing and planning guesses were right",
    who: Who.Agent,
  },
} as const satisfies Actions;
