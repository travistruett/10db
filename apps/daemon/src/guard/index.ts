export { areaOverlaps, holdsOwner, owningClaim } from './owning-claim';
export { judgeToolUse, type FileAccessJudge, type GuardVerdict } from './judge';
export { stringField } from './tool-input';
export { projectScopedHazards } from './project-scoped-hazards';
export { unwrapShell } from './unwrap-shell';
export { editPathOf, isEditTool } from './edit-path';
export { hostListOf, listedHostName } from './host-list';
export {
  CLASSIFIER_TOOLS,
  isTooDeep,
  judgePreToolUse,
  MONITOR_INPUT_KEYS,
  readsEndlessFile,
} from './pre-tool-use';
export { CLAUDE_TOOLS_REVIEWED } from './reviewed-tools';
export { expandBraces } from './braces';
export {
  areaMatches,
  classifyPath,
  foldPathCase,
  hasGitPart,
  isEnvTemplateName,
  isOverLongPath,
  isSecretFileName,
  isWithin,
  isWithinOnEveryReading,
  OVER_LONG_PATH_REFUSAL,
  PathResolutionError,
  realPathOf,
  realPathReadings,
  resolveInRepo,
  resolveInRepoReadings,
} from './paths';
export {
  commandName,
  leadingWords,
  parseShell,
  redirectionSpan,
  splitCommand,
  stripCommandPrefixes,
  type ShellSegment,
} from './shell-words';
export { laneReadOnlyWords, READ_COMMANDS, readOnlyShellRefusal } from './read-only';
export { protectedPaths, type ProtectedPath } from './account-rules';
export { EQUALS_EXPANSION, plainCommandWords } from './plain-command';
export { plainWordReadings } from './command-forms';
export { runsInBackground, startsEndlessBackgroundLoop } from './background-loops';
export { runsOutsideSandbox } from './sandbox-flag';
export { hazardHit } from './hazards';
export { firstUnread } from './unread-commands';
export { unreadableHazard } from './unread-hazards';
export { isProtected, passGitCall, type PassGitCall } from './pass-git';
export { answerUnattended } from './unattended';
export {
  directoryEntries,
  isDirectory,
  isLink,
  isRealDirectory,
  jsRealPathOrNull,
  realPathOrNull,
  resolvedOrNull,
  sortedNames,
} from './path-probes';
