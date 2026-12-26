import { PROJECT_SETTING_LABELS } from '@10db/contracts';
import type { GeneralValues } from './general-values';
import { SettingsSectionKey } from './sections';

export interface FieldHome {
  /** The field's label on its page. */
  readonly label: string;
  readonly section: SettingsSectionKey;
}

const { General, PagesAndPictures, Sharing, NetworkHosts, Harness } = SettingsSectionKey;

/** Where each field of the project's typed settings is shown, so a mistake in one can point to it. */
export const FIELD_HOMES: Readonly<Record<keyof GeneralValues, FieldHome>> = {
  name: { label: PROJECT_SETTING_LABELS.name, section: General },
  gateCommand: { label: PROJECT_SETTING_LABELS.gateCommand, section: General },
  changedCheckCommand: { label: PROJECT_SETTING_LABELS.changedCheckCommand, section: General },
  precheckCommand: { label: PROJECT_SETTING_LABELS.precheckCommand, section: General },
  generatedPaths: { label: PROJECT_SETTING_LABELS.generatedPaths, section: General },
  regenerateCommand: { label: PROJECT_SETTING_LABELS.regenerateCommand, section: General },
  flakeQuarantineAfter: {
    label: PROJECT_SETTING_LABELS.flakeQuarantineAfter,
    section: General,
  },
  maxLanes: { label: PROJECT_SETTING_LABELS.maxLanes, section: General },
  autoStart: { label: PROJECT_SETTING_LABELS.autoStart, section: General },
  autoStartPerDay: { label: PROJECT_SETTING_LABELS.autoStartPerDay, section: General },
  answerFromRecords: { label: PROJECT_SETTING_LABELS.answerFromRecords, section: General },
  handoffPct: { label: PROJECT_SETTING_LABELS.handoffPct, section: General },
  nudgePct: { label: PROJECT_SETTING_LABELS.nudgePct, section: General },
  humanWaitMinutes: { label: PROJECT_SETTING_LABELS.humanWaitMinutes, section: General },
  budgetCeiling: { label: PROJECT_SETTING_LABELS.budgetCeiling, section: Harness },
  autoCeilingUsd: { label: PROJECT_SETTING_LABELS.autoCeilingUsd, section: Harness },
  autoCeilingShare: { label: PROJECT_SETTING_LABELS.autoCeilingShare, section: Harness },
  autoCeilingSessions: { label: PROJECT_SETTING_LABELS.autoCeilingSessions, section: Harness },
  delivery: { label: PROJECT_SETTING_LABELS.delivery, section: General },
  baseBranch: { label: PROJECT_SETTING_LABELS.baseBranch, section: General },
  landing: { label: PROJECT_SETTING_LABELS.landing, section: General },
  landingBranch: { label: PROJECT_SETTING_LABELS.landingBranch, section: General },
  prTitlePrefix: { label: PROJECT_SETTING_LABELS.prTitlePrefix, section: General },
  allowedCommands: { label: PROJECT_SETTING_LABELS.allowedCommands, section: NetworkHosts },
  sandboxLoopback: { label: PROJECT_SETTING_LABELS.sandboxLoopback, section: NetworkHosts },
  sandboxDocker: { label: PROJECT_SETTING_LABELS.sandboxDocker, section: NetworkHosts },
  prPictures: { label: PROJECT_SETTING_LABELS.prPictures, section: Sharing },
  workspaceMode: { label: PROJECT_SETTING_LABELS.workspaceMode, section: General },
  worktreeSeed: { label: PROJECT_SETTING_LABELS.worktreeSeed, section: General },
  isolate: { label: PROJECT_SETTING_LABELS.isolate, section: General },
  localCopies: { label: PROJECT_SETTING_LABELS.localCopies, section: General },
  copyTeardownCommand: {
    label: PROJECT_SETTING_LABELS.copyTeardownCommand,
    section: PagesAndPictures,
  },
  copiesRunApp: { label: PROJECT_SETTING_LABELS.copiesRunApp, section: PagesAndPictures },
  appUrl: { label: PROJECT_SETTING_LABELS.appUrl, section: PagesAndPictures },
  devLoginCommand: { label: PROJECT_SETTING_LABELS.devLoginCommand, section: PagesAndPictures },
  readySelector: { label: PROJECT_SETTING_LABELS.readySelector, section: PagesAndPictures },
  previewCommand: { label: PROJECT_SETTING_LABELS.previewCommand, section: PagesAndPictures },
  appStartCommand: { label: PROJECT_SETTING_LABELS.appStartCommand, section: PagesAndPictures },
  migrateCommand: { label: PROJECT_SETTING_LABELS.migrateCommand, section: PagesAndPictures },
  guestBrowserHosts: { label: PROJECT_SETTING_LABELS.guestBrowserHosts, section: PagesAndPictures },
  screens: { label: PROJECT_SETTING_LABELS.screens, section: PagesAndPictures },
  claudeHarnessSettings: { label: PROJECT_SETTING_LABELS.claudeHarnessSettings, section: Harness },
  codexFeatures: { label: PROJECT_SETTING_LABELS.codexHarnessSettings, section: Harness },
};
