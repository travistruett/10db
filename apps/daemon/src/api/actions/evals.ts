import {
  EvalManifest,
  EvalSuggestRequest,
  EvalSuiteQuery,
  EvalSwitchBody,
  NewEvalRequest,
  RunEvalLiveBody,
  StartEvalSweepBody,
} from '@10db/contracts';
import { EvalLiveBillingQuery, EvalLiveModelsQuery, EvalLiveRunsQuery } from '../request-schemas';
import { type Actions, Who } from './action';

export const EVALS_ACTIONS = {
  'GET /projects/:projectId/evals': {
    name: 'evals.list',
    says: "List a project's eval suites with their latest results",
    who: Who.Agent,
  },
  'GET /projects/:projectId/evals/:suiteKey': {
    name: 'evals.get-suite',
    says: 'Get one eval suite, or one of its results',
    who: Who.Agent,
    query: EvalSuiteQuery,
  },
  'PUT /projects/:projectId/evals/manifest': {
    name: 'evals.record-manifest',
    says: 'Record which eval suites a project has and what they cover',
    did: 'recorded which eval suites a project has and what they cover',
    who: Who.Agent,
    body: { kind: 'json', schema: EvalManifest },
  },
  'POST /projects/:projectId/evals/assess': {
    name: 'evals.assess',
    says: "Have a model look at what a project's evals cover and miss",
    did: "had a model look at what a project's evals cover and miss",
    who: Who.Agent,
  },
  'GET /projects/:projectId/eval-models': {
    name: 'evals.list-models',
    says: "List the models a project's evals graded",
    who: Who.Agent,
  },
  'GET /projects/:projectId/evals/:suiteKey/candidates': {
    name: 'evals.list-candidates',
    says: 'List the models a suite could try, with prices',
    who: Who.Agent,
  },
  'GET /projects/:projectId/eval-markers': {
    name: 'evals.list-task-markers',
    says: 'List the eval suites each task touched',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/eval-coverage': {
    name: 'evals.get-task-coverage',
    says: "Get the eval suites a task's change touched, with results before and after",
    who: Who.Agent,
  },
  'GET /projects/:projectId/eval-suggest': {
    name: 'evals.get-suggest-status',
    says: 'See whether 10db can suggest an eval, and why not',
    who: Who.Agent,
  },
  'POST /projects/:projectId/evals/suggest': {
    name: 'evals.suggest',
    says: 'Have a model suggest one part of a new eval, saving nothing',
    did: 'had a model suggest one part of a new eval',
    who: Who.Agent,
    body: { kind: 'json', schema: EvalSuggestRequest },
  },
  'POST /projects/:projectId/evals/tasks': {
    name: 'evals.file-task',
    says: 'File a task that writes a new eval',
    did: 'filed a task that writes a new eval',
    who: Who.Agent,
    body: { kind: 'json', schema: NewEvalRequest },
  },
  'POST /projects/:projectId/evals/:suiteKey/switch': {
    name: 'evals.switch-model',
    says: 'File a task that moves an app to another model a suite tried',
    did: 'filed a task that moves an app to another model a suite tried',
    who: Who.Agent,
    body: { kind: 'json', schema: EvalSwitchBody },
  },
  'GET /projects/:projectId/evals/:suiteKey/live': {
    name: 'evals.get-run-options',
    says: 'See what running a suite would do, and whether it may',
    who: Who.Agent,
    query: EvalLiveModelsQuery,
  },
  'GET /projects/:projectId/evals/:suiteKey/live/billing': {
    name: 'evals.get-run-cost',
    says: 'See what running a suite would cost, and who pays',
    who: Who.Partly,
    yours: 'another account than the one 10db picks',
    query: EvalLiveBillingQuery,
  },
  'POST /projects/:projectId/evals/:suiteKey/live/runs': {
    name: 'evals.run',
    says: 'Run a suite against real models, which costs money',
    did: 'ran a suite against real models',
    who: Who.Partly,
    yours: 'an account, or a cap above the default',
    body: { kind: 'json', schema: RunEvalLiveBody },
  },
  'GET /projects/:projectId/evals/live/runs': {
    name: 'evals.list-runs',
    says: "List a project's newest live eval runs",
    who: Who.Agent,
    query: EvalLiveRunsQuery,
  },
  'POST /projects/:projectId/evals/live/runs/:runId/stop': {
    name: 'evals.stop-run',
    says: 'Stop a live eval run',
    did: 'stopped a live eval run',
    who: Who.Agent,
  },
  'POST /projects/:projectId/evals/:suiteKey/sweeps': {
    name: 'evals.sweep-models',
    says: 'Run a suite against several models to compare them, which costs money',
    did: 'ran a suite against several models to compare them',
    who: Who.AskFirst,
    yours: 'an account, or a cap above the default',
    body: { kind: 'json', schema: StartEvalSweepBody },
  },
  'GET /projects/:projectId/evals/:suiteKey/sweeps/latest': {
    name: 'evals.get-latest-sweep',
    says: "Get a suite's newest comparison of models",
    who: Who.Agent,
  },
  'GET /projects/:projectId/evals/sweeps/:sweepId': {
    name: 'evals.get-sweep',
    says: 'Get one comparison of models',
    who: Who.Agent,
  },
  'POST /projects/:projectId/evals/sweeps/:sweepId/stop': {
    name: 'evals.stop-sweep',
    says: 'Stop a comparison of models',
    did: 'stopped a comparison of models',
    who: Who.Agent,
  },
} as const satisfies Actions;
