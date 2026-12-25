import {
  AttachmentQuery,
  ListReachQuery,
  PlacementMoveRequest,
  ReleaseDependentsInput,
  StartTaskInput,
  TaskLinkInput,
  TaskMove,
  TaskPatch,
  WindowTaskInput,
} from '@10db/contracts';
import { CandidatesQuery, TaskThreadForm, TurnDiffQuery } from '../request-schemas';
import { type Actions, Who } from './action';

export const TASKS_ACTIONS = {
  'GET /projects/:projectId/tasks': {
    name: 'tasks.list',
    says: "List a project's open tasks and its newest finished ones",
    who: Who.Agent,
    query: ListReachQuery,
  },
  'GET /tasks/:taskId': {
    name: 'tasks.get',
    says: 'Get one task whole, with its description and acceptance criteria',
    who: Who.Agent,
  },
  'POST /projects/:projectId/tasks': {
    name: 'tasks.create',
    says: 'Create a task in a project',
    who: Who.Partly,
    yours: 'landing by itself in a project that holds its work for you to merge',
    body: { kind: 'json', schema: WindowTaskInput },
  },
  'PATCH /tasks/:taskId': {
    name: 'tasks.edit',
    says: "Change a task's words, settings or how it lands",
    who: Who.Partly,
    yours: 'landing by itself when the task is held for you to merge',
    body: { kind: 'json', schema: TaskPatch },
  },
  'POST /tasks/:taskId/remove': {
    name: 'tasks.remove',
    says: "Remove a task that hasn't run",
    who: Who.Partly,
    yours: 'discardSavedWork: deleting kept work is an action of its own',
    body: { kind: 'json', schema: ReleaseDependentsInput },
  },
  'POST /tasks/:taskId/close': {
    name: 'tasks.close',
    says: 'Close a task whose latest run failed',
    who: Who.Agent,
    body: { kind: 'json', schema: ReleaseDependentsInput },
  },
  'POST /tasks/:taskId/reopen': {
    name: 'tasks.reopen',
    says: 'Open a task again after its pull request closed without merging',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/start': {
    name: 'tasks.start',
    says: 'Start a task',
    who: Who.Agent,
    body: { kind: 'json', schema: StartTaskInput },
  },
  'POST /tasks/:taskId/run-next': {
    name: 'tasks.run-next',
    says: 'Put a waiting task first in line for the next free lane',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/hold': {
    name: 'tasks.hold',
    says: 'Set a started task aside before it runs',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/stop': {
    name: 'tasks.stop-turn',
    says: "Stop the agent working on a task's page in the Workbench",
    who: Who.Agent,
  },
  'POST /tasks/:taskId/move': {
    name: 'tasks.move',
    says: 'Move a task to another place on the board',
    who: Who.Agent,
    body: { kind: 'json', schema: TaskMove },
  },
  'POST /projects/:projectId/placement': {
    name: 'tasks.move-workplaces',
    says: "Move a project's open tasks to where the project says tasks work",
    who: Who.Agent,
    body: { kind: 'json', schema: PlacementMoveRequest },
    dryRun: true,
  },
  'GET /projects/:projectId/candidates': {
    name: 'tasks.list-candidates',
    says: 'List the tasks 10db would pick to run next, and why',
    who: Who.Agent,
    query: CandidatesQuery,
  },
  'POST /tasks/:taskId/thread': {
    name: 'tasks.send-message',
    says: "Write in a task's thread, with pictures if you have them",
    who: Who.Partly,
    yours: 'a message in a session that has Full access',
    body: { kind: 'form', schema: TaskThreadForm, files: ['picture'] },
  },
  'POST /tasks/:taskId/thread/:messageId/send-to-agent': {
    name: 'tasks.send-notice-to-agent',
    says: 'Send the text a notice offers to the agent on a task',
    who: Who.Partly,
    yours: 'a message in a session that has Full access',
  },
  'GET /tasks/:taskId/session': {
    name: 'tasks.get-workplace',
    says: 'See where a task works and what it came from',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/attachments': {
    name: 'tasks.list-attachments',
    says: 'List the files attached to a task',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/attachments': {
    name: 'tasks.attach-file',
    says: 'Attach a file to a task',
    who: Who.Agent,
    body: { kind: 'file' },
    query: AttachmentQuery,
  },
  'DELETE /tasks/:taskId/attachments/:attachmentId': {
    name: 'tasks.remove-attachment',
    says: 'Take an attached file off a task',
    who: Who.AskFirst,
  },
  'GET /tasks/:taskId/attachments/:attachmentId/thumbnail': {
    name: 'tasks.get-attachment-thumbnail',
    says: "Get a small picture of a task's attached picture or PDF",
    who: Who.Agent,
  },
  'POST /tasks/:taskId/attachments/:attachmentId/open': {
    name: 'tasks.open-attachment',
    says: "Open a task's attached file on this Mac",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/links': {
    name: 'tasks.list-links',
    says: 'List the files and folders on this Mac that a task links to',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/links': {
    name: 'tasks.add-link',
    says: 'Link a file or folder in the home folder to a task, read in place and never copied',
    who: Who.Agent,
    body: { kind: 'json', schema: TaskLinkInput },
  },
  'DELETE /tasks/:taskId/links/:linkId': {
    name: 'tasks.remove-link',
    says: 'Take a linked file or folder off a task',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/screens': {
    name: 'tasks.list-pictures',
    says: 'List the pictures of the app that a task took',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/picture-summary': {
    name: 'tasks.get-picture-summary',
    says: "Get what a task's pictures come to, as counts",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/design-checks': {
    name: 'tasks.get-design-check',
    says: "Get a task's newest check of its look against the mock-up",
    who: Who.Agent,
  },
  'GET /design-checks/:checkId/mockup': {
    name: 'tasks.get-design-check-mockup',
    says: 'Get the mock-up picture a design check compared against',
    who: Who.Agent,
  },
  'GET /design-checks/:checkId/shots/:index': {
    name: 'tasks.get-design-check-picture',
    says: 'Get one of the pictures of the app a design check took',
    who: Who.Agent,
  },
  'GET /screens/:screenId': {
    name: 'tasks.get-picture',
    says: 'Get one picture of the app that a task took',
    who: Who.Window,
  },
  'GET /tasks/:taskId/open-checks': {
    name: 'tasks.list-open-checks',
    says: "List the checks a task's merged change left open",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/ship-together': {
    name: 'tasks.get-shared-pull-request',
    says: "See which task shares this one's pull request",
    who: Who.Agent,
  },
  'POST /tasks/:taskId/split-pull-request': {
    name: 'tasks.split-pull-request',
    says: 'Give a task a pull request of its own',
    who: Who.Agent,
  },
  'DELETE /tasks/:taskId/kept-work': {
    name: 'tasks.discard-kept-work',
    says: 'Delete the unfinished work kept for a task',
    who: Who.AskFirst,
  },
  'POST /tasks/:taskId/open-in-editor': {
    name: 'tasks.open-in-editor',
    says: "Open a task's copy in the editor on this Mac",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/discussion': {
    name: 'tasks.get-discussion',
    says: 'Get the session where a task is discussed',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/discuss': {
    name: 'tasks.discuss',
    says: 'Open a session to discuss a task, or find the one there is',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/question-routes': {
    name: 'tasks.list-question-routes',
    says: "List who a task's questions go to",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/turns': {
    name: 'tasks.list-turns',
    says: "List the turns on a task's Workbench page, and the files each changed",
    who: Who.Agent,
  },
  'GET /tasks/:taskId/turns/:turnId/diff': {
    name: 'tasks.get-turn-diff',
    says: 'Get what one turn changed in one file',
    who: Who.Agent,
    query: TurnDiffQuery,
  },
  'GET /pass-turns/:turnId/activity': {
    name: 'tasks.get-turn-log',
    says: 'Get the log of one turn on a Workbench page',
    who: Who.Agent,
  },
  'POST /tasks/:taskId/turns/:turnId/opened': {
    name: 'tasks.report-turn-opened',
    says: "Note that the window opened a turn's finished page",
    who: Who.Window,
  },
} as const satisfies Actions;
