import {
  FindingDecisionBody,
  FindingDiscussBody,
  FindingNotDoingBody,
  FindingPrincipleBody,
  FindingTaskBody,
  RadarSettingsDto,
  ReportDiscussBody,
  ResearchTopicPatch,
  RunRenameBody,
  RunTargetQuery,
  StartResearchRunBody,
  StartTopicDraftBody,
} from '@10db/contracts';
import { RadarRecommendationsQuery, RadarSearchQuery } from '../request-schemas';
import { type Actions, Who } from './action';

export const RADAR_ACTIONS = {
  'GET /radar/runs': {
    name: 'radar.list-reports',
    says: "List Radar's research reports",
    who: Who.Agent,
  },
  'POST /radar/runs': {
    name: 'radar.start-research',
    says: 'Have Radar research a question',
    who: Who.Agent,
    body: { kind: 'json', schema: StartResearchRunBody },
  },
  'GET /radar/runs/:id': {
    name: 'radar.get-report',
    says: 'Get a Radar report with its findings',
    who: Who.Agent,
  },
  'PATCH /radar/runs/:id': {
    name: 'radar.rename-report',
    says: 'Rename a Radar report',
    who: Who.Agent,
    body: { kind: 'json', schema: RunRenameBody },
  },
  'POST /radar/runs/:id/archive': {
    name: 'radar.archive-report',
    says: 'Archive a Radar report',
    who: Who.Agent,
  },
  'POST /radar/runs/:id/unarchive': {
    name: 'radar.unarchive-report',
    says: 'Bring an archived Radar report back',
    who: Who.Agent,
  },
  'POST /radar/runs/:id/discuss': {
    name: 'radar.discuss-report',
    says: 'Open a session to discuss a Radar report',
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: ReportDiscussBody },
  },
  'GET /radar/findings/:id': {
    name: 'radar.get-finding',
    says: 'Get one thing Radar found',
    who: Who.Agent,
  },
  'POST /radar/findings/:id/task': {
    name: 'radar.make-task',
    says: 'Make a task from something Radar found',
    who: Who.Agent,
    body: { kind: 'json', schema: FindingTaskBody },
  },
  'POST /radar/findings/:id/not-doing': {
    name: 'radar.decline-finding',
    says: "Say that something Radar found won't be done, and why",
    who: Who.Agent,
    body: { kind: 'json', schema: FindingNotDoingBody },
  },
  'POST /radar/findings/:id/principle': {
    name: 'radar.make-principle',
    says: 'Record a principle from something Radar found',
    who: Who.Agent,
    body: { kind: 'json', schema: FindingPrincipleBody },
  },
  'POST /radar/findings/:id/decision': {
    name: 'radar.make-decision',
    says: 'Record a decision from something Radar found',
    who: Who.Agent,
    body: { kind: 'json', schema: FindingDecisionBody },
  },
  'POST /radar/findings/:id/discuss': {
    name: 'radar.discuss-finding',
    says: 'Open a session to discuss something Radar found',
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: FindingDiscussBody },
  },
  'POST /radar/findings/:id/reopen': {
    name: 'radar.reopen-finding',
    says: 'Open something Radar found again after it was settled',
    who: Who.Agent,
  },
  'GET /tasks/:taskId/radar-finding': {
    name: 'radar.find-for-task',
    says: 'Find what Radar found that led to a task',
    who: Who.Agent,
  },
  'GET /radar/topics': {
    name: 'radar.list-topics',
    says: 'List the topics Radar watches',
    who: Who.Agent,
  },
  'GET /radar/topics/:id': {
    name: 'radar.get-topic',
    says: 'Get a topic Radar watches, with its runs',
    who: Who.Agent,
  },
  'POST /radar/topics/draft': {
    name: 'radar.draft-topic',
    says: 'Draft a new topic for Radar to watch',
    who: Who.Agent,
    body: { kind: 'json', schema: StartTopicDraftBody },
  },
  'POST /radar/topics/:id/conversation': {
    name: 'radar.discuss-topic',
    says: 'Open the conversation that works out a drafted topic',
    who: Who.Agent,
    quiet: true,
  },
  'PATCH /radar/topics/:id': {
    name: 'radar.change-topic',
    says: 'Change what a Radar topic looks for, or how often',
    who: Who.Agent,
    body: { kind: 'json', schema: ResearchTopicPatch },
  },
  'POST /radar/topics/:id/save': {
    name: 'radar.save-topic',
    says: 'Save a drafted topic so Radar starts to watch it',
    who: Who.Agent,
  },
  'POST /radar/topics/:id/pause': {
    name: 'radar.pause-topic',
    says: 'Pause a topic Radar watches',
    who: Who.Agent,
  },
  'POST /radar/topics/:id/resume': {
    name: 'radar.resume-topic',
    says: 'Have Radar watch a paused topic again',
    who: Who.Agent,
  },
  'POST /radar/topics/:id/run': {
    name: 'radar.run-topic',
    says: 'Have Radar look at a topic now',
    who: Who.Agent,
  },
  'DELETE /radar/topics/:id': {
    name: 'radar.delete-topic',
    says: 'Delete a topic Radar watches, with its history',
    who: Who.AskFirst,
  },
  'GET /radar/recommendations': {
    name: 'radar.list-suggested-topics',
    says: 'List topics worth watching for a project',
    who: Who.Agent,
    query: RadarRecommendationsQuery,
  },
  'GET /radar/run-target': {
    name: 'radar.get-run-target',
    says: 'See which project and account a Radar run would use',
    who: Who.Agent,
    query: RunTargetQuery,
  },
  'GET /radar/search-status': {
    name: 'radar.get-search-status',
    says: 'See whether Radar can search the web',
    who: Who.Agent,
  },
  'GET /radar/search': {
    name: 'radar.search',
    says: "Search Radar's reports, topics and findings",
    who: Who.Agent,
    query: RadarSearchQuery,
  },
  'GET /settings/radar': {
    name: 'radar.get-settings',
    says: "Get Radar's settings",
    who: Who.Agent,
  },
  'PUT /settings/radar': {
    name: 'radar.set-settings',
    says: "Change Radar's settings",
    who: Who.Partly,
    yours: "Radar's token cap, and the account it uses for every project",
    body: { kind: 'json', schema: RadarSettingsDto },
  },
} as const satisfies Actions;
