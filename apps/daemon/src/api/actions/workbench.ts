import {
  AppAnswerBody,
  PassCloseRequest,
  PassJoinRequest,
  PassOpenInEditorRequest,
  PassOpenRequest,
  PassPullRequestRequest,
  TakeOutRequest,
} from '@10db/contracts';
import { PassesQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const WORKBENCH_ACTIONS = {
  'GET /passes': {
    name: 'workbench.list-passes',
    says: 'List the Workbench passes under way',
    who: Who.Agent,
    query: PassesQuery,
  },
  'GET /projects/:projectId/pass-start': {
    name: 'workbench.get-start-options',
    says: 'See what opening a Workbench pass on a project would start from',
    who: Who.Agent,
  },
  'POST /projects/:projectId/passes': {
    name: 'workbench.open-pass',
    says: 'Open a Workbench pass on a project',
    did: 'opened a Workbench pass',
    who: Who.Agent,
    body: { kind: 'json', schema: PassOpenRequest },
  },
  'POST /passes/:passId/pages': {
    name: 'workbench.add-pages',
    says: 'Add pages or tasks to an open Workbench pass',
    did: 'added to an open Workbench pass',
    who: Who.Agent,
    body: { kind: 'json', schema: PassJoinRequest },
  },
  'GET /passes/:passId/tasks/:taskId/take-out': {
    name: 'workbench.get-take-out-options',
    says: 'See what taking a page out of a Workbench pass would ask',
    who: Who.Agent,
  },
  'POST /passes/:passId/tasks/:taskId/take-out': {
    name: 'workbench.take-out-page',
    says: 'Take a page out of a Workbench pass and keep its work with the task',
    did: 'took a page out of a Workbench pass',
    who: Who.Agent,
    body: { kind: 'json', schema: TakeOutRequest },
  },
  'POST /passes/:passId/abandon': {
    name: 'workbench.abandon-pass',
    says: 'Abandon a Workbench pass and put its files back',
    did: 'abandoned a Workbench pass and put its files back',
    who: Who.AskFirst,
  },
  'POST /passes/:passId/copy/retry': {
    name: 'workbench.retry-copy',
    says: "Make a Workbench pass's copy of the project again",
    did: "had a Workbench pass's copy of the project made again",
    who: Who.Agent,
    body: { kind: 'json', schema: AppAnswerBody },
  },
  'GET /passes/:passId/copy-log': {
    name: 'workbench.get-copy-log',
    says: "Get the last lines of the log of a Workbench pass's copy",
    who: Who.Agent,
  },
  'POST /passes/:passId/open-in-editor': {
    name: 'workbench.open-in-editor',
    says: "Open a Workbench pass's copy in the editor on this Mac",
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: PassOpenInEditorRequest },
  },
  'GET /passes/:passId/close': {
    name: 'workbench.get-close-options',
    says: 'See what closing a Workbench pass would do, and what is unfinished',
    who: Who.Agent,
  },
  'POST /passes/:passId/close': {
    name: 'workbench.close-pass',
    says: 'Close a Workbench pass: stop its agents, check and land its work',
    did: 'closed a Workbench pass',
    who: Who.Partly,
    yours:
      'signing a page off as it closes, and landing the pass with no pull request where the project holds its work for you to merge',
    body: { kind: 'json', schema: PassCloseRequest },
  },
  'POST /passes/:passId/close/continue': {
    name: 'workbench.continue-close',
    says: 'Go on closing a Workbench pass whose close stopped',
    did: 'went on closing a Workbench pass whose close stopped',
    who: Who.Partly,
    yours:
      'landing the pass with no pull request where the project holds its work for you to merge',
  },
  'POST /passes/:passId/tasks/:taskId/sign-off': {
    name: 'workbench.sign-off-page',
    says: 'Sign off a finished Workbench page, so its work lands',
    who: Who.Builder,
    because: Because.Approval,
  },
  'DELETE /passes/:passId/tasks/:taskId/sign-off': {
    name: 'workbench.cancel-sign-off',
    says: 'Take back a sign-off that is still waiting',
    who: Who.Builder,
    because: Because.Approval,
  },
  'GET /passes/:passId/pull-request': {
    name: 'workbench.get-pull-request-options',
    says: 'See whether a Workbench pass can open a pull request, and what it would do',
    who: Who.Agent,
  },
  'POST /passes/:passId/pull-request': {
    name: 'workbench.open-pull-request',
    says: 'Open a draft pull request for a Workbench pass',
    did: 'opened a draft pull request for a Workbench pass',
    who: Who.Agent,
    body: { kind: 'json', schema: PassPullRequestRequest },
  },
  'GET /goals/:goalId/pass-pages': {
    name: 'workbench.list-goal-pages',
    says: "List the pages a goal's tasks changed",
    who: Who.Agent,
  },
} as const satisfies Actions;
