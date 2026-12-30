import {
  AcceptanceFiguresQuery,
  AreaProposalInput,
  DictationTidyInput,
  FolderInspectInput,
  FrictionLogDto,
  NotesFolderDto,
  OneWayPathsDto,
  ProjectInput,
  RepoPathInput,
  RigorFiguresQuery,
  ShapeJevSettingDto,
  SmallProposalLimitDto,
} from '@10db/contracts';
import { ProjectPatchRequest } from '../project-patch-route';
import { type Actions, Because, Who } from './action';

/** What a project keeps out of an agent's answer. */
const HARNESS_ENV = "the values its Claude Code settings put in a session's environment";

export const PROJECTS_ACTIONS = {
  'GET /projects': {
    name: 'projects.list',
    says: 'List the active projects with their settings',
    who: Who.Agent,
    trims: HARNESS_ENV,
  },
  'GET /projects/archived': {
    name: 'projects.list-archived',
    says: 'List the archived projects',
    who: Who.Agent,
    trims: HARNESS_ENV,
  },
  'POST /projects': {
    name: 'projects.create',
    says: 'Add a project for a repository on this Mac',
    did: 'added a project for a repository',
    who: Who.Partly,
    yours:
      'what widens what agents may run, reach or spend: allowed commands, the localhost and Docker switches, the app start and migrate commands, harness settings, seeded folders, review link sign-ins, spending ceilings and answering from records; and an account billed by use in place of a plan',
    trims: HARNESS_ENV,
    body: { kind: 'json', schema: ProjectInput },
  },
  'PATCH /projects/:projectId': {
    name: 'projects.change-settings',
    says: "Change a project's settings, such as its checks, landing or areas",
    who: Who.Partly,
    quiet: true,
    yours:
      'what widens what agents may run, reach or spend: allowed commands, the localhost and Docker switches, the app start and migrate commands, harness settings, seeded folders, review link sign-ins, spending ceilings and answering from records; taking anything off a hazard; a move from a plan to an account billed by use; and work held for you landing by itself',
    trims: HARNESS_ENV,
    body: { kind: 'json', schema: ProjectPatchRequest },
  },
  'POST /projects/:projectId/archive': {
    name: 'projects.archive',
    says: 'Archive a project: hide it and stop its activity, deleting nothing',
    did: 'archived a project',
    who: Who.AskFirst,
  },
  'POST /projects/:projectId/restore': {
    name: 'projects.restore',
    says: 'Bring an archived project back',
    did: 'brought an archived project back',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/repo-path': {
    name: 'projects.move-repository',
    says: 'Point a project at the folder its repository is in now',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: RepoPathInput },
  },
  'PUT /projects/:projectId/icon': {
    name: 'projects.set-icon',
    says: "Set a project's icon from a PNG, JPEG or WebP",
    did: "set a project's icon",
    who: Who.Agent,
    trims: HARNESS_ENV,
    body: { kind: 'file' },
  },
  'DELETE /projects/:projectId/icon': {
    name: 'projects.remove-icon',
    says: "Put a project's initials back in place of its icon",
    did: "put a project's initials back in place of its icon",
    who: Who.Agent,
    trims: HARNESS_ENV,
  },
  'GET /projects/:projectId/icon': {
    name: 'projects.get-icon',
    says: "Get a project's icon, as a picture",
    who: Who.Agent,
  },
  'POST /projects/:projectId/dictation/tidy': {
    name: 'projects.tidy-dictation',
    says: "Spell dictated text as a project does, and have the project's account tidy it",
    who: Who.Window,
    body: { kind: 'json', schema: DictationTidyInput },
  },
  'GET /projects/:projectId/branches': {
    name: 'projects.list-branches',
    says: "List the branches of a project's repository",
    who: Who.Agent,
  },
  'GET /projects/:projectId/folder': {
    name: 'projects.get-folder',
    says: "See who is working in a project's own folder and the branch it is on",
    who: Who.Agent,
  },
  'GET /projects/:projectId/area-overlaps': {
    name: 'projects.list-area-overlaps',
    says: "List the files that more than one of a project's areas covers",
    who: Who.Agent,
  },
  'GET /projects/:projectId/human-touch': {
    name: 'projects.get-human-touch',
    says: 'See how often work in a project needed a person over the last 14 days',
    who: Who.Agent,
  },
  'GET /projects/:projectId/card-types': {
    name: 'projects.get-card-types',
    says: 'See what became of each type of Inbox card a project raised',
    who: Who.Agent,
  },
  'GET /projects/:projectId/rigor-figures': {
    name: 'projects.get-rigor-figures',
    says: "See what a project's finished tasks took, by rigor",
    who: Who.Agent,
    query: RigorFiguresQuery,
  },
  'GET /projects/:projectId/acceptance-figures': {
    name: 'projects.get-acceptance-figures',
    says: 'See how acceptance checks turned out in a project',
    who: Who.Agent,
    query: AcceptanceFiguresQuery,
  },
  'GET /projects/:projectId/auto-ceiling': {
    name: 'projects.get-daily-ceiling',
    says: "See what 10db's own work cost a project today, against its daily ceiling",
    who: Who.Agent,
  },
  'GET /projects/:projectId/hazard-assessment': {
    name: 'projects.get-hazards-added',
    says: 'See the hazards 10db added to a project by itself, and why',
    who: Who.Agent,
  },
  'POST /projects/:projectId/hazard-assessment/look-again': {
    name: 'projects.look-again-for-hazards',
    says: "Read a project's repository again for hazards and add what it shows",
    did: "had a project's repository read again for hazards",
    who: Who.Agent,
  },
  'DELETE /projects/:projectId/hazard-assessment/additions/:additionId': {
    name: 'projects.undo-hazard',
    says: 'Take back a hazard 10db added by itself',
    who: Who.Builder,
    because: Because.Limit,
  },
  'GET /projects/:projectId/one-way-paths': {
    name: 'projects.get-one-way-paths',
    says: 'Get the paths where a task needs a spec before it starts',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/one-way-paths': {
    name: 'projects.set-one-way-paths',
    says: 'Set the paths where a task needs a spec before it starts',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: OneWayPathsDto },
  },
  'GET /projects/:projectId/small-proposal-limit': {
    name: 'projects.get-small-proposal-limit',
    says: 'Get how large a task proposal can be before it needs an Inbox card',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/small-proposal-limit': {
    name: 'projects.set-small-proposal-limit',
    says: 'Set how large a task proposal can be before it needs an Inbox card',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: SmallProposalLimitDto },
  },
  'GET /projects/:projectId/notes-folder': {
    name: 'projects.get-notes-folder',
    says: 'Get the folder outside the repository where a project keeps its notes',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/notes-folder': {
    name: 'projects.set-notes-folder',
    says: 'Set the folder outside the repository where sessions may write a project’s notes',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: NotesFolderDto },
  },
  'GET /projects/:projectId/friction-log': {
    name: 'projects.get-friction-log',
    says: "See whether 10db logs a project's friction",
    who: Who.Agent,
  },
  'PUT /projects/:projectId/friction-log': {
    name: 'projects.set-friction-log',
    says: "Turn the logging of a project's friction on or off",
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: FrictionLogDto },
  },
  'GET /projects/:projectId/shape-jev': {
    name: 'projects.get-fast-model-sharing',
    says: 'See whether a project sends its planning messages to fast models',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/shape-jev': {
    name: 'projects.set-fast-model-sharing',
    says: 'Choose whether a project sends its planning messages to fast models',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: ShapeJevSettingDto },
  },
  'GET /settings/missing-repos': {
    name: 'projects.list-missing-repositories',
    says: 'List the projects whose repository is not where 10db expects it',
    who: Who.Agent,
  },
  'POST /folders/inspect': {
    name: 'projects.inspect-folder',
    says: 'Read a folder to see what a new project there would start with',
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: FolderInspectInput },
  },
  'POST /folders/propose-areas': {
    name: 'projects.propose-areas',
    says: 'Have a model propose areas for a repository, saving nothing',
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: AreaProposalInput },
  },
  'POST /projects/:projectId/workbench-setup': {
    name: 'projects.propose-workbench-setup',
    says: "Work out a project's pages and Workbench settings from its repository, saving nothing",
    who: Who.Agent,
    quiet: true,
  },
} as const satisfies Actions;
