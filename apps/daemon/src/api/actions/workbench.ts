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
    says: 'List what is open in the UI Workbench',
    who: Who.Agent,
    query: PassesQuery,
  },
  'GET /projects/:projectId/pass-start': {
    name: 'workbench.get-start-options',
    says: 'See what opening pages in the UI Workbench would start from',
    who: Who.Agent,
  },
  'POST /projects/:projectId/passes': {
    name: 'workbench.open-pass',
    says: 'Open pages in the UI Workbench',
    did: 'opened pages in the UI Workbench',
    who: Who.Agent,
    body: { kind: 'json', schema: PassOpenRequest },
  },
  'POST /passes/:passId/pages': {
    name: 'workbench.add-pages',
    says: 'Add pages or tasks to those open in the UI Workbench',
    did: 'added to the pages open in the UI Workbench',
    who: Who.Agent,
    body: { kind: 'json', schema: PassJoinRequest },
  },
  'GET /passes/:passId/tasks/:taskId/take-out': {
    name: 'workbench.get-take-out-options',
    says: 'See what removing a page from the UI Workbench would ask',
    who: Who.Agent,
  },
  'POST /passes/:passId/tasks/:taskId/take-out': {
    name: 'workbench.take-out-page',
    says: 'Remove a page from the UI Workbench; its changes wait on its Board task',
    did: 'removed a page from the UI Workbench',
    who: Who.Agent,
    body: { kind: 'json', schema: TakeOutRequest },
  },
  'POST /passes/:passId/abandon': {
    name: 'workbench.abandon-pass',
    says: 'Discard the pages open in the UI Workbench and put their files back',
    did: 'discarded the pages open in the UI Workbench and put their files back',
    who: Who.AskFirst,
  },
  'POST /passes/:passId/copy/retry': {
    name: 'workbench.retry-copy',
    says: 'Make the UI Workbench copy of the project again',
    did: 'had the UI Workbench copy of the project made again',
    who: Who.Agent,
    body: { kind: 'json', schema: AppAnswerBody },
  },
  'GET /passes/:passId/copy-log': {
    name: 'workbench.get-copy-log',
    says: 'Get the last lines of the log of the UI Workbench copy',
    who: Who.Agent,
  },
  'POST /passes/:passId/open-in-editor': {
    name: 'workbench.open-in-editor',
    says: 'Open the UI Workbench copy in the editor on this Mac',
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: PassOpenInEditorRequest },
  },
  'GET /passes/:passId/close': {
    name: 'workbench.get-close-options',
    says: 'See what finishing in the UI Workbench would do, and what is unfinished',
    who: Who.Agent,
  },
  'POST /passes/:passId/close': {
    name: 'workbench.close-pass',
    says: 'Finish in the UI Workbench: stop its agents, check and land its work',
    did: 'finished in the UI Workbench',
    who: Who.Partly,
    yours:
      'signing a page off as it finishes, and landing the pages with no pull request where their work is held for you to merge',
    body: { kind: 'json', schema: PassCloseRequest },
  },
  'POST /passes/:passId/close/continue': {
    name: 'workbench.continue-close',
    says: 'Go on finishing in the UI Workbench where it stopped',
    did: 'went on finishing in the UI Workbench where it had stopped',
    who: Who.Partly,
    yours: 'landing the pages with no pull request where their work is held for you to merge',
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
    says: 'See whether the UI Workbench can open a pull request, and what it would do',
    who: Who.Agent,
  },
  'POST /passes/:passId/pull-request': {
    name: 'workbench.open-pull-request',
    says: 'Open a draft pull request from the UI Workbench',
    did: 'opened a draft pull request from the UI Workbench',
    who: Who.Agent,
    body: { kind: 'json', schema: PassPullRequestRequest },
  },
  'GET /goals/:goalId/pass-pages': {
    name: 'workbench.list-goal-pages',
    says: "List the pages a goal's tasks changed",
    who: Who.Agent,
  },
} as const satisfies Actions;
