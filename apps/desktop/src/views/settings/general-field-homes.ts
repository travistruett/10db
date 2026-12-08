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
  name: { label: 'Name', section: General },
  gateCommand: { label: 'Gate Command', section: General },
  changedCheckCommand: { label: 'Check After Each Step', section: General },
  precheckCommand: { label: 'Pre-Check Command', section: General },
  generatedPaths: { label: 'Generated Paths', section: General },
  regenerateCommand: { label: 'Regenerate Command', section: General },
  maxLanes: { label: 'Most Tasks at Once', section: General },
  autoStart: { label: 'Auto-start', section: General },
  autoStartPerDay: { label: 'Tasks a Day', section: General },
  answerFromRecords: { label: 'Answer From Records', section: General },
  handoffPct: { label: 'Fresh Session', section: General },
  nudgePct: { label: 'Firm Reminder', section: General },
  humanWaitMinutes: { label: 'Wait for Your Answer', section: General },
  budgetCeiling: { label: 'Spending Limit per Task', section: Harness },
  autoCeilingUsd: { label: 'Daily Ceiling, Dollars', section: Harness },
  autoCeilingShare: { label: "Daily Ceiling, Share of the Plan's Limit", section: Harness },
  autoCeilingSessions: { label: 'Daily Ceiling, Sessions Not Measured', section: Harness },
  delivery: { label: 'Delivery', section: General },
  baseBranch: { label: 'Base Branch', section: General },
  landing: { label: 'When Checks Pass', section: General },
  landingBranch: { label: 'New Tasks Land In', section: General },
  prTitlePrefix: { label: 'Pull Request Title', section: General },
  allowedCommands: { label: 'Allowed Commands', section: NetworkHosts },
  sandboxLoopback: { label: 'Allow localhost', section: NetworkHosts },
  sandboxDocker: { label: 'Allow Docker', section: NetworkHosts },
  prPictures: { label: 'Pictures in Pull Requests', section: Sharing },
  workspaceMode: { label: 'Where Tasks Work', section: General },
  worktreeSeed: { label: "Copy Into Each Task's Copy", section: General },
  isolate: { label: 'Separate Copy for These Areas', section: General },
  localCopies: { label: 'Separate Copies', section: General },
  copyTeardownCommand: { label: 'Copy Teardown Command', section: PagesAndPictures },
  copiesRunApp: { label: 'Copies Run Their Own App', section: PagesAndPictures },
  appUrl: { label: 'App Address', section: PagesAndPictures },
  devLoginCommand: { label: 'Dev Login Command', section: PagesAndPictures },
  readySelector: { label: 'Ready Selector', section: PagesAndPictures },
  previewCommand: { label: 'Preview Command', section: PagesAndPictures },
  appStartCommand: { label: 'App Start Command', section: PagesAndPictures },
  migrateCommand: { label: 'Migrate Command', section: PagesAndPictures },
  guestBuildCommand: { label: 'Build Command', section: PagesAndPictures },
  guestStartCommand: { label: 'Start Command', section: PagesAndPictures },
  guestLoginCommand: { label: 'Sign-In Command', section: PagesAndPictures },
  guestTeardownCommand: { label: 'Teardown Command', section: PagesAndPictures },
  guestDocker: { label: 'Docker', section: PagesAndPictures },
  guestBrowserHosts: { label: 'Browser Hosts', section: PagesAndPictures },
  screens: { label: 'Screenshot Matrix', section: PagesAndPictures },
  claudeHarnessSettings: { label: 'Claude Settings', section: Harness },
  codexFeatures: { label: 'Codex Features', section: Harness },
};
