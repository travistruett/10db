import {
  AppAnswerBody,
  AppSeenBody,
  AppStopBody,
  BrowserSignInBody,
  TaskPreviewOpenBody,
} from '@10db/contracts';
import { type Actions, Because, Who } from './action';

export const APPS_ACTIONS = {
  'GET /projects/:projectId/app': {
    name: 'apps.get-project-app',
    says: "See whether a project's app is running",
    who: Who.Agent,
  },
  'POST /projects/:projectId/app': {
    name: 'apps.open-project-app',
    says: "Start a project's app in a scratch copy and get its address",
    did: "started a project's app in a scratch copy",
    who: Who.Partly,
    yours: 'the sign-in link: the answer has the plain address',
    body: { kind: 'json', schema: TaskPreviewOpenBody },
  },
  'GET /tasks/:taskId/preview': {
    name: 'apps.get-task-preview',
    says: "See whether a task's own copy of the app is running",
    who: Who.Partly,
    yours: 'the sign-in link: the answer has the plain address',
  },
  'POST /tasks/:taskId/preview': {
    name: 'apps.open-task-preview',
    says: "Start a task's own copy of the app and get its address",
    did: "started a task's own copy of the app",
    who: Who.Partly,
    yours: 'the sign-in link: the answer has the plain address',
    body: { kind: 'json', schema: TaskPreviewOpenBody },
  },
  'DELETE /tasks/:taskId/preview': {
    name: 'apps.stop-task-preview',
    says: "Stop a task's own copy of the app",
    did: "stopped a task's own copy of the app",
    who: Who.Agent,
  },
  'POST /projects/:projectId/preview/restart': {
    name: 'apps.restart-preview',
    says: "Restart a project's preview command",
    did: "restarted a project's preview command",
    who: Who.Agent,
  },
  'POST /projects/:projectId/preview/sign-in': {
    name: 'apps.sign-in-preview',
    says: "Sign the preview window in to a project's app",
    who: Who.Builder,
    because: Because.Secret,
  },
  'POST /projects/:projectId/browser-sign-in': {
    name: 'apps.get-sign-in-link',
    says: "Get a one-use link that signs a browser in to a project's app",
    who: Who.Builder,
    because: Because.Secret,
    body: { kind: 'json', schema: BrowserSignInBody },
  },
  'GET /app-runtime': {
    name: 'apps.list-running',
    says: 'List the apps running in copies, and the memory they use',
    who: Who.Agent,
  },
  'POST /app-runtime/stop': {
    name: 'apps.stop-running',
    says: 'Stop an app that is running in a copy',
    did: 'stopped an app that was running in a copy',
    who: Who.Agent,
    body: { kind: 'json', schema: AppStopBody },
  },
  'POST /app-runtime/seen': {
    name: 'apps.report-seen',
    says: "Report which copies' apps the window shows",
    who: Who.Window,
    body: { kind: 'json', schema: AppSeenBody },
  },
  'GET /projects/:projectId/commands': {
    name: 'apps.list-commands',
    says: "List a project's app commands, and how each last ran",
    who: Who.Agent,
  },
  'GET /projects/:projectId/commands/shot': {
    name: 'apps.get-command-picture',
    says: "Get the picture taken after the last sign-in to a project's app",
    who: Who.Agent,
  },
  'POST /projects/:projectId/commands/test': {
    name: 'apps.test-commands',
    says: "Test a project's app commands in a copy",
    did: "tested a project's app commands in a copy",
    who: Who.Agent,
    body: { kind: 'json', schema: AppAnswerBody },
  },
  'GET /projects/:projectId/pictures': {
    name: 'apps.get-picture-status',
    says: "See whether 10db can take pictures of a project's app",
    who: Who.Agent,
  },
  'POST /projects/:projectId/pictures/sign-in-check': {
    name: 'apps.check-sign-in',
    says: "Check that the dev login of a project's app works",
    did: "checked that the dev login of a project's app works",
    who: Who.Agent,
  },
} as const satisfies Actions;
