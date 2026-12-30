import type { ProjectDto, ProjectPatch } from './entities';

/** A field of a project that Settings shows and a patch can change, by the name the patch gives it. */
export type ProjectSetting =
  | Extract<keyof ProjectPatch, keyof ProjectDto>
  /** Kept per account: read through `projectHarness`. */
  | 'harness'
  | 'fallbackHarness';

/** What Settings calls each field: its form, its search and a line in Activity all say the same words. */
export const PROJECT_SETTING_LABELS: Readonly<Record<ProjectSetting, string>> = {
  name: 'Name',
  gateCommand: 'Gate Command',
  changedCheckCommand: 'Check After Each Step',
  precheckCommand: 'Pre-Check Command',
  generatedPaths: 'Generated Paths',
  regenerateCommand: 'Regenerate Command',
  maxLanes: 'Most Tasks at Once',
  autoStart: 'Auto-start',
  autoStartPerDay: 'Tasks a Day',
  answerFromRecords: 'Answer From Records',
  handoffPct: 'Fresh Session',
  nudgePct: 'Firm Reminder',
  humanWaitMinutes: 'Wait for Your Answer',
  defaultRigor: 'Default Rigor',
  flakeQuarantineAfter: 'Quarantine Flaky Tests After',
  budgetCeiling: 'Spending Limit per Task',
  autoCeilingUsd: 'Daily Ceiling, Dollars',
  autoCeilingShare: "Daily Ceiling, Share of the Plan's Limit",
  autoCeilingSessions: 'Daily Ceiling, Sessions Not Measured',
  delivery: 'Delivery',
  baseBranch: 'Base Branch',
  landing: 'When Checks Pass',
  landingBranch: 'New Tasks Land In',
  prTitlePrefix: 'Pull Request Title',
  prPictures: 'Pictures in Pull Requests',
  builderChecks: 'Have Me Check Every Task',
  areas: 'Areas',
  hazards: 'Hazards',
  accountId: 'Account',
  fallbackAccountId: 'Backup Account',
  harness: 'Harness',
  fallbackHarness: 'Backup Harness',
  usageHandoffAt: 'Switch At',
  allowedCommands: 'Allowed Commands',
  sandboxLoopback: 'Allow localhost',
  sandboxDocker: 'Allow Docker',
  claudeHarnessSettings: 'Claude Settings',
  codexHarnessSettings: 'Codex Features',
  workspaceMode: 'Where Tasks Work',
  worktreeSeed: "Copy Into Each Task's Copy",
  isolate: 'Separate Copy for These Areas',
  localCopies: 'Separate Copies',
  copyTeardownCommand: 'Copy Teardown Command',
  copiesRunApp: 'Copies Run Their Own App',
  appUrl: 'App Address',
  devLoginCommand: 'Dev Login Command',
  readySelector: 'Ready Selector',
  previewCommand: 'Preview Command',
  appStartCommand: 'App Start Command',
  migrateCommand: 'Migrate Command',
  guestBrowserHosts: 'Browser Hosts',
  guestAdapter: 'Shared Copies',
  screens: 'Screenshot Matrix',
  leftOutPages: 'Pages Left Out',
};

export const isProjectSetting = (field: string): field is ProjectSetting =>
  Object.hasOwn(PROJECT_SETTING_LABELS, field);
