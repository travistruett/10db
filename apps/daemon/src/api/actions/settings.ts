import {
  AgentUpdatesInput,
  CapacitySettingsInput,
  ExportInput,
  KeepAwakeInput,
  NightReportQuery,
  OffsiteBackupInput,
  RestoreInput,
  SelfUpdateInput,
  SelfUpdateWaitInput,
  SessionsSettingsDto,
  SessionsSettingsPatch,
} from '@10db/contracts';
import { ActionsQuery, SystemQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const SETTINGS_ACTIONS = {
  'GET /health': {
    name: 'settings.get-health',
    says: 'See whether 10db is running',
    who: Who.Agent,
  },
  'GET /agent-skill': {
    name: 'settings.get-skill-version',
    says: 'Get the version of the 10db skill and of the app',
    who: Who.Agent,
  },
  'GET /status': {
    name: 'settings.get-status',
    says: 'See what is holding work back right now',
    who: Who.Agent,
  },
  'GET /admission': {
    name: 'settings.get-capacity-now',
    says: 'See how many tasks run now, and what holds new ones',
    who: Who.Agent,
  },
  'GET /night-report': {
    name: 'settings.get-night-report',
    says: 'Get the report of what happened last night',
    who: Who.Agent,
    query: NightReportQuery,
  },
  'GET /system': {
    name: 'settings.check-system',
    says: 'Check the tools 10db needs on this Mac',
    who: Who.Agent,
    query: SystemQuery,
  },
  'PUT /settings/agent-updates': {
    name: 'settings.set-agent-updates',
    says: 'Choose whether 10db takes new Claude Code and Codex releases by itself',
    who: Who.Agent,
    body: { kind: 'json', schema: AgentUpdatesInput },
  },
  'POST /system/agents/:tool/fetch-again': {
    name: 'settings.fetch-agent-again',
    says: "Download 10db's copy of Claude Code or Codex again",
    who: Who.Agent,
  },
  'GET /settings/codex-features': {
    name: 'settings.list-codex-features',
    says: "List Codex's features and how 10db sets them",
    who: Who.Agent,
  },
  'GET /settings/self-update': {
    name: 'settings.get-app-updates',
    says: 'See whether 10db updates itself, and what waits',
    who: Who.Agent,
  },
  'PUT /settings/self-update': {
    name: 'settings.set-app-updates',
    says: 'Choose whether 10db updates itself',
    who: Who.Agent,
    body: { kind: 'json', schema: SelfUpdateInput },
  },
  'PUT /settings/self-update/wait': {
    name: 'settings.set-app-update-wait',
    says: 'Set how long an update waits before 10db makes room for it',
    who: Who.Agent,
    body: { kind: 'json', schema: SelfUpdateWaitInput },
  },
  'POST /settings/self-update/install-now': {
    name: 'settings.install-app-update',
    says: 'Install the update that waits, now',
    who: Who.AskFirst,
  },
  'POST /settings/self-update/dismiss-updated': {
    name: 'settings.dismiss-updated-notice',
    says: 'Dismiss the notice that 10db was updated',
    who: Who.Window,
  },
  'GET /settings/keep-awake': {
    name: 'settings.get-keep-awake',
    says: 'See whether 10db keeps this Mac awake',
    who: Who.Agent,
  },
  'PUT /settings/keep-awake': {
    name: 'settings.set-keep-awake',
    says: 'Choose when 10db keeps this Mac awake',
    who: Who.Agent,
    body: { kind: 'json', schema: KeepAwakeInput },
  },
  'GET /settings/capacity': {
    name: 'settings.get-capacity',
    says: 'Get how many tasks may run at once, and the disk and memory kept free',
    who: Who.Agent,
  },
  'PUT /settings/capacity': {
    name: 'settings.set-capacity',
    says: 'Set how many tasks may run at once, and the disk and memory kept free',
    who: Who.Agent,
    body: { kind: 'json', schema: CapacitySettingsInput },
  },
  'GET /settings/capacity/machine': {
    name: 'settings.get-machine',
    says: "Get this Mac's cores and memory, and the limits that suit them",
    who: Who.Agent,
  },
  'GET /settings/cleanup': {
    name: 'settings.get-cleanup-report',
    says: 'See what cleaning up finished work removed',
    who: Who.Agent,
  },
  'GET /settings/sessions': {
    name: 'settings.get-sessions',
    says: 'Get the settings of sessions, such as the terminal and editor they open in',
    who: Who.Agent,
  },
  'PUT /settings/sessions': {
    name: 'settings.set-sessions',
    says: 'Set all the settings of sessions',
    who: Who.Agent,
    body: { kind: 'json', schema: SessionsSettingsDto },
  },
  'PATCH /settings/sessions': {
    name: 'settings.change-sessions',
    says: 'Change some of the settings of sessions',
    who: Who.Agent,
    body: { kind: 'json', schema: SessionsSettingsPatch },
  },
  'GET /settings/offsite-backup': {
    name: 'settings.get-backup-folder',
    says: 'See where the nightly backup is copied to',
    who: Who.Agent,
  },
  'PUT /settings/offsite-backup': {
    name: 'settings.set-backup-folder',
    says: 'Choose the folder the nightly backup is copied to',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: OffsiteBackupInput },
  },
  'POST /settings/export': {
    name: 'settings.export-data',
    says: "Write 10db's data to a file in a folder",
    who: Who.Agent,
    quiet: true,
    body: { kind: 'json', schema: ExportInput },
  },
  'POST /settings/restore': {
    name: 'settings.restore-data',
    says: "Replace 10db's data with an export",
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: RestoreInput },
  },
  'GET /actions': {
    name: 'actions.list',
    says: 'List what can be done in 10db, by words if you give some',
    who: Who.Agent,
    query: ActionsQuery,
  },
  'GET /actions/:name': {
    name: 'actions.get',
    says: "Get one action's input and who may do it",
    who: Who.Agent,
  },
} as const satisfies Actions;
